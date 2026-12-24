import fs from 'fs';
import prisma from '../lib/prisma';
import { resolveLabFilePath } from '../lib/labUploads';
import { PLATFORM_ORGANISATION_ID } from './subscription';
import { sendEmail } from './email';

/**
 * Every table that belongs to a clinic, in an order that never breaks a foreign key:
 * rows that are pointed at are deleted after the rows that point at them.
 */
const PURGE_ORDER: Array<[keyof typeof prisma & string, string]> = [
  ['dispenseItem', 'dispense_items'],
  ['prescriptionDispense', 'dispenses'],
  ['payment', 'payments'],
  ['invoiceItem', 'invoice_items'],
  ['invoice', 'invoices'],
  ['report', 'reports'],
  ['labResult', 'lab_results'],
  ['labOrder', 'lab_orders'],
  ['vitalSign', 'vitals'],
  ['stockBatch', 'stock_batches'],
  ['prescription', 'prescriptions'],
  ['drug', 'drugs'],
  ['consultation', 'consultations'],
  ['patientRecord', 'patient_records'],
  ['doctorLeave', 'doctor_leaves'],
  ['waitlistEntry', 'waitlist'],
  ['visit', 'visits'],
  ['appointment', 'appointments'],
  ['message', 'messages'],
  ['notification', 'notifications'],
  ['patientAccessGrant', 'access_grants'],
  ['invite', 'invites'],
  ['activityLog', 'activity_logs'],
  ['doctorProfile', 'doctor_profiles'],
  ['nurseProfile', 'nurse_profiles'],
  ['patientProfile', 'patient_profiles'],
  ['user', 'users'],
  ['systemSetting', 'settings'],
  ['subscriptionPayment', 'subscription_payments'],
  ['subscription', 'subscriptions'],
  ['dataExport', 'data_exports'],
];

export type PurgeResult = { certificateRef: string; purgedAt: string; deleted: Record<string, number>; filesDeleted: number };

export const certificateRef = (organisationId: string, purgedAt: Date) => `DEL-${organisationId}-${purgedAt.toISOString().slice(0, 10)}`;

/** Why an organisation cannot be purged right now, or null when it can. */
export const purgeBlockedReason = (org: {
  id: string; closureRequestedAt: Date | null; closurePurgeAfter: Date | null; legalHold: boolean; purgedAt: Date | null;
}, now: Date = new Date()): string | null => {
  if (org.id === PLATFORM_ORGANISATION_ID) return 'The platform organisation cannot be deleted.';
  if (org.purgedAt) return 'This clinic has already been purged.';
  if (!org.closureRequestedAt || !org.closurePurgeAfter) return 'This clinic has not requested closure.';
  if (org.legalHold) return 'A legal hold is active on this clinic; release it before purging.';
  if (org.closurePurgeAfter.getTime() > now.getTime()) return `The retention period ends on ${org.closurePurgeAfter.toISOString()}.`;
  return null;
};

const audit = (data: { actorId?: string | null; actorEmail?: string | null; actorRole?: string; action: string; targetId: string; metadata?: Record<string, unknown> }) =>
  prisma.platformAuditLog.create({
    data: {
      actorId: data.actorId ?? 'system',
      actorEmail: data.actorEmail ?? 'system@medicore.health',
      actorRole: data.actorRole ?? 'SYSTEM',
      action: data.action,
      targetType: 'organisation',
      targetId: data.targetId,
      metadata: (data.metadata ?? undefined) as any,
    },
  }).catch(() => undefined);

/**
 * Permanently delete every record that belongs to one clinic. Callers must already have checked
 * purgeBlockedReason; this re-checks under the hood so a stale click can never purge early.
 * The Organisation row itself is kept (marked purgedAt) as the anchor for the deletion certificate.
 */
