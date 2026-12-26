import { Request, Response, NextFunction } from 'express';
import bcrypt from 'bcryptjs';
import QRCode from 'qrcode';
import prisma from '../lib/prisma';
import { ApiError } from '../middleware/errorHandler';
import { logActivity } from '../middleware/activityLogger';
import {
  generateTotpSecret,
  verifyTotp,
  encryptSecret,
  decryptSecret,
  buildOtpauthUrl,
  generateRecoveryCodes,
  hashRecoveryCode,
} from '../utils/mfa';

const ISSUER = 'MediCore EMR';

const loadUser = async (userId: string) => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, password: true, role: true, mfaEnabled: true, mfaSecret: true, mfaPendingSecret: true },
  });
  if (!user) throw new ApiError(404, 'User not found.');
  return user;
};

const replaceRecoveryCodes = async (userId: string): Promise<string[]> => {
  const codes = generateRecoveryCodes();
  await prisma.$transaction([
    prisma.mfaRecoveryCode.deleteMany({ where: { userId } }),
    prisma.mfaRecoveryCode.createMany({ data: codes.map((c) => ({ userId, codeHash: hashRecoveryCode(c) })) }),
  ]);
  return codes;
};

/**
 * POST /api/auth/mfa/setup
 * Issues a new pending TOTP secret and a QR code; MFA is not active until /enable confirms a code.
 */
export const setupMfa = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const user = await loadUser(req.user!.userId);
    if (user.mfaEnabled) {
      throw new ApiError(400, 'Two-factor authentication is already enabled. Disable it first to set up a new device.');
    }

    const secret = generateTotpSecret();
    const otpauthUrl = buildOtpauthUrl(user.email, secret, ISSUER);
    const qrCodeDataUrl = await QRCode.toDataURL(otpauthUrl, { margin: 1, width: 240, errorCorrectionLevel: 'M' });

    await prisma.user.update({ where: { id: user.id }, data: { mfaPendingSecret: encryptSecret(secret) } });

    res.status(200).json({ success: true, data: { secret, otpauthUrl, qrCodeDataUrl, issuer: ISSUER, account: user.email } });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/auth/mfa/enable
 * Confirms the pending secret with a live code, turns MFA on and returns one-time recovery codes.
 */
export const enableMfa = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const user = await loadUser(req.user!.userId);
    if (user.mfaEnabled) throw new ApiError(400, 'Two-factor authentication is already enabled.');

    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    const secret = decryptSecret(user.mfaPendingSecret);
    if (!secret) throw new ApiError(400, 'Start two-factor setup first to get a QR code.');
    if (!verifyTotp(secret, code)) {
      throw new ApiError(400, 'That code is not valid. Make sure your phone\'s clock is accurate and enter the newest 6-digit code.');
    }

    const recoveryCodes = generateRecoveryCodes();
    await prisma.$transaction([
      prisma.user.update({
        where: { id: user.id },
        data: { mfaEnabled: true, mfaSecret: encryptSecret(secret), mfaPendingSecret: null },
      }),
      prisma.mfaRecoveryCode.deleteMany({ where: { userId: user.id } }),
      prisma.mfaRecoveryCode.createMany({ data: recoveryCodes.map((c) => ({ userId: user.id, codeHash: hashRecoveryCode(c) })) }),
    ]);

    await logActivity(user.id, 'MFA_ENABLED', 'auth', user.id, { role: user.role }, req);
    res.status(200).json({ success: true, message: 'Two-factor authentication is now on.', data: { mfaEnabled: true, recoveryCodes } });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/auth/mfa/disable
 * Requires the account password plus a current authenticator code.
 */
export const disableMfa = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const user = await loadUser(req.user!.userId);
    if (!user.mfaEnabled) throw new ApiError(400, 'Two-factor authentication is not enabled.');
    if (user.role === 'PLATFORM_OWNER') {
      throw new ApiError(400, 'Two-factor authentication is required for platform owners and cannot be turned off. Ask another platform owner to reset it if you need to move to a new device.');
    }

    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    if (!password || !code) throw new ApiError(400, 'Enter your password and a current authenticator code.');

    if (!(await bcrypt.compare(password, user.password))) {
      throw new ApiError(401, 'Your password is incorrect.');
    }
    if (!verifyTotp(decryptSecret(user.mfaSecret), code)) {
      throw new ApiError(400, 'That authenticator code is not valid.');
    }

    await prisma.$transaction([
      prisma.user.update({ where: { id: user.id }, data: { mfaEnabled: false, mfaSecret: null, mfaPendingSecret: null } }),
      prisma.mfaRecoveryCode.deleteMany({ where: { userId: user.id } }),
    ]);

    await logActivity(user.id, 'MFA_DISABLED', 'auth', user.id, undefined, req);
    res.status(200).json({ success: true, message: 'Two-factor authentication has been turned off.', data: { mfaEnabled: false } });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/auth/mfa/recovery-codes
 * Replaces all recovery codes (old ones stop working immediately); requires password + authenticator code.
 */
export const regenerateRecoveryCodes = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const user = await loadUser(req.user!.userId);
    if (!user.mfaEnabled) throw new ApiError(400, 'Two-factor authentication is not enabled.');

    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    if (!password || !code) throw new ApiError(400, 'Enter your password and a current authenticator code.');

    if (!(await bcrypt.compare(password, user.password))) {
      throw new ApiError(401, 'Your password is incorrect.');
    }
    if (!verifyTotp(decryptSecret(user.mfaSecret), code)) {
      throw new ApiError(400, 'That authenticator code is not valid.');
    }

    const recoveryCodes = await replaceRecoveryCodes(user.id);
    await logActivity(user.id, 'MFA_RECOVERY_CODES_REGENERATED', 'auth', user.id, undefined, req);
    res.status(200).json({ success: true, message: 'New recovery codes generated. Previous codes no longer work.', data: { recoveryCodes } });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/auth/mfa/status
 */
export const getMfaStatus = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.userId },
      select: { mfaEnabled: true, mfaPendingSecret: true },
    });
    if (!user) throw new ApiError(404, 'User not found.');
    const remaining = user.mfaEnabled
      ? await prisma.mfaRecoveryCode.count({ where: { userId: req.user!.userId, usedAt: null } })
      : 0;
    res.status(200).json({
      success: true,
      data: { mfaEnabled: user.mfaEnabled, recoveryCodesRemaining: remaining },
    });
  } catch (error) {
    next(error);
  }
};
