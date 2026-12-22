import { UserRole } from '@prisma/client';
import prisma from '../lib/prisma';
import { ApiError } from '../middleware/errorHandler';

/** How long a doctor's break-glass grant lasts before it must be renewed. */
export const EMERGENCY_GRANT_MINUTES = 60;

/** Visit statuses that mean the patient is still in the clinic (nursing station may open their chart). */
const ACTIVE_VISIT_STATUSES = [
  'WAITING',
  'TRIAGED',
  'ASSIGNED',
  'IN_CONSULTATION',
  'IN_LAB',
  'AWAITING_REVIEW',
  'AWAITING_PHARMACY',
] as const;

export type AccessBasis = 'admin' | 'care_team' | 'emergency';

export interface PatientAccess {
  basis: AccessBasis;
  reason?: string | null;
  expiresAt?: Date | null;
  grantId?: string | null;
}

const unique = (values: Array<string | null | undefined>) =>
  Array.from(new Set(values.filter((v): v is string => Boolean(v))));

/**
 * Patient user ids a staff member may open without break-glass. `null` means unrestricted (admin).
 *
 * - Doctor: anyone with a non-cancelled appointment or visit with them, or a consultation they wrote.
 *   This is per patient, not per encounter: a doctor newly assigned to a patient inherits the whole chart.
 * - Nurse: patients currently in the clinic flow plus anyone they triaged or recorded vitals/notes for.
 */
export const carePatientIds = async (userId: string, role: UserRole): Promise<string[] | null> => {
  if (role === 'ADMIN') return null;

  if (role === 'DOCTOR') {
    const [appointments, visits, consultations] = await Promise.all([
      prisma.appointment.findMany({
        where: { doctorId: userId, status: { not: 'CANCELLED' } },
        select: { patientId: true },
        distinct: ['patientId'],
      }),
      prisma.visit.findMany({
        where: { doctorId: userId, status: { not: 'CANCELLED' } },
        select: { patientId: true },
        distinct: ['patientId'],
      }),
      prisma.consultation.findMany({
        where: { doctorProfile: { userId } },
        select: { patientProfile: { select: { userId: true } } },
      }),
    ]);
    return unique([
      ...appointments.map((a) => a.patientId),
      ...visits.map((v) => v.patientId),
      ...consultations.map((c) => c.patientProfile?.userId),
    ]);
  }

  if (role === 'NURSE') {
    const [activeVisits, triagedVisits, vitals, records] = await Promise.all([
      prisma.visit.findMany({
        where: { status: { in: [...ACTIVE_VISIT_STATUSES] } },
        select: { patientId: true },
        distinct: ['patientId'],
      }),
      prisma.visit.findMany({
        where: { triagedById: userId, status: { not: 'CANCELLED' } },
        select: { patientId: true },
        distinct: ['patientId'],
      }),
      prisma.vitalSign.findMany({
        where: { nurseProfile: { userId } },
        select: { patientProfile: { select: { userId: true } } },
      }),
      prisma.patientRecord.findMany({
        where: { nurseProfile: { userId } },
        select: { patientProfile: { select: { userId: true } } },
      }),
    ]);
    return unique([
      ...activeVisits.map((v) => v.patientId),
      ...triagedVisits.map((v) => v.patientId),
      ...vitals.map((v) => v.patientProfile?.userId),
      ...records.map((r) => r.patientProfile?.userId),
    ]);
  }

  // Front desk, lab technicians and patients have no blanket chart access.
  return [];
};

/** Patient profile ids for `carePatientIds`, ready for `patientProfileId: { in: [...] }` filters. */
export const carePatientProfileIds = async (userId: string, role: UserRole): Promise<string[] | null> => {
  const userIds = await carePatientIds(userId, role);
  if (userIds === null) return null;
  if (userIds.length === 0) return [];
  const profiles = await prisma.patientProfile.findMany({
    where: { userId: { in: userIds } },
    select: { id: true },
  });
  return profiles.map((p) => p.id);
};

export const activeEmergencyGrant = async (grantedToUserId: string, patientUserId: string) =>
  prisma.patientAccessGrant.findFirst({
    where: {
      grantedToUserId,
      patientUserId,
      revokedAt: null,
      expiresAt: { gt: new Date() },
    },
    orderBy: { createdAt: 'desc' },
  });

/** Resolve how (and whether) a staff member may open a patient's chart. */
export const resolvePatientAccess = async (
  userId: string,
  role: UserRole,
  patientUserId: string
): Promise<PatientAccess | null> => {
  if (role === 'ADMIN') return { basis: 'admin' };
  if (role === 'PATIENT') return userId === patientUserId ? { basis: 'care_team' } : null;

  const ids = await carePatientIds(userId, role);
  if (ids === null) return { basis: 'admin' };
  if (ids.includes(patientUserId)) return { basis: 'care_team' };

  if (role === 'DOCTOR') {
    const grant = await activeEmergencyGrant(userId, patientUserId);
    if (grant) {
      return {
        basis: 'emergency',
        reason: grant.reason,
        expiresAt: grant.expiresAt,
        grantId: grant.id,
      };
    }
  }
  return null;
};

export const assertPatientAccess = async (userId: string, role: UserRole, patientUserId: string) => {
  const access = await resolvePatientAccess(userId, role, patientUserId);
  if (!access) {
    throw new ApiError(
      403,
      'This patient is not in your care. If you need to treat them, open emergency access with a reason.',
      { code: 'PATIENT_NOT_IN_CARE' }
    );
  }
  return access;
};

/** Throws a 403 when the current staff member may not open this patient's chart. */
export const assertPatientAccessForRequest = async (
  req: { user?: { userId: string; role: UserRole } },
  patientUserId: string
) => assertPatientAccess(req.user!.userId, req.user!.role, patientUserId);

/** Serialise access info for API responses. */
export const publicAccess = (access: PatientAccess) => ({
  basis: access.basis,
  reason: access.reason ?? null,
  expiresAt: access.expiresAt ?? null,
  grantId: access.grantId ?? null,
});
