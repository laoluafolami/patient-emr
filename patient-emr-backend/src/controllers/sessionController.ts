import { Request, Response, NextFunction } from 'express';
import prisma from '../lib/prisma';
import { ApiError } from '../middleware/errorHandler';
import { logActivity } from '../middleware/activityLogger';

const serializeSession = (
  session: {
    id: string;
    createdAt: Date;
    lastActiveAt: Date;
    expiresAt: Date;
    ipAddress: string | null;
    userAgent: string | null;
  },
  currentSessionId?: string
) => ({
  id: session.id,
  createdAt: session.createdAt,
  lastActiveAt: session.lastActiveAt,
  expiresAt: session.expiresAt,
  ipAddress: session.ipAddress,
  userAgent: session.userAgent,
  current: session.id === currentSessionId,
});

/**
 * GET /api/auth/sessions
 * Active (unexpired) sessions for the signed-in user, newest first.
 */
export const listSessions = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const sessions = await prisma.session.findMany({
      where: { userId: req.user!.userId, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, createdAt: true, lastActiveAt: true, expiresAt: true, ipAddress: true, userAgent: true },
    });

    res.status(200).json({
      success: true,
      data: { sessions: sessions.map((s) => serializeSession(s, req.sessionId)) },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * DELETE /api/auth/sessions/:id
 * Sign out one of the signed-in user's own sessions. Revoking the current session
 * signs this browser out; the client sees `current: true` and clears its token.
 */
export const revokeSession = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const target = await prisma.session.findFirst({
      where: { id: req.params.id, userId: req.user!.userId },
      select: { id: true },
    });
    if (!target) {
      throw new ApiError(404, 'Session not found. It may have already been signed out.');
    }

    await prisma.session.delete({ where: { id: target.id } });
    const isCurrent = target.id === req.sessionId;
    await logActivity(req.user!.userId, 'SESSION_REVOKED', 'auth', req.user!.userId, { sessionId: target.id, current: isCurrent }, req);

    res.status(200).json({
      success: true,
      message: isCurrent ? 'You have been signed out.' : 'Session signed out.',
      data: { current: isCurrent },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * DELETE /api/auth/sessions/others
 * Sign out every session except the one making this request.
 */
export const revokeOtherSessions = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const result = await prisma.session.deleteMany({
      where: { userId: req.user!.userId, id: { not: req.sessionId } },
    });

    if (result.count > 0) {
      await logActivity(req.user!.userId, 'SESSIONS_REVOKED', 'auth', req.user!.userId, { count: result.count }, req);
    }

    res.status(200).json({
      success: true,
      message:
        result.count > 0
          ? `Signed out ${result.count} other session${result.count === 1 ? '' : 's'}.`
          : 'No other sessions were active.',
      data: { revoked: result.count },
    });
  } catch (error) {
    next(error);
  }
};
