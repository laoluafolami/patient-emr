import { Router, Request, Response, NextFunction } from 'express';
import prisma from '../lib/prisma';
import { authenticate } from '../middleware/auth';
import { logActivity } from '../middleware/activityLogger';
import { ApiError } from '../middleware/errorHandler';
import { requireString } from '../utils/clinical';
import { emitToUser } from '../lib/realtime';
import { notifyNewMessage } from '../utils/notifications';
import { UserRole } from '@prisma/client';

const router = Router();
router.use(authenticate);

const messageInclude = {
  sender: { select: { id: true, firstName: true, lastName: true, role: true } },
  receiver: { select: { id: true, firstName: true, lastName: true, role: true } },
} as const;

/** Roles the caller is allowed to start a conversation with. */
const contactRolesFor = (role: UserRole): UserRole[] => {
  switch (role) {
    case 'PATIENT':
      return ['DOCTOR', 'NURSE'];
    case 'DOCTOR':
      return ['PATIENT', 'NURSE'];
    case 'NURSE':
      return ['DOCTOR', 'PATIENT'];
    default:
      return ['PATIENT', 'DOCTOR', 'NURSE', 'ADMIN'];
  }
};

// GET /api/messages/contacts — people the caller can message
router.get('/contacts', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const contacts = await prisma.user.findMany({
      where: {
        status: 'ACTIVE',
        role: { in: contactRolesFor(req.user!.role) },
        id: { not: req.user!.userId },
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        role: true,
        doctorProfile: { select: { specialization: true } },
        nurseProfile: { select: { department: true } },
      },
      orderBy: [{ role: 'asc' }, { firstName: 'asc' }],
    });
    res.json({ success: true, data: { contacts } });
  } catch (error) {
    next(error);
  }
});

// GET /api/messages — caller's inbox + sent, optionally filtered to one conversation
router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const where: any = {
      OR: [{ senderId: req.user!.userId }, { receiverId: req.user!.userId }],
    };
    if (req.query.withUserId) {
      where.OR = [
        { senderId: req.user!.userId, receiverId: String(req.query.withUserId) },
        { senderId: String(req.query.withUserId), receiverId: req.user!.userId },
      ];
    }

    const messages = await prisma.message.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 300,
      include: messageInclude,
    });

    const unreadCount = await prisma.message.count({
      where: { receiverId: req.user!.userId, isRead: false },
    });

    res.json({ success: true, data: { messages: messages.reverse(), unreadCount } });
  } catch (error) {
    next(error);
  }
});

// POST /api/messages — send a message
router.post('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const receiverId = requireString(req.body.receiverId || req.body.recipientId, 'Recipient');
    const content = requireString(req.body.content, 'Message');
    const subject = req.body.subject ? String(req.body.subject) : null;

    if (receiverId === req.user!.userId) throw new ApiError(400, 'You cannot send a message to yourself.');

    const receiver = await prisma.user.findUnique({ where: { id: receiverId } });
    if (!receiver || receiver.status !== 'ACTIVE') throw new ApiError(404, 'Recipient not found.');

    const allowedRoles = contactRolesFor(req.user!.role);
    if (!allowedRoles.includes(receiver.role) && req.user!.role !== 'ADMIN') {
      throw new ApiError(403, 'You cannot message this user.');
    }

    const message = await prisma.message.create({
      data: { senderId: req.user!.userId, receiverId, subject, content },
      include: messageInclude,
    });

    await logActivity(req.user!.userId, 'MESSAGE_SENT', 'messages', message.id, { receiverId, subject }, req);
    // Push the message straight to the recipient's open tabs and add a notification entry.
    emitToUser(receiverId, 'message', { message });
    await notifyNewMessage({
      receiverId,
      receiverRole: receiver.role,
      sender: { id: message.sender.id, firstName: message.sender.firstName, lastName: message.sender.lastName, role: message.sender.role },
      message: { id: message.id, subject: message.subject, content: message.content },
    });
    res.status(201).json({ success: true, message: 'Message sent.', data: { message } });
  } catch (error) {
    next(error);
  }
});

// PATCH /api/messages/:id/read — receiver marks as read
router.patch('/:id/read', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const existing = await prisma.message.findUnique({ where: { id: req.params.id } });
    if (!existing) throw new ApiError(404, 'Message not found.');
    if (existing.receiverId !== req.user!.userId) throw new ApiError(403, 'Only the recipient can mark this message as read.');

    const readAt = new Date();
    const message = await prisma.message.update({
      where: { id: existing.id },
      data: { isRead: true, readAt },
      include: messageInclude,
    });
    // The matching "new message" notification is resolved too, so the bell badge stays accurate.
    await prisma.notification.updateMany({
      where: { userId: req.user!.userId, type: 'NEW_MESSAGE', refId: message.id, isRead: false },
      data: { isRead: true, readAt },
    });
    emitToUser(req.user!.userId, 'messages-read', { ids: [message.id], all: false });
    res.json({ success: true, data: { message } });
  } catch (error) {
    next(error);
  }
});

// PATCH /api/messages/read-all — mark every unread received message as read
router.patch('/read-all', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const readAt = new Date();
    const result = await prisma.message.updateMany({
      where: { receiverId: req.user!.userId, isRead: false },
      data: { isRead: true, readAt },
    });
    await prisma.notification.updateMany({
      where: { userId: req.user!.userId, type: 'NEW_MESSAGE', isRead: false },
      data: { isRead: true, readAt },
    });
    emitToUser(req.user!.userId, 'messages-read', { ids: [], all: true });
    res.json({ success: true, message: `${result.count} message(s) marked as read.`, data: { updated: result.count } });
  } catch (error) {
    next(error);
  }
});

export default router;