export async function purgeOrganisation(
  organisationId: string,
  actor: { userId?: string | null; email?: string | null; role?: string } = {}
): Promise<PurgeResult> {
  const org = await prisma.organisation.findUnique({ where: { id: organisationId } });
  if (!org) throw Object.assign(new Error('Clinic not found.'), { status: 404 });
  const blocked = purgeBlockedReason(org);
  if (blocked) throw Object.assign(new Error(blocked), { status: 409, code: 'PURGE_BLOCKED' });

  const admins = await prisma.user.findMany({
    where: { organisationId, role: 'ADMIN' }, select: { email: true, firstName: true },
  });
  const labFiles = await prisma.labResult.findMany({
    where: { organisationId, fileUrl: { not: null } }, select: { fileUrl: true },
  });

  const deleted: Record<string, number> = {};
  // Messages reference users without a cascade, so remove them first; everything else follows PURGE_ORDER.
  for (const [model, label] of PURGE_ORDER) {
    const delegate = (prisma as any)[model];
    const result = await delegate.deleteMany({ where: { organisationId } });
    if (result.count) deleted[label] = result.count;
  }

  let filesDeleted = 0;
  for (const { fileUrl } of labFiles) {
    if (!fileUrl) continue;
    const filePath = resolveLabFilePath(fileUrl);
    if (fs.existsSync(filePath)) { fs.rmSync(filePath, { force: true }); filesDeleted += 1; }
  }

  const purgedAt = new Date();
  const ref = certificateRef(organisationId, purgedAt);
  await prisma.organisation.update({
    where: { id: organisationId },
    data: { status: 'CANCELLED', isActive: false, purgedAt },
  });
  await audit({
    actorId: actor.userId ?? null, actorEmail: actor.email ?? null, actorRole: actor.role ?? 'SYSTEM',
    action: 'CLINIC_PURGED', targetId: organisationId,
    metadata: { certificateRef: ref, deleted, filesDeleted },
  });

  const recipients = Array.from(new Set([
    ...admins.map((a) => a.email).filter(Boolean),
    ...(org.billingEmail ? [org.billingEmail] : []),
  ]));
  const clinicName = org.displayName || org.name;
  for (const to of recipients) {
    await sendEmail({
      to,
      subject: `Deletion certificate ${ref} — ${clinicName}`,
      html: `
        <div style="font-family:Segoe UI,Arial,sans-serif;max-width:600px;margin:0 auto;color:#0f172a">
          <div style="background:#0f172a;color:#fff;padding:22px 26px;border-radius:14px 14px 0 0">
            <h2 style="margin:0;font-size:19px">Certificate of data deletion</h2>
            <p style="margin:6px 0 0;font-size:13px;color:#94a3b8">Reference ${ref}</p>
          </div>
          <div style="border:1px solid #e2e8f0;border-top:0;padding:24px 26px;border-radius:0 0 14px 14px">
            <p>This certifies that on <strong>${purgedAt.toUTCString()}</strong>, all records held by MediCore EMR for
            <strong>${clinicName}</strong> (organisation <code>${organisationId}</code>) were permanently erased.</p>
            <p>Record counts erased:</p>
            <ul style="font-size:13px;color:#334155">${Object.entries(deleted).map(([t, n]) => `<li>${t.replace(/_/g, ' ')}: <strong>${n}</strong></li>`).join('')}</ul>
            <p style="font-size:13px;color:#334155">Uploaded lab report files deleted: <strong>${filesDeleted}</strong>.</p>
            <p style="font-size:13px;color:#475569">Not deleted: the clinic's account name and closure dates (kept so this certificate can be verified)
            and MediCore's platform audit log of this purge. If you need a copy of your records after today, use the data export
            you downloaded before the deletion; statutory financial records remain your responsibility to keep.</p>
            <p style="font-size:12px;color:#94a3b8;margin-top:18px">MediCore EMR · data protection contact: privacy@medicore.health</p>
          </div>
        </div>`,
      text: `Deletion certificate ${ref}\nOn ${purgedAt.toUTCString()} all MediCore EMR records for ${clinicName} (${organisationId}) were permanently erased: ${JSON.stringify(deleted)}; ${filesDeleted} files.`,
    }).catch(() => undefined);
  }

  return { certificateRef: ref, purgedAt: purgedAt.toISOString(), deleted, filesDeleted };
}

/** Find clinics whose retention period has ended and purge them. Returns how many were purged. */
export async function runPurgeSweep(): Promise<Array<{ organisationId: string; result: PurgeResult }>> {
  const now = new Date();
  const candidates = await prisma.organisation.findMany({
    where: {
      id: { not: PLATFORM_ORGANISATION_ID },
      closureRequestedAt: { not: null },
      closurePurgeAfter: { lte: now },
      legalHold: false,
      purgedAt: null,
    },
    select: { id: true },
  });
  const done: Array<{ organisationId: string; result: PurgeResult }> = [];
  for (const c of candidates) {
    try {
      const result = await purgeOrganisation(c.id, { email: 'scheduler@medicore.health', role: 'SYSTEM' });
      done.push({ organisationId: c.id, result });
    } catch (error) {
      console.error(`[lifecycle] purge failed for ${c.id}:`, (error as Error).message);
    }
  }
  return done;
}
