import { Router, Request, Response, NextFunction } from 'express';
import prisma from '../lib/prisma';
import { authenticate } from '../middleware/auth';
import { logActivity } from '../middleware/activityLogger';
import { ApiError } from '../middleware/errorHandler';

const router = Router();
router.use(authenticate);

const shapeOrganisation = (org: { id: string; name: string; slug: string; plan: string; createdAt: Date }) => ({
  id: org.id,
  name: org.name,
  slug: org.slug,
  plan: org.plan,
  createdAt: org.createdAt,
});

// GET /api/organisation — the signed-in user's clinic
router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const organisation = await prisma.organisation.findUnique({
      where: { id: req.user!.organisationId },
      select: { id: true, name: true, slug: true, plan: true, createdAt: true },
    });
    if (!organisation) throw new ApiError(404, 'Organisation not found.');
    res.json({ success: true, data: { organisation: shapeOrganisation(organisation) } });
  } catch (error) {
    next(error);
  }
});

// PATCH /api/organisation — admins can rename their clinic
router.patch('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (req.user!.role !== 'ADMIN') {
      throw new ApiError(403, 'Only an administrator can update the organisation.');
    }

    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (name.length < 2 || name.length > 120) {
      throw new ApiError(400, 'Organisation name must be between 2 and 120 characters.');
    }

    const organisation = await prisma.organisation.update({
      where: { id: req.user!.organisationId },
      data: { name },
      select: { id: true, name: true, slug: true, plan: true, createdAt: true },
    });

    await logActivity(req.user!.userId, 'ORGANISATION_UPDATED', 'organisations', organisation.id, { name }, req);

    res.json({ success: true, data: { organisation: shapeOrganisation(organisation) } });
  } catch (error) {
    next(error);
  }
});

export default router;
