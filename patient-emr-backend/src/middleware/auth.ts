import { Request, Response, NextFunction } from 'express';
import { verifyToken } from '../utils/jwt';
import { hashOpaqueToken } from '../utils/tokenHash';
import { UserRole } from '@prisma/client';
import prisma from '../lib/prisma';
import { ApiError } from './errorHandler';
import { loadSettings } from '../utils/settings';
import { runWithTenant } from '../lib/tenant';
import { isPlatformRole, organisationAccessError } from '../utils/subscription';

// Extend Express Request to include user
declare global {
  namespace Express {
    interface Request {
      user?: {
        userId: string;
        email: string;
        role: UserRole;
        organisationId: string;
      };
      sessionId?: string;
    }
  }
}

// How stale lastActiveAt may get before an authenticated request refreshes it.
const ACTIVITY_TOUCH_MS = 60 * 1000;

/**
 * Middleware: Verify JWT token and attach user to request
 */
export const authenticate = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new ApiError(401, 'Authentication required. Please log in.');
    }

    const token = authHeader.substring(7);

    let decoded;
    try {
      decoded = verifyToken(token);
    } catch (err: any) {
      if (err.message === 'TOKEN_EXPIRED') {
        throw new ApiError(401, 'Your session has expired. Please log in again.');
      }
      throw new ApiError(401, 'Invalid authentication token.');
    }

    // Sessions are stored by token digest, never the bearer token itself
    const session = await prisma.session.findUnique({
      where: { token: hashOpaqueToken(token) },
      include: { user: { select: { id: true, email: true, role: true, status: true, organisationId: true } } },
    });

    if (!session) {
      throw new ApiError(401, 'Session not found. Please log in again.');
    }

    const now = new Date();
    if (now > session.expiresAt) {
      // Clean up expired session
      await prisma.session.delete({ where: { id: session.id } });
      throw new ApiError(401, 'Your session has expired. Please log in again.');
    }

    if (session.user.status !== 'ACTIVE') {
      throw new ApiError(403, 'Your account has been deactivated. Please contact your administrator.');
    }

    // A suspended, cancelled or trial-expired clinic loses access immediately, even for
    // sessions that were opened before the change. Platform staff are exempt.
    if (!isPlatformRole(session.user.role)) {
      const organisation = await prisma.organisation.findUnique({
        where: { id: session.user.organisationId },
        select: { status: true, trialEndsAt: true, graceEndsAt: true, isActive: true, subscriptions: { orderBy: { createdAt: 'desc' }, take: 1, select: { periodEnd: true } } },
      });
      const blocked = organisation ? organisationAccessError({ ...organisation, subscriptionEndsAt: organisation.subscriptions[0]?.periodEnd ?? null }) : 'Clinic account not found.';
      if (blocked) throw new ApiError(403, blocked, { code: 'ORG_BLOCKED' });
    }

    // Sliding expiry: the session lifetime comes from the admin setting, and a request made
    // after half of it has elapsed pushes the expiry back out to a full window. An idle
    // session still expires on schedule; an active one is not cut off mid-consultation.
    // The SPA tags its automatic polls with X-Background: 1 once the user has been idle for
    // a while, so background refreshes do not keep an unattended workstation signed in.
    const isBackground = req.headers['x-background'] === '1';
    let expiresAt = session.expiresAt;
    const staleActivity = !isBackground && now.getTime() - session.lastActiveAt.getTime() > ACTIVITY_TOUCH_MS;
    const { sessionTimeout } = await loadSettings(session.user.organisationId);
    const timeoutMs = sessionTimeout * 60 * 1000;
    const shouldRenew = !isBackground && expiresAt.getTime() - now.getTime() < timeoutMs / 2;
    if (shouldRenew || staleActivity) {
      if (shouldRenew) expiresAt = new Date(now.getTime() + timeoutMs);
      await prisma.session.update({
        where: { id: session.id },
        data: { lastActiveAt: now, expiresAt },
      });
    }
    res.setHeader('X-Session-Expires-At', expiresAt.toISOString());
    res.setHeader('X-Session-Timeout', String(sessionTimeout));

    req.user = {
      userId: session.user.id,
      email: session.user.email,
      role: session.user.role,
      organisationId: session.user.organisationId,
    };
    req.sessionId = session.id;

    // Everything downstream of this point (route handlers, services, the Prisma extension)
    // runs inside the caller's organisation, so no handler can read or write another clinic.
    runWithTenant(session.user.organisationId, () => next());
  } catch (error) {
    next(error);
  }
};

/**
 * Middleware: Require specific roles
 */
export const authorize = (...roles: UserRole[]) => {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new ApiError(401, 'Authentication required.'));
      return;
    }

    if (!roles.includes(req.user.role)) {
      next(new ApiError(403, 'You do not have permission to access this resource.'));
      return;
    }

    next();
  };
};

/**
 * Middleware: platform owners must have two-factor authentication enabled.
 * Support staff are encouraged to enrol but not blocked. Auth endpoints (including MFA
 * setup and recovery) stay reachable so an owner can complete enrolment or sign out.
 */
export const requirePlatformMfa = async (
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user) throw new ApiError(401, 'Authentication required.');
    const user = await prisma.user.findUnique({
      where: { id: req.user.userId },
      select: { role: true, mfaEnabled: true },
    });
    if (!user) throw new ApiError(401, 'Account not found. Please log in again.');
    if (user.role === UserRole.PLATFORM_OWNER && !user.mfaEnabled) {
      throw new ApiError(403, 'Two-factor authentication is required for platform owners. Set it up under Security to unlock the platform console.', { code: 'MFA_SETUP_REQUIRED' });
    }
    next();
  } catch (error) {
    next(error);
  }
};

/**
 * Middleware: Admin only
 */
export const adminOnly = authorize(UserRole.ADMIN);

/**
 * Middleware: Doctor only
 */
export const doctorOnly = authorize(UserRole.DOCTOR);

/**
 * Middleware: Nurse only
 */
export const nurseOnly = authorize(UserRole.NURSE);

/**
 * Middleware: Patient only
 */
export const patientOnly = authorize(UserRole.PATIENT);

/**
 * Middleware: Doctor or Nurse
 */
export const medicalStaff = authorize(UserRole.DOCTOR, UserRole.NURSE);

/**
 * Middleware: All staff (not patient)
 */
export const staffOnly = authorize(
  UserRole.DOCTOR,
  UserRole.NURSE,
  UserRole.ADMIN,
  UserRole.FRONT_DESK
);

/** Middleware: Front desk, admin or nurse — reception, assignment and cancellation */
export const reception = authorize(UserRole.FRONT_DESK, UserRole.ADMIN, UserRole.NURSE);

/** Middleware: Nursing station (vitals/triage) */
export const triageStaff = authorize(UserRole.NURSE, UserRole.ADMIN);

/** Middleware: Laboratory bench work */
export const labTech = authorize(UserRole.LAB_TECHNICIAN);

/** Middleware: Lab technician or admin */
export const labStaff = authorize(UserRole.LAB_TECHNICIAN, UserRole.ADMIN);
