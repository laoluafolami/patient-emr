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

const router = Router();

// Public routes
router.post('/login', login);
router.post('/forgot-password', forgotPassword);
router.post('/reset-password', resetPassword);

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
router.post('/mfa/setup', authenticate, setupMfa);
router.post('/mfa/enable', authenticate, enableMfa);
router.post('/mfa/disable', authenticate, disableMfa);
router.post('/mfa/recovery-codes', authenticate, regenerateRecoveryCodes);

export default router;
