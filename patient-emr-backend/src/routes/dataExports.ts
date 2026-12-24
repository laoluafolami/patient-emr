import { Router, Request, Response, NextFunction } from 'express';
import fs from 'fs';
import bcrypt from 'bcryptjs';
import prisma from '../lib/prisma';
import { authenticate } from '../middleware/auth';
import { logActivity } from '../middleware/activityLogger';
import { ApiError } from '../middleware/errorHandler';
import { runExport, exportFilePath, EXPORT_TTL_HOURS } from '../utils/dataExport';
import { sendEmail } from '../utils/email';
import { PLATFORM_ORGANISATION_ID } from '../utils/subscription';

const router = Router();
router.use(authenticate);

const requireAdmin = (req: Request) => {
  if (req.user!.role !== 'ADMIN') throw new ApiError(403, 'Only a clinic administrator can manage data exports or close the clinic.');
};

/** Re-authentication: destructive or data-releasing actions need the admin's current password. */
const verifyPassword = async (req: Request, password: unknown) => {
  if (typeof password !== 'string' || !password) {
    throw new ApiError(400, 'Enter your current password to confirm this action.');
  }
  const user = await prisma.user.findUnique({ where: { id: req.user!.userId }, select: { password: true } });
  if (!user || !(await bcrypt.compare(password, user.password))) {
    throw new ApiError(403, 'That password is not correct.', { code: 'WRONG_PASSWORD' });
  }
};

const shapeExport = (e: {
  id: string; status: string; fileSizeBytes: number; recordCounts: string | null; errorMessage: string | null;
  expiresAt: Date | null; downloadedAt: Date | null; downloadCount: number; createdAt: Date; completedAt: Date | null;
  requestedByName: string | null; requestedByEmail: string | null;
}) => ({
  id: e.id,
  status: e.status,
  fileSizeBytes: e.fileSizeBytes,
  recordCounts: e.recordCounts ? JSON.parse(e.recordCounts) : null,
  errorMessage: e.errorMessage,
  expiresAt: e.expiresAt,
  downloadedAt: e.downloadedAt,
  downloadCount: e.downloadCount,
  createdAt: e.createdAt,
  completedAt: e.completedAt,
  requestedByName: e.requestedByName,
  requestedByEmail: e.requestedByEmail,
  downloadUrl: e.status === 'READY' ? `/api/data-exports/${e.id}/download` : null,
});

const adminEmails = async (organisationId: string, extra: Array<string | null> = []) => {
  const admins = await prisma.user.findMany({
    where: { organisationId, role: 'ADMIN', status: 'ACTIVE' }, select: { email: true },
  });
  return Array.from(new Set([...admins.map((a) => a.email), ...extra.filter((x): x is string => Boolean(x))]));
};

// GET /api/data-exports — this clinic's export history, newest first
router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const [rows, org] = await Promise.all([
      prisma.dataExport.findMany({ orderBy: { createdAt: 'desc' }, take: 50 }),
      prisma.organisation.findUnique({
        where: { id: req.user!.organisationId },
        select: { displayName: true, name: true, dataRetentionDays: true, closureRequestedAt: true, closureReason: true, closurePurgeAfter: true, legalHold: true },
      }),
    ]);
    res.json({
      success: true,
      data: {
        exports: rows.map(shapeExport),
        ttlHours: EXPORT_TTL_HOURS,
        organisation: org ? { displayName: org.displayName, name: org.name, dataRetentionDays: org.dataRetentionDays, closureRequestedAt: org.closureRequestedAt, closureReason: org.closureReason, closurePurgeAfter: org.closurePurgeAfter, legalHold: org.legalHold } : null,
      },
    });
  } catch (error) { next(error); }
});

