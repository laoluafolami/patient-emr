import { Router, Request, Response, NextFunction } from 'express';
import prisma from '../lib/prisma';
import { TENANT_MODELS } from '../lib/prisma';
import { authenticate } from '../middleware/auth';
import { logActivity } from '../middleware/activityLogger';
import { ApiError } from '../middleware/errorHandler';

const router = Router();
router.use(authenticate);

/** Fields that must never leave the database in a clinic export. */
const EXPORT_OMIT: Record<string, readonly string[]> = {
  User: ['password', 'resetToken', 'resetTokenExpiry', 'verifyToken', 'mfaSecret', 'mfaPendingSecret', 'failedLoginAttempts', 'lockedUntil'],
  Invite: ['tokenHash'],
  Subscription: ['paystackSubscriptionCode', 'paystackEmailToken'],
  SubscriptionPayment: ['authorizationCode', 'paidEmail'],
  ActivityLog: ['ipAddress', 'userAgent'],
};

const toCamel = (model: string) => model.charAt(0).toLowerCase() + model.slice(1);

/** Strip sensitive fields without mutating the row returned by Prisma. */
const sanitiseRow = (model: string, row: Record<string, unknown>) => {
  const omit = EXPORT_OMIT[model];
  if (!omit) return row;
  const clean = { ...row };
  for (const field of omit) delete clean[field];
  return clean;
};

const ORG_SELECT = {
  id: true, name: true, displayName: true, slug: true, plan: true, createdAt: true,
  logoUrl: true, primaryColor: true, currency: true, billingEmail: true, dataRetentionDays: true,
} as const;

const shapeOrganisation = (org: {
  id: string; name: string; slug: string; plan: string; createdAt: Date;
  displayName: string | null; logoUrl: string | null; primaryColor: string | null; currency: string;
  billingEmail: string | null; dataRetentionDays: number;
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

// GET /api/organisation/export — admin-only portable JSON copy of this clinic's records.
router.get('/export', async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (req.user!.role !== 'ADMIN') {
      throw new ApiError(403, 'Only an administrator can export clinic data.');
    }
    const organisation = await prisma.organisation.findUnique({
      where: { id: req.user!.organisationId },
      select: { ...ORG_SELECT, status: true, trialEndsAt: true, graceEndsAt: true },
    });
    if (!organisation) throw new ApiError(404, 'Organisation not found.');

    // Every query below runs inside the request's tenant context, so Prisma injects this
    // clinic's organisationId. TENANT_MODELS excludes global tables (sessions, MFA codes).
    const data: Record<string, unknown[]> = {};
    const counts: Record<string, number> = {};
    for (const model of TENANT_MODELS) {
      const delegate = (prisma as any)[toCamel(model)];
      if (!delegate?.findMany) continue;
      const rows = await delegate.findMany();
      data[model] = rows.map((row: Record<string, unknown>) => sanitiseRow(model, row));
      counts[model] = rows.length;
    }

    const exportedAt = new Date();
    const payload = {
      format: 'medicore-clinic-export-v1',
      exportedAt: exportedAt.toISOString(),
      organisation: {
        id: organisation.id, name: organisation.name, displayName: organisation.displayName,
        slug: organisation.slug, plan: organisation.plan, status: organisation.status, createdAt: organisation.createdAt,
      },
      notes: [
        'This file contains your clinic records only. Other clinics and platform tables are excluded.',
        'Passwords, MFA secrets, invitation tokens and stored card tokens are never exported.',
        'Uploaded lab result files are stored separately and are not embedded in this JSON export.',
      ],
      counts,
      data,
    };

    await logActivity(req.user!.userId, 'CLINIC_DATA_EXPORTED', 'organisation', organisation.id, {
      counts, totalRows: Object.values(counts).reduce((sum, n) => sum + n, 0),
    }, req);

    const stamp = exportedAt.toISOString().replace(/[-:]/g, '').slice(0, 15);
    const safeSlug = organisation.slug.replace(/[^a-z0-9-]/gi, '') || 'clinic';
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeSlug}-export-${stamp}.json"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(JSON.stringify(payload, null, 2));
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
