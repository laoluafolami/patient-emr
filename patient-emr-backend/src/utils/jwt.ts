import jwt from 'jsonwebtoken';
import { randomBytes, randomUUID } from 'crypto';
import { JwtPayload } from '../types';

// Development-only placeholder. In production a missing JWT_SECRET is a startup error
// (see utils/startupConfig.ts) and every signing/verification call refuses to fall back.
const DEV_FALLBACK_SECRET = 'dev-only-insecure-secret-change-me';

const jwtSecret = (): string => {
  const configured = process.env.JWT_SECRET;
  if (configured && configured.trim()) return configured;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET must be set in production.');
  }
  return DEV_FALLBACK_SECRET;
};

const jwtExpiration = (): string => process.env.JWT_EXPIRATION || '8h';

/**
 * Generate an access JWT token
 */
export const generateToken = (payload: Omit<JwtPayload, 'iat' | 'exp'>): string => {
  // jti keeps every session token unique: without it, two sign-ins in the same second
  // produce identical JWTs and the second Session row collides on the unique token column.
  return jwt.sign(payload, jwtSecret(), { expiresIn: jwtExpiration(), jwtid: randomUUID() } as jwt.SignOptions);
};

/**
 * Verify and decode a JWT token
 */
export const verifyToken = (token: string): JwtPayload => {
  try {
    const decoded = jwt.verify(token, jwtSecret()) as JwtPayload;
    return decoded;
  } catch (error) {
    if (error instanceof jwt.TokenExpiredError) {
      throw new Error('TOKEN_EXPIRED');
    }
    if (error instanceof jwt.JsonWebTokenError) {
      throw new Error('TOKEN_INVALID');
    }
    throw new Error('TOKEN_VERIFICATION_FAILED');
  }
};

/**
 * Short-lived token issued after a correct password when the account has MFA enabled.
 * It only proves the password step passed; it cannot be used for API access (the
 * authenticate middleware requires a matching Session row, which this token has none).
 */
export const generateMfaChallengeToken = (userId: string): string =>
  jwt.sign({ userId, purpose: 'mfa-challenge' }, jwtSecret(), { expiresIn: '5m' });

export const verifyMfaChallengeToken = (token: string): string | null => {
  try {
    const decoded = jwt.verify(token, jwtSecret()) as { userId?: string; purpose?: string };
    if (decoded.purpose !== 'mfa-challenge' || !decoded.userId) return null;
    return decoded.userId;
  } catch {
    return null;
  }
};

/**
 * Generate a cryptographically secure random token for password reset / email verification
 */
export const generateSecureToken = (): string => {
  return randomBytes(48).toString('hex');
};

/**
 * Get token expiry date (24 hours from now)
 */
export const getTokenExpiry = (hours: number = 24): Date => {
  const expiry = new Date();
  expiry.setHours(expiry.getHours() + hours);
  return expiry;
};
