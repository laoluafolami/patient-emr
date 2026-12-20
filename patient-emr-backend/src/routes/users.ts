import { Router } from 'express';
import {
  createUser,
  getUsers,
  getUserById,
  updateUser,
  adminResetPassword,
  adminResetMfa,
  deactivateUser,
  activateUser,
} from '../controllers/userController';
import { authenticate, adminOnly } from '../middleware/auth';

const router = Router();

// All user routes require authentication
router.use(authenticate);

// Admin-only routes
router.post('/', adminOnly, createUser);
router.get('/', adminOnly, getUsers);
router.post('/:id/reset-password', adminOnly, adminResetPassword);
router.post('/:id/reset-mfa', adminOnly, adminResetMfa);
router.post('/:id/deactivate', adminOnly, deactivateUser);
router.post('/:id/activate', adminOnly, activateUser);

// Current user's profile (alias so `/users/profile` resolves before `/:id`)
router.get('/profile', (req, _res, next) => {
  req.params.id = req.user!.userId;
  next();
}, getUserById);

// Admin or self
router.get('/:id', getUserById);
router.put('/:id', updateUser);

export default router;
