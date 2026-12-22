import { Router } from 'express';
import {
  createInvite,
  listInvites,
  revokeInvite,
  resendInvite,
  getInviteByToken,
  acceptInvite,
} from '../controllers/inviteController';
import { authenticate, adminOnly } from '../middleware/auth';

const router = Router();

// Public routes (the invitee is not signed in yet)
router.get('/token/:token', getInviteByToken);
router.post('/accept', acceptInvite);

// Admin-only routes
router.post('/', authenticate, adminOnly, createInvite);
router.get('/', authenticate, adminOnly, listInvites);
router.post('/:id/revoke', authenticate, adminOnly, revokeInvite);
router.post('/:id/resend', authenticate, adminOnly, resendInvite);

export default router;
