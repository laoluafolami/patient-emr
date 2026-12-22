import { Router, Request, Response, NextFunction } from 'express';
import prisma from '../lib/prisma';
import { authenticate } from '../middleware/auth';
import { logActivity } from '../middleware/activityLogger';
import { ApiError } from '../middleware/errorHandler';

const router = Router();
router.use(authenticate);

const ORG_SELECT = {
  id: true, name: true, displayName: true, slug: true, plan: true, createdAt: true,
  logoUrl: true, primaryColor: true, currency: true, billingEmail: true, dataRetentionDays: true,
  status: true, closureRequestedAt: true, closureReason: true, closurePurgeAfter: true, legalHold: true, purgedAt: true,
} as const;

const shapeOrganisation = (org: {
  id: string; name: string; slug: string; plan: string; createdAt: Date;
  displayName: string | null; logoUrl: string | null; primaryColor: string | null; currency: string;
  billingEmail: string | null; dataRetentionDays: number;
  status: string; closureRequestedAt: Date | null; closureReason: string | null; closurePurgeAfter: Date | null;
  legalHold: boolean; purgedAt: Date | null;
}) => ({
  id: org.id,
  name: org.name,
  displayName: org.displayName,
  slug: org.slug,
  plan: org.plan,
  createdAt: org.createdAt,
  logoUrl: org.logoUrl,
  primaryColor: org.primaryColor,
  currency: org.currency,
  billingEmail: org.billingEmail,
  dataRetentionDays: org.dataRetentionDays,
  status: org.status,
  closureRequestedAt: org.closureRequestedAt,
  closureReason: org.closureReason,
  closurePurgeAfter: org.closurePurgeAfter,
  legalHold: org.legalHold,
  purgedAt: org.purgedAt,
});

// GET /api/organisation — the signed-in user's clinic
router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const organisation = await prisma.organisation.findUnique({
      where: { id: req.user!.organisationId },
      select: ORG_SELECT,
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

    const b = req.body ?? {};
    const data: { name?: string; displayName?: string | null; logoUrl?: string | null; primaryColor?: string } = {};

    if (b.name !== undefined) {
      const name = typeof b.name === 'string' ? b.name.trim() : '';
      if (name.length < 2 || name.length > 120) {
        throw new ApiError(400, 'Organisation name must be between 2 and 120 characters.');
      }
      data.name = name;
    }
    if (b.displayName !== undefined) {
      const displayName = typeof b.displayName === 'string' ? b.displayName.trim() : '';
      if (displayName.length > 80) throw new ApiError(400, 'Display name must be 80 characters or fewer.');
      data.displayName = displayName || null;
    }
    if (b.logoUrl !== undefined) {
      const logoUrl = typeof b.logoUrl === 'string' ? b.logoUrl.trim() : '';
      if (logoUrl && (!/^https:\/\//i.test(logoUrl) || logoUrl.length > 500)) {
        throw new ApiError(400, 'Logo URL must be an https:// address of 500 characters or fewer.');
      }
      data.logoUrl = logoUrl || null;
    }
    if (b.primaryColor !== undefined) {
      const primaryColor = typeof b.primaryColor === 'string' ? b.primaryColor.trim() : '';
      if (!/^#[0-9a-fA-F]{6}$/.test(primaryColor)) {
        throw new ApiError(400, 'Primary colour must be a hex colour such as #0F766E.');
      }
      data.primaryColor = primaryColor;
    }
    if (Object.keys(data).length === 0) {
      throw new ApiError(400, 'Provide at least one of name, displayName, logoUrl or primaryColor.');
    }

    const organisation = await prisma.organisation.update({
      where: { id: req.user!.organisationId },
      data,
      select: ORG_SELECT,
    });

    await logActivity(req.user!.userId, 'ORGANISATION_UPDATED', 'organisations', organisation.id, { fields: Object.keys(data) }, req);

    res.json({ success: true, data: { organisation: shapeOrganisation(organisation) } });
  } catch (error) {
    next(error);
  }
});

export default router;
