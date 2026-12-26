import { Request, Response, NextFunction } from 'express';
import bcrypt from 'bcrypt';
import { UserRole as PrismaUserRole } from '@prisma/client';
import prisma from '../lib/prisma';
import { generateToken, generateSecureToken, getTokenExpiry, generateMfaChallengeToken, verifyMfaChallengeToken } from '../utils/jwt';
import { decryptSecret, verifyTotp, hashRecoveryCode } from '../utils/mfa';
import { validateEmail, validatePassword, sanitizeString } from '../utils/validation';
import { sendEmail, emailTemplates } from '../utils/email';
import { ApiError } from '../middleware/errorHandler';
import { logActivity } from '../middleware/activityLogger';
import { loadSettings, LOCKOUT_MINUTES } from '../utils/settings';
import { isPlatformRole, organisationAccessError } from '../utils/subscription';
import { publicAppUrl } from '../utils/appUrl';
import { hashOpaqueToken } from '../utils/tokenHash';

// Devices that can be signed in to one account at the same time.
const MAX_SESSIONS = 5;

/**
 * POST /api/auth/login
 * Authenticate user with email and password
 */
export const login = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { email, password } = req.body;

    // Validate inputs
    if (!email || !password) {
      throw new ApiError(400, 'Email and password are required.');
    }

    const emailValidation = validateEmail(email);
    if (!emailValidation.valid) {
      throw new ApiError(400, emailValidation.message || 'Invalid email format.');
    }

    // Find user
    const user = await prisma.user.findUnique({
      where: { email: email.trim().toLowerCase() },
    });

    if (!user) {
      // Generic message to prevent user enumeration
      throw new ApiError(401, 'Invalid email or password.');
    }

    // Check account status
    if (user.status === 'INACTIVE') {
      throw new ApiError(403, 'Your account has been deactivated. Please contact your administrator.');
    }

    if (user.status === 'SUSPENDED') {
      throw new ApiError(403, 'Your account has been suspended. Please contact your administrator.');
    }

    // Lockout window after too many failed attempts (admins configure maxLoginAttempts).
    // Checked before spending CPU on bcrypt or a settings query.
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      const mins = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60000);
      throw new ApiError(429, `Too many failed login attempts. Try again in ${mins} minute${mins === 1 ? '' : 's'}.`);
    }

    // Verify the password and load clinic settings in parallel: the settings query
    // otherwise adds a full database round trip to every sign-in.
    const [isPasswordValid, { maxLoginAttempts, sessionTimeout }] = await Promise.all([
      bcrypt.compare(password, user.password),
      loadSettings(user.organisationId),
    ]);

    if (!isPasswordValid) {
      const attempts = user.failedLoginAttempts + 1;
      const lock = attempts >= maxLoginAttempts;
      await Promise.all([
        prisma.user.update({
          where: { id: user.id },
          data: lock
            ? { failedLoginAttempts: 0, lockedUntil: new Date(Date.now() + LOCKOUT_MINUTES * 60000) }
            : { failedLoginAttempts: attempts },
        }),
        logActivity(undefined, lock ? 'ACCOUNT_LOCKED' : 'LOGIN_FAILED', 'auth', user.id, { email: user.email, attempts }, req),
      ]);
      if (lock) {
        throw new ApiError(429, `Too many failed login attempts. Account locked for ${LOCKOUT_MINUTES} minutes.`);
      }
      throw new ApiError(401, 'Invalid email or password.');
    }

    // Second factor: when the account has MFA enabled, a correct password only earns a
    // short-lived challenge token; the session is created after the TOTP/recovery code checks out.
    if (user.mfaEnabled) {
      const mfaCode = typeof req.body.mfaCode === 'string' ? req.body.mfaCode.trim() : '';
      const recoveryCode = typeof req.body.recoveryCode === 'string' ? req.body.recoveryCode.trim() : '';

      if (!mfaCode && !recoveryCode) {
        res.status(200).json({
          success: true,
          message: 'Two-factor authentication required.',
          data: { mfaRequired: true, challengeToken: generateMfaChallengeToken(user.id) },
        });
        return;
      }

      const challengeToken = typeof req.body.challengeToken === 'string' ? req.body.challengeToken : '';
      if (verifyMfaChallengeToken(challengeToken) !== user.id) {
        throw new ApiError(401, 'Your verification session has expired. Please sign in again.');
      }

      let verified = false;
      let usedRecoveryCode = false;
      if (mfaCode) {
        verified = verifyTotp(decryptSecret(user.mfaSecret), mfaCode);
      } else {
        const consumed = await prisma.mfaRecoveryCode.updateMany({
          where: { userId: user.id, codeHash: hashRecoveryCode(recoveryCode), usedAt: null },
          data: { usedAt: new Date() },
        });
        verified = consumed.count === 1;
        usedRecoveryCode = verified;
      }

      if (!verified) {
        const attempts = user.failedLoginAttempts + 1;
        const lock = attempts >= maxLoginAttempts;
        await Promise.all([
          prisma.user.update({
            where: { id: user.id },
            data: lock
              ? { failedLoginAttempts: 0, lockedUntil: new Date(Date.now() + LOCKOUT_MINUTES * 60000) }
              : { failedLoginAttempts: attempts },
          }),
          logActivity(user.id, lock ? 'ACCOUNT_LOCKED' : 'MFA_FAILED', 'auth', user.id, { email: user.email, attempts }, req),
        ]);
        if (lock) {
          throw new ApiError(429, `Too many failed verification attempts. Account locked for ${LOCKOUT_MINUTES} minutes.`);
        }
        throw new ApiError(401, mfaCode ? 'Invalid verification code. Check your authenticator app and try again.' : 'Invalid recovery code.');
      }

      if (usedRecoveryCode) {
        await logActivity(user.id, 'MFA_RECOVERY_CODE_USED', 'auth', user.id, undefined, req);
      }
    }

    // The clinic's subscription state gates sign-in as well as every request: a suspended
    // clinic, a lapsed trial or an overdue payment cannot open a new session.
    const ORGANISATION_BRAND = { id: true, name: true, displayName: true, logoUrl: true, primaryColor: true, slug: true, currency: true, status: true } as const;
    const now = new Date();
    const [organisation, activeSessions] = await Promise.all([
      prisma.organisation.findUnique({
        where: { id: user.organisationId },
        select: {
          ...ORGANISATION_BRAND,
          trialEndsAt: true,
          graceEndsAt: true,
          isActive: true,
          subscriptions: { orderBy: { createdAt: 'desc' }, take: 1, select: { periodEnd: true } },
        },
      }),
      // Sessions are per device: a new sign-in does not kick out other active devices, so the
      // user can review and revoke them from Security. Only the MAX_SESSIONS most recent
      // devices are kept; expired rows are removed alongside the writes below.
      prisma.session.findMany({
        where: { userId: user.id, expiresAt: { gt: now } },
        orderBy: { createdAt: 'desc' },
        select: { id: true, createdAt: true, lastActiveAt: true, ipAddress: true, userAgent: true },
      }),
    ]);

    if (!isPlatformRole(user.role)) {
      const blocked = organisation ? organisationAccessError({ ...organisation, subscriptionEndsAt: organisation.subscriptions[0]?.periodEnd ?? null }) : 'Clinic account not found.';
      if (blocked) throw new ApiError(403, blocked, { code: 'ORG_BLOCKED' });
    }

    const latest = activeSessions[0];
    const lastLogin = latest
      ? { at: latest.lastActiveAt, ipAddress: latest.ipAddress, userAgent: latest.userAgent }
      : null;

    // Create the new session and finish all bookkeeping (expired/stale session cleanup,
    // failed-attempt reset, audit log) in one parallel round instead of six serial ones.
    const token = generateToken({
      userId: user.id,
      email: user.email,
      role: user.role as PrismaUserRole,
    });

    // Sessions expire after the admin-configured timeout (minutes).
    const expiresAt = new Date(Date.now() + sessionTimeout * 60 * 1000);
    const stale = activeSessions.slice(MAX_SESSIONS - 1);
    const writes: Promise<unknown>[] = [
      prisma.session.create({
        data: {
          userId: user.id,
          token: hashOpaqueToken(token),
          expiresAt,
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
        },
      }),
      prisma.session.deleteMany({ where: { userId: user.id, expiresAt: { lte: now } } }),
      logActivity(user.id, 'LOGIN_SUCCESS', 'auth', user.id, { role: user.role, mfa: user.mfaEnabled }, req),
    ];
    if (stale.length > 0) {
      writes.push(prisma.session.deleteMany({ where: { id: { in: stale.map((s) => s.id) } } }));
    }
    if (user.failedLoginAttempts !== 0 || user.lockedUntil) {
      writes.push(prisma.user.update({ where: { id: user.id }, data: { failedLoginAttempts: 0, lockedUntil: null } }));
    }
    await Promise.all(writes);

    res.status(200).json({
      success: true,
      message: 'Login successful.',
      data: {
        token,
        expiresAt,
        lastLogin,
        user: {
          id: user.id,
          email: user.email,
          firstName: user.firstName,
          lastName: user.lastName,
          role: user.role,
          status: user.status,
          mfaEnabled: user.mfaEnabled,
        },
        organisation: organisation
          ? {
              id: organisation.id,
              name: organisation.name,
              displayName: organisation.displayName,
              logoUrl: organisation.logoUrl,
              primaryColor: organisation.primaryColor,
              slug: organisation.slug,
              currency: organisation.currency,
              status: organisation.status,
            }
          : null,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/auth/logout
 * Invalidate the current session
 */
export const logout = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.substring(7);
      await prisma.session.deleteMany({ where: { token: hashOpaqueToken(token) } });
    }

    if (req.user) {
      await logActivity(req.user.userId, 'LOGOUT', 'auth', req.user.userId, undefined, req);
    }

    res.status(200).json({ success: true, message: 'Logged out successfully.' });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/auth/forgot-password
 * Send password reset email
 */
export const forgotPassword = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { email } = req.body;

    if (!email) {
      throw new ApiError(400, 'Email address is required.');
    }

    const emailValidation = validateEmail(email);
    if (!emailValidation.valid) {
      throw new ApiError(400, emailValidation.message || 'Invalid email format.');
    }

    // Always return success to prevent user enumeration
    const user = await prisma.user.findUnique({
      where: { email: email.trim().toLowerCase() },
    });

    if (user && user.status === 'ACTIVE') {
      const organisation = await prisma.organisation.findUnique({
        where: { id: user.organisationId },
        select: { name: true, displayName: true },
      });
      const resetToken = generateSecureToken();
      const resetTokenExpiry = getTokenExpiry(24); // 24 hours

      await prisma.user.update({
        where: { id: user.id },
        data: {
          // Only the digest is stored; the raw token exists solely in the emailed link.
          resetToken: hashOpaqueToken(resetToken),
          resetTokenExpiry,
        },
      });

      const resetUrl = `${publicAppUrl(req)}/reset-password?token=${resetToken}`;
      const template = emailTemplates.passwordReset(user.firstName, resetUrl, organisation);

      await sendEmail({
        to: user.email,
        subject: template.subject,
        html: template.html,
        text: template.text,
      });

      await logActivity(user.id, 'PASSWORD_RESET_REQUESTED', 'auth', user.id, undefined, req);
    }

    // Always return the same response
    res.status(200).json({
      success: true,
      message: 'If an account with that email exists, a password reset link has been sent.',
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/auth/reset-password
 * Reset password using token
 */
export const resetPassword = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { token, password, confirmPassword } = req.body;

    if (typeof token !== 'string' || !token) {
      throw new ApiError(400, 'Reset token is required.');
    }

    if (!password) {
      throw new ApiError(400, 'New password is required.');
    }

    if (password !== confirmPassword) {
      throw new ApiError(400, 'Passwords do not match.');
    }

    // Validate password strength
    const passwordValidation = validatePassword(password);
    if (!passwordValidation.valid) {
      throw new ApiError(400, 'Password does not meet requirements.', {
        errors: passwordValidation.errors,
      });
    }

    // Find user with valid reset token (lookup by digest of the emailed token)
    const user = await prisma.user.findFirst({
      where: {
        resetToken: hashOpaqueToken(token),
        resetTokenExpiry: { gt: new Date() },
      },
    });

    if (!user) {
      throw new ApiError(400, 'This reset link is invalid or has expired. Please request a new one.');
    }

    const organisation = await prisma.organisation.findUnique({
      where: { id: user.organisationId },
      select: { name: true, displayName: true },
    });

    // Hash new password
    const hashedPassword = await bcrypt.hash(password, 12);

    // Update password and clear reset token
    await prisma.user.update({
      where: { id: user.id },
      data: {
        password: hashedPassword,
        resetToken: null,
        resetTokenExpiry: null,
      },
    });

    // Invalidate all sessions
    await prisma.session.deleteMany({ where: { userId: user.id } });

    // Send confirmation email
    const template = emailTemplates.passwordChanged(user.firstName, organisation);
    await sendEmail({
      to: user.email,
      subject: template.subject,
      html: template.html,
      text: template.text,
    });

    await logActivity(user.id, 'PASSWORD_RESET_SUCCESS', 'auth', user.id, undefined, req);

    res.status(200).json({
      success: true,
      message: 'Password reset successfully. You can now log in with your new password.',
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/auth/me
 * Get current authenticated user
 */
export const getMe = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!req.user) {
      throw new ApiError(401, 'Not authenticated.');
    }

    const user = await prisma.user.findUnique({
      where: { id: req.user.userId },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        role: true,
        status: true,
        phone: true,
        dateOfBirth: true,
        createdAt: true,
        mfaEnabled: true,
        organisationId: true,
        patientProfile: { select: { patientId: true } },
        doctorProfile: { select: { doctorId: true, specialization: true, department: true } },
        nurseProfile: { select: { nurseId: true, department: true } },
      },
    });

    if (!user) {
      throw new ApiError(404, 'User not found.');
    }

    const organisation = await prisma.organisation.findUnique({
      where: { id: user.organisationId },
      select: { id: true, name: true, displayName: true, logoUrl: true, primaryColor: true, slug: true, currency: true, status: true },
    });
    const { organisationId: _organisationId, ...profile } = user;

    res.status(200).json({ success: true, data: { user: { ...profile, organisation } } });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/auth/change-password
 * Change password for authenticated user
 */
export const changePassword = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!req.user) {
      throw new ApiError(401, 'Not authenticated.');
    }

    const { currentPassword, newPassword, confirmPassword } = req.body;

    if (!currentPassword || !newPassword || !confirmPassword) {
      throw new ApiError(400, 'All password fields are required.');
    }

    if (newPassword !== confirmPassword) {
      throw new ApiError(400, 'New passwords do not match.');
    }

    const passwordValidation = validatePassword(newPassword);
    if (!passwordValidation.valid) {
      throw new ApiError(400, 'New password does not meet requirements.', {
        errors: passwordValidation.errors,
      });
    }

    const user = await prisma.user.findUnique({ where: { id: req.user.userId } });
    if (!user) {
      throw new ApiError(404, 'User not found.');
    }

    const isCurrentPasswordValid = await bcrypt.compare(currentPassword, user.password);
    if (!isCurrentPasswordValid) {
      throw new ApiError(400, 'Current password is incorrect.');
    }

    const hashedPassword = await bcrypt.hash(newPassword, 12);
    // A password change signs out every other device, keeping only the browser that made it.
    const revoked = await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { password: hashedPassword },
      });
      const result = await tx.session.deleteMany({
        where: { userId: user.id, ...(req.sessionId ? { id: { not: req.sessionId } } : {}) },
      });
      return result.count;
    });

    await logActivity(user.id, 'PASSWORD_CHANGED', 'auth', user.id, { otherSessionsRevoked: revoked }, req);

    res.status(200).json({
      success: true,
      message:
        revoked > 0
          ? `Password changed successfully. ${revoked} other session${revoked === 1 ? ' was' : 's were'} signed out.`
          : 'Password changed successfully.',
    });
  } catch (error) {
    next(error);
  }
};
