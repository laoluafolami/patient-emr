import { Router, Request, Response, NextFunction } from 'express';
import { UserRole } from '@prisma/client';
import prisma from '../lib/prisma';
import { runUnscoped } from '../lib/tenant';
import { authenticate, authorize } from '../middleware/auth';
import { ApiError } from '../middleware/errorHandler';
import { logPlatformAudit } from '../utils/platformBilling';
import { purgeBlockedReason, purgeOrganisation } from '../utils/closure';
import { runExport } from '../utils/dataExport';
import { sendEmail } from '../utils/email';
import { PLATFORM_ORGANISATION_ID } from '../utils/subscription';

/**
 * Platform console: clinic data requests — exports (including on a clinic's behalf),
 * closure requests, restore, legal hold and purge. Cross-tenant, so every query runs unscoped.
 */
const router = Router();
router.use(authenticate);
router.use(authorize(UserRole.PLATFORM_OWNER, UserRole.PLATFORM_SUPPORT));
const ownerOnly = authorize(UserRole.PLATFORM_OWNER);

const unwrap = (fn: (req: Request, res: Response) => Promise<void>) =>
  (req: Request, res: Response, next: NextFunction) => { fn(req, res).catch(next); };

// GET /api/platform/data/requests
router.get('/requests', unwrap(async (_req, res) => {
  await runUnscoped(async () => {
    const [exports, orgs] = await Promise.all([
      prisma.dataExport.findMany({ orderBy: { createdAt: 'desc' }, take: 100 }),
      prisma.organisation.findMany({
        where: { id: { not: PLATFORM_ORGANISATION_ID }, OR: [{ closureRequestedAt: { not: null } }, { purgedAt: { not: null } }] },
        orderBy: { closureRequestedAt: 'desc' },
        select: {
          id: true, name: true, displayName: true, slug: true, status: true, dataRetentionDays: true,
          closureRequestedAt: true, closureReason: true, closurePurgeAfter: true, legalHold: true, purgedAt: true, billingEmail: true,
        },
      }),
    ]);
    const orgIds = Array.from(new Set([...exports.map((e) => e.organisationId), ...orgs.map((o) => o.id)]));
    const orgNames = await prisma.organisation.findMany({ where: { id: { in: orgIds } }, select: { id: true, name: true, displayName: true } });
    const nameById = new Map(orgNames.map((o) => [o.id, o.displayName || o.name]));

    const now = Date.now();
    res.json({
      success: true,
      data: {
        exports: exports.map((e) => ({
          id: e.id, organisationId: e.organisationId, organisationName: nameById.get(e.organisationId) ?? e.organisationId,
          requestedByName: e.requestedByName, requestedByEmail: e.requestedByEmail,
          status: e.status, fileSizeBytes: e.fileSizeBytes, errorMessage: e.errorMessage,
          createdAt: e.createdAt, completedAt: e.completedAt, expiresAt: e.expiresAt, downloadCount: e.downloadCount,
        })),
        closures: orgs.map((o) => ({
          ...o,
          clinicName: o.displayName || o.name,
          purgeDue: Boolean(o.closureRequestedAt && !o.purgedAt && !o.legalHold && o.closurePurgeAfter && o.closurePurgeAfter.getTime() <= now),
          purgeBlocked: o.purgedAt ? null : purgeBlockedReason(o),
        })),
      },
    });
  });
}));

// POST /api/platform/data/clinics/:id/restore — platform owner withdraws a closure request (before purge)
router.post('/clinics/:id/restore', ownerOnly, unwrap(async (req, res) => {
  await runUnscoped(async () => {
    const org = await prisma.organisation.findUnique({ where: { id: req.params.id } });
    if (!org) throw new ApiError(404, 'Clinic not found.');
    if (org.purgedAt) throw new ApiError(409, 'This clinic has already been purged and cannot be restored.');
    if (!org.closureRequestedAt) throw new ApiError(409, 'This clinic has no closure request to restore.');

    const updated = await prisma.organisation.update({
      where: { id: org.id },
      data: { closureRequestedAt: null, closureReason: null, closurePurgeAfter: null },
    });
    await logPlatformAudit(req, 'CLINIC_CLOSURE_RESTORED', 'organisation', org.id, { reason: req.body?.reason ?? null, previousPurgeAfter: org.closurePurgeAfter?.toISOString() ?? null });

    const admins = await prisma.user.findMany({ where: { organisationId: org.id, role: 'ADMIN', status: 'ACTIVE' }, select: { email: true } });
    const clinicName = org.displayName || org.name;
    for (const to of Array.from(new Set([...admins.map((a) => a.email), ...(org.billingEmail ? [org.billingEmail] : [])]))) {
      await sendEmail({
        to,
        subject: `Your clinic ${clinicName} has been restored`,
        html: `<p>MediCore support has reopened <strong>${clinicName}</strong> on ${new Date().toUTCString()}. The closure request was withdrawn, full access is restored and no data will be deleted.</p>`,
        text: `MediCore support has reopened ${clinicName}. Full access is restored and no data will be deleted.`,
      }).catch(() => undefined);
    }
    res.json({ success: true, data: { id: updated.id, closureRequestedAt: updated.closureRequestedAt } });
  });
}));

