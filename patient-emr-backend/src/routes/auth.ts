import { Router } from 'express';
import {
  login,
  logout,
  forgotPassword,
  resetPassword,
  getMe,
  changePassword,
} from '../controllers/authController';
import {
  setupMfa,
  enableMfa,
  disableMfa,
  regenerateRecoveryCodes,
  getMfaStatus,
} from '../controllers/mfaController';
import { listSessions, revokeSession, revokeOtherSessions } from '../controllers/sessionController';
import { authenticate } from '../middleware/auth';
import { rateLimit } from '../middleware/rateLimit';
import { businessOutcome } from '../observability/middleware';

const router = Router();

const FIFTEEN_MINUTES = 15 * 60 * 1000;

// Only failed attempts count toward the sign-in limit (successful logins refund their hit),
// so normal multi-device use never trips it while password guessing is capped per IP and account.
const loginLimiter = rateLimit({
  name: 'login',
  windowMs: FIFTEEN_MINUTES,
  max: 30,
  refundStatusBelow: 400,
  keys: (req) => [`ip:${req.ip || req.socket.remoteAddress || 'unknown'}`],
  message: 'Too many sign-in attempts. Please wait a few minutes and try again.',
});
const loginAccountLimiter = rateLimit({
  name: 'login-account',
  windowMs: FIFTEEN_MINUTES,
  max: 10,
  refundStatusBelow: 400,
  keys: (req) => [typeof req.body?.email === 'string' ? `email:${req.body.email}` : undefined],
  message: 'Too many sign-in attempts for this account. Please wait a few minutes and try again.',
});
// Password reset emails cost money and can be used to harass an inbox: cap both per IP and per address.
const forgotPasswordLimiter = rateLimit({
  name: 'forgot-password',
  windowMs: FIFTEEN_MINUTES,
  max: 10,
  keys: (req) => [`ip:${req.ip || req.socket.remoteAddress || 'unknown'}`],
  message: 'Too many password reset requests. Please wait a few minutes and try again.',
});
const forgotPasswordAccountLimiter = rateLimit({
  name: 'forgot-password-account',
  windowMs: FIFTEEN_MINUTES,
  max: 5,
  keys: (req) => [typeof req.body?.email === 'string' ? `email:${req.body.email}` : undefined],
  message: 'Too many password reset requests for this account. Please wait a few minutes and try again.',
});
const resetPasswordLimiter = rateLimit({
  name: 'reset-password',
  windowMs: FIFTEEN_MINUTES,
  max: 20,
  keys: (req) => [`ip:${req.ip || req.socket.remoteAddress || 'unknown'}`],
  message: 'Too many password reset attempts. Please wait a few minutes and try again.',
});
// Failed MFA step-up attempts (wrong TOTP / password) are capped per signed-in user; successes are refunded.
const mfaLimiter = rateLimit({
  name: 'mfa',
  windowMs: FIFTEEN_MINUTES,
  max: 20,
  refundStatusBelow: 400,
  keys: (req) => [req.user?.userId ? `user:${req.user.userId}` : undefined],
  message: 'Too many verification attempts. Please wait a few minutes and try again.',
});

// Public routes
router.post('/login', loginLimiter, loginAccountLimiter, businessOutcome('login'), login);
router.post('/forgot-password', forgotPasswordLimiter, forgotPasswordAccountLimiter, forgotPassword);
router.post('/reset-password', resetPasswordLimiter, resetPassword);

// Protected routes (require authentication)
router.post('/logout', authenticate, logout);
router.get('/me', authenticate, getMe);
router.post('/change-password', authenticate, changePassword);

// Session controls (the signed-in user's own devices)
router.get('/sessions', authenticate, listSessions);
router.delete('/sessions/others', authenticate, revokeOtherSessions);
router.delete('/sessions/:id', authenticate, revokeSession);

// Two-factor authentication (signed-in user managing their own account)
router.get('/mfa/status', authenticate, getMfaStatus);
router.post('/mfa/setup', authenticate, mfaLimiter, setupMfa);
router.post('/mfa/enable', authenticate, mfaLimiter, enableMfa);
router.post('/mfa/disable', authenticate, mfaLimiter, disableMfa);
router.post('/mfa/recovery-codes', authenticate, mfaLimiter, regenerateRecoveryCodes);

export default router;