// POST /api/data-exports — prepare a full copy of the clinic's data; body { password }
router.post('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    requireAdmin(req);
    await verifyPassword(req, req.body?.password);
    const organisationId = req.user!.organisationId;

    const inFlight = await prisma.dataExport.findFirst({ where: { status: 'PROCESSING' } });
    if (inFlight) {
      throw new ApiError(409, 'An export is already being prepared. It will appear here in a moment.', { code: 'EXPORT_IN_PROGRESS' });
    }

    const actor = await prisma.user.findUnique({ where: { id: req.user!.userId }, select: { firstName: true, lastName: true, email: true } });
    const created = await prisma.dataExport.create({
      data: {
        organisationId,
        requestedById: req.user!.userId,
        requestedByEmail: actor?.email ?? req.user!.email,
        requestedByName: actor ? `${actor.firstName} ${actor.lastName}`.trim() : null,
        fileName: `clinic-export-${new Date().toISOString().slice(0, 10)}.zip`,
        storedName: 'pending',
      },
    });
    await logActivity(req.user!.userId, 'DATA_EXPORT_REQUESTED', 'data_export', created.id, undefined, req);
    res.status(202).json({ success: true, data: { export: shapeExport(created) } });

    setImmediate(() => { void runExport(created.id); });
  } catch (error) { next(error); }
});

// GET /api/data-exports/:id/download — stream the prepared archive (expires after EXPORT_TTL_HOURS)
router.get('/:id/download', async (req: Request, res: Response, next: NextFunction) => {
  try {
    requireAdmin(req);
    const record = await prisma.dataExport.findUnique({ where: { id: req.params.id } });
    if (!record) throw new ApiError(404, 'Export not found.');
    if (record.status === 'PROCESSING') throw new ApiError(409, 'This export is still being prepared.');
    if (record.status === 'FAILED') throw new ApiError(410, 'This export failed. Request a new one.');
    if (record.status === 'EXPIRED' || (record.expiresAt && record.expiresAt.getTime() < Date.now())) {
      throw new ApiError(410, 'This download link has expired. Request a fresh export — it only takes a moment.');
    }
    const filePath = exportFilePath(record.storedName);
    if (!fs.existsSync(filePath)) throw new ApiError(410, 'The export file is no longer on the server. Request a fresh export.');

    await prisma.dataExport.update({
      where: { id: record.id },
      data: { downloadCount: { increment: 1 }, downloadedAt: new Date() },
    });
    await logActivity(req.user!.userId, 'DATA_EXPORT_DOWNLOADED', 'data_export', record.id, undefined, req);

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${record.fileName}"`);
    res.setHeader('Cache-Control', 'no-store');
    fs.createReadStream(filePath).pipe(res);
  } catch (error) { next(error); }
});