// PATCH /api/platform/data/clinics/:id/legal-hold — pause (or resume) automatic purge
router.patch('/clinics/:id/legal-hold', ownerOnly, unwrap(async (req, res) => {
  await runUnscoped(async () => {
    const legalHold = req.body?.legalHold;
    if (typeof legalHold !== 'boolean') throw new ApiError(400, 'legalHold must be true or false.');
    const org = await prisma.organisation.findUnique({ where: { id: req.params.id } });
    if (!org) throw new ApiError(404, 'Clinic not found.');
    if (org.purgedAt) throw new ApiError(409, 'This clinic has already been purged.');

    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 500) : null;
    const updated = await prisma.organisation.update({ where: { id: org.id }, data: { legalHold } });
    await logPlatformAudit(req, legalHold ? 'CLINIC_LEGAL_HOLD_SET' : 'CLINIC_LEGAL_HOLD_RELEASED', 'organisation', org.id, { note, closurePurgeAfter: org.closurePurgeAfter?.toISOString() ?? null });
    res.json({ success: true, data: { id: updated.id, legalHold: updated.legalHold } });
  });
}));

// POST /api/platform/data/clinics/:id/purge — permanently erase a clinic whose retention period has ended
router.post('/clinics/:id/purge', ownerOnly, unwrap(async (req, res) => {
  await runUnscoped(async () => {
    const org = await prisma.organisation.findUnique({ where: { id: req.params.id } });
    if (!org) throw new ApiError(404, 'Clinic not found.');
    const confirmName = typeof req.body?.confirmName === 'string' ? req.body.confirmName.trim().toLowerCase() : '';
    const expected = [org.name, org.displayName].filter(Boolean).map((n) => String(n).trim().toLowerCase());
    if (!confirmName || !expected.includes(confirmName)) {
      throw new ApiError(400, `Type the clinic name exactly to confirm: ${org.displayName || org.name}`);
    }
    const blocked = purgeBlockedReason(org);
    if (blocked) throw new ApiError(409, blocked, { code: 'PURGE_BLOCKED' });

    const result = await purgeOrganisation(org.id, { userId: req.user!.userId, email: req.user!.email, role: req.user!.role });
    res.json({ success: true, data: result });
  });
}));

// POST /api/platform/data/clinics/:id/exports — prepare an export on the clinic's behalf
router.post('/clinics/:id/exports', unwrap(async (req, res) => {
  await runUnscoped(async () => {
    const org = await prisma.organisation.findUnique({ where: { id: req.params.id } });
    if (!org) throw new ApiError(404, 'Clinic not found.');
    if (org.purgedAt) throw new ApiError(409, 'This clinic has already been purged; there is nothing left to export.');
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 300) : null;
    if (!note) throw new ApiError(400, 'Record how the request was verified (for example: called the clinic admin).');

    const inFlight = await prisma.dataExport.findFirst({ where: { organisationId: org.id, status: 'PROCESSING' } });
    if (inFlight) throw new ApiError(409, 'An export for this clinic is already being prepared.');

    const created = await prisma.dataExport.create({
      data: {
        organisationId: org.id,
        requestedById: req.user!.userId,
        requestedByEmail: req.user!.email,
        requestedByName: `${req.user!.email} (MediCore support)`,
        fileName: `clinic-export-${new Date().toISOString().slice(0, 10)}.zip`,
        storedName: 'pending',
      },
    });
    await logPlatformAudit(req, 'CLINIC_EXPORT_REQUESTED_BY_PLATFORM', 'organisation', org.id, { exportId: created.id, note });
    res.status(202).json({ success: true, data: { id: created.id, status: created.status, organisationId: org.id } });

    setImmediate(() => { void runExport(created.id); });
  });
}));

export default router;
