import { Router, Request, Response, NextFunction } from 'express';
import prisma from '../lib/prisma';
import { authenticate } from '../middleware/auth';
import { ApiError } from '../middleware/errorHandler';
import { issueStreamTicket, resolveStreamTicket } from '../utils/streamTickets';
import { subscribe, subscriberCount, emitToUser } from '../lib/realtime';

const router = Router();

const MAX_STREAMS_PER_USER = 10;

// POST /api/notifications/stream-ticket — exchange an authenticated session for a short-lived,
// stream-only ticket. EventSource cannot send an Authorization header; using the session JWT
// in the query string would leak it into access logs, proxies and browser history, whereas a
// ticket is useless as an API credential and expires in minutes.
router.post('/stream-ticket', authenticate, (req: Request, res: Response) => {
  const { ticket, expiresInSeconds } = issueStreamTicket(req.sessionId || req.user!.userId, req.user!.userId);
  res.json({ success: true, data: { ticket, expiresInSeconds } });
});

// GET /api/notifications/stream?ticket=... — Server-Sent Events feed for the signed-in user.
router.get('/stream', async (req: Request, res: Response) => {
  const ticket = typeof req.query.ticket === 'string' ? req.query.ticket : '';
  if (!ticket) {
    res.status(401).json({ success: false, message: 'Authentication required.' });
    return;
  }
  const resolved = resolveStreamTicket(ticket);
  if (!resolved) {
    res.status(401).json({ success: false, message: 'Invalid or expired stream ticket.' });
    return;
  }

  // Re-check the underlying session on every new connection: revoking the session or
  // suspending the user cuts off future streams even while a ticket is still unexpired.
  const session = await prisma.session
    .findUnique({ where: { id: resolved.sessionId }, include: { user: { select: { id: true, status: true } } } })
    .catch(() => null);
  if (
    !session ||
    session.userId !== resolved.userId ||
    session.expiresAt < new Date() ||
    session.user.status !== 'ACTIVE'
  ) {
    res.status(401).json({ success: false, message: 'Session not found. Please log in again.' });
    return;
  }

  // A long-lived stream is passive: it must not slide or refresh the session's activity timestamps.
  if (subscriberCount(session.userId) >= MAX_STREAMS_PER_USER) {
    res.status(429).json({ success: false, message: 'Too many open connections.' });
    return;
  }
  subscribe(session.userId, res);
});

router.use(authenticate);

const notificationLimit = (raw: unknown): number => {
  const parsed = Number.parseInt(String(raw ?? ''), 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return 30;
  return Math.min(parsed, 100);
};

// GET /api/notifications — newest first, plus the total unread count
router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const unreadOnly = req.query.unread === 'true';
    const where = { userId: req.user!.userId, ...(unreadOnly ? { isRead: false } : {}) };
    const [notifications, unreadCount] = await Promise.all([
      prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: notificationLimit(req.query.limit),
      }),
      prisma.notification.count({ where: { userId: req.user!.userId, isRead: false } }),
    ]);
    res.json({ success: true, data: { notifications, unreadCount } });
  } catch (error) {
    next(error);
  }
});

// GET /api/notifications/unread-count
router.get('/unread-count', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const unreadCount = await prisma.notification.count({
      where: { userId: req.user!.userId, isRead: false },
    });
    res.json({ success: true, data: { unreadCount } });
  } catch (error) {
    next(error);
  }
});

// PATCH /api/notifications/read-all — mark every unread notification for the caller as read
router.patch('/read-all', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const now = new Date();
    const result = await prisma.notification.updateMany({
      where: { userId: req.user!.userId, isRead: false },
      data: { isRead: true, readAt: now },
    });
    if (result.count > 0) {
      emitToUser(req.user!.userId, 'notifications-read', { readAt: now.toISOString(), all: true, ids: [] });
    }
    res.json({ success: true, message: `${result.count} notification(s) marked as read.`, data: { updated: result.count } });
  } catch (error) {
    next(error);
  }
});

// PATCH /api/notifications/:id/read — owner marks one notification as read
router.patch('/:id/read', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const existing = await prisma.notification.findUnique({ where: { id: req.params.id } });
    if (!existing) throw new ApiError(404, 'Notification not found.');
    if (existing.userId !== req.user!.userId) throw new ApiError(403, 'You can only update your own notifications.');
    if (existing.isRead) {
      res.json({ success: true, data: { notification: existing } });
      return;
    }
    const notification = await prisma.notification.update({
      where: { id: existing.id },
      data: { isRead: true, readAt: new Date() },
    });
    emitToUser(req.user!.userId, 'notifications-read', { ids: [notification.id], all: false, readAt: notification.readAt?.toISOString() });
    res.json({ success: true, data: { notification } });
  } catch (error) {
    next(error);
  }
});

// DELETE /api/notifications/:id — owner dismisses a notification
router.delete('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const existing = await prisma.notification.findUnique({ where: { id: req.params.id } });
    if (!existing) throw new ApiError(404, 'Notification not found.');
    if (existing.userId !== req.user!.userId) throw new ApiError(403, 'You can only delete your own notifications.');
    await prisma.notification.delete({ where: { id: existing.id } });
    res.json({ success: true, message: 'Notification dismissed.' });
  } catch (error) {
    next(error);
  }
});

export default router;