// POST /api/data-exports/closure — ask to close the clinic; body { password, reason? }
router.post('/closure', async (req: Request, res: Response, next: NextFunction) => {
  try {
    requireAdmin(req);
    await verifyPassword(req, req.body?.password);
    const organisationId = req.user!.organisationId;
    if (organisationId === PLATFORM_ORGANISATION_ID) throw new ApiError(400, 'The platform organisation cannot be closed from here.');

    const org = await prisma.organisation.findUnique({ where: { id: organisationId } });
    if (!org) throw new ApiError(404, 'Organisation not found.');
    if (org.purgedAt) throw new ApiError(409, 'This clinic has already been closed and its data deleted.');
    if (org.closureRequestedAt) throw new ApiError(409, 'Closure has already been requested for this clinic.');

    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 500) : null;
    const now = new Date();
    const purgeAfter = new Date(now.getTime() + org.dataRetentionDays * 24 * 60 * 60 * 1000);

    const updated = await prisma.organisation.update({
      where: { id: organisationId },
      data: { closureRequestedAt: now, closureReason: reason || null, closurePurgeAfter: purgeAfter },
    });
    // Stop any renewal so the clinic is not charged again while it winds down.
    await prisma.subscription.updateMany({
      where: { organisationId, status: { in: ['ACTIVE', 'TRIALING', 'PAST_DUE'] } },
      data: { cancelAtPeriodEnd: true },
    });
    await logActivity(req.user!.userId, 'CLINIC_CLOSURE_REQUESTED', 'organisation', organisationId, { purgeAfter: purgeAfter.toISOString(), reason }, req);
    await prisma.platformAuditLog.create({
      data: {
        actorId: req.user!.userId, actorEmail: req.user!.email, actorRole: req.user!.role,
        action: 'CLINIC_CLOSURE_REQUESTED', targetType: 'organisation', targetId: organisationId,
        metadata: { purgeAfter: purgeAfter.toISOString(), reason: reason || null },
      },
    }).catch(() => undefined);

    const clinicName = org.displayName || org.name;
    for (const to of await adminEmails(organisationId, [org.billingEmail])) {
      await sendEmail({
        to,
        subject: `Clinic closure requested — ${clinicName}`,
        html: `<div style="font-family:Segoe UI,Arial,sans-serif;max-width:600px;margin:0 auto;color:#0f172a">
          <h2>Clinic closure requested for ${clinicName}</h2>
          <p>An administrator asked to close this clinic on ${now.toUTCString()}.</p>
          <p><strong>What happens now:</strong> the clinic is <strong>read-only</strong> immediately. Everyone can still sign in and read records,
          and administrators can download a complete data export from <em>Data &amp; Privacy</em>.</p>
          <p><strong>Data deletion:</strong> unless the closure is withdrawn or the platform places a legal hold, all clinic records
          (including uploaded lab reports) will be permanently deleted on <strong>${purgeAfter.toUTCString()}</strong>. A deletion certificate will be emailed to you.</p>
          <p>Changed your mind? Open <em>Data &amp; Privacy</em> and choose <em>Withdraw closure request</em> before that date.</p>
        </div>`,
        text: `Clinic closure requested for ${clinicName} on ${now.toUTCString()}. The clinic is read-only. Data is permanently deleted on ${purgeAfter.toUTCString()} unless withdrawn or legally held.`,
      }).catch(() => undefined);
    }

    res.json({ success: true, data: { closureRequestedAt: updated.closureRequestedAt, closurePurgeAfter: updated.closurePurgeAfter, dataRetentionDays: org.dataRetentionDays } });
  } catch (error) { next(error); }
});

// DELETE /api/data-exports/closure — withdraw a closure request during the grace period; body { password }
router.delete('/closure', async (req: Request, res: Response, next: NextFunction) => {
  try {
    requireAdmin(req);
    await verifyPassword(req, req.body?.password);
    const organisationId = req.user!.organisationId;
    const org = await prisma.organisation.findUnique({ where: { id: organisationId } });
    if (!org) throw new ApiError(404, 'Organisation not found.');
    if (org.purgedAt) throw new ApiError(409, 'This clinic has already been closed and its data deleted.');
    if (!org.closureRequestedAt) throw new ApiError(409, 'This clinic is not being closed.');

    await prisma.organisation.update({
      where: { id: organisationId },
      data: { closureRequestedAt: null, closureReason: null, closurePurgeAfter: null },
    });
    await logActivity(req.user!.userId, 'CLINIC_CLOSURE_WITHDRAWN', 'organisation', organisationId, undefined, req);
    await prisma.platformAuditLog.create({
      data: {
        actorId: req.user!.userId, actorEmail: req.user!.email, actorRole: req.user!.role,
        action: 'CLINIC_CLOSURE_WITHDRAWN', targetType: 'organisation', targetId: organisationId,
      },
    }).catch(() => undefined);

    for (const to of await adminEmails(organisationId, [org.billingEmail])) {
      await sendEmail({
        to,
        subject: `Clinic closure withdrawn — ${org.displayName || org.name}`,
        html: `<p>The closure request for <strong>${org.displayName || org.name}</strong> was withdrawn on ${new Date().toUTCString()}. Full write access is restored and no data will be deleted.</p>`,
        text: `The closure request for ${org.displayName || org.name} was withdrawn. Full access is restored and no data will be deleted.`,
      }).catch(() => undefined);
    }

    res.json({ success: true, message: 'Closure withdrawn. The clinic is fully active again.' });
  } catch (error) { next(error); }
});

export default router;
