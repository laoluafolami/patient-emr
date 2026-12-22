import prisma from '../lib/prisma';
import { ApiError } from '../middleware/errorHandler';
import { UserRole } from '@prisma/client';

export const userBriefSelect = {
  id: true,
  firstName: true,
  lastName: true,
  email: true,
  role: true,
} as const;

/**
 * Resolve a patient's User record (with profile) from either their user id
 * or their human-friendly patientId (e.g. "P-0001").
 */
export const resolvePatientUser = async (identifier: string) => {
  if (!identifier) throw new ApiError(400, 'Patient ID is required.');

  let patient = await prisma.user.findFirst({
    where: { id: identifier, role: 'PATIENT' },
    include: { patientProfile: true },
  });

  if (!patient) {
    patient = await prisma.user.findFirst({
      where: { role: 'PATIENT', patientProfile: { patientId: identifier } },
      include: { patientProfile: true },
    });
  }

  if (!patient || !patient.patientProfile) {
    throw new ApiError(404, 'Patient not found.');
  }

  return patient as typeof patient & { patientProfile: NonNullable<typeof patient.patientProfile> };
};

export const requireDoctorProfile = async (userId: string) => {
  const profile = await prisma.doctorProfile.findUnique({ where: { userId } });
  if (!profile) throw new ApiError(403, 'A doctor profile is required for this action.');
  return profile;
};

export const requireNurseProfile = async (userId: string) => {
  const profile = await prisma.nurseProfile.findUnique({ where: { userId } });
  if (!profile) throw new ApiError(403, 'A nurse profile is required for this action.');
  return profile;
};

/** The patient profile id for the currently authenticated patient user. */
export const currentPatientProfileId = async (userId: string, role: UserRole) => {
  if (role !== 'PATIENT') return undefined;
  const profile = await prisma.patientProfile.findUnique({ where: { userId } });
  if (!profile) throw new ApiError(404, 'Patient profile not found.');
  return profile.id;
};

export const startOfDay = (d = new Date()) => {
  const copy = new Date(d);
  copy.setHours(0, 0, 0, 0);
  return copy;
};

export const endOfDay = (d = new Date()) => {
  const copy = new Date(d);
  copy.setHours(23, 59, 59, 999);
  return copy;
};

export const parseOptionalNumber = (value: unknown): number | undefined => {
  if (value === undefined || value === null || value === '') return undefined;
  const n = Number(value);
  if (!Number.isFinite(n)) throw new ApiError(400, 'A numeric value was expected.');
  return n;
};

export const parseOptionalDate = (value: unknown, field: string): Date | undefined => {
  if (value === undefined || value === null || value === '') return undefined;
  const d = new Date(String(value));
  if (Number.isNaN(d.getTime())) throw new ApiError(400, `Invalid date for ${field}.`);
  return d;
};

export const requireString = (value: unknown, field: string): string => {
  if (typeof value !== 'string' || !value.trim()) {
    throw new ApiError(400, `${field} is required.`);
  }
  return value.trim();
};
