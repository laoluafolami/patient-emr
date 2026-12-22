import prisma from '../lib/prisma';
import { ApiError } from '../middleware/errorHandler';
import { loadSettings } from './settings';

/** Clinic consulting blocks (local time): morning 9–12, afternoon 14–17. Single source for slot listing and validation. */
export const CLINIC_SESSIONS: Array<[number, number]> = [
  [9, 12],
  [14, 17],
];

const DAY_MS = 86400000;

export type SlotUnavailableReason = 'leave' | 'day-full' | 'booked' | 'past';

export interface Slot {
  label: string;
  scheduledAt: string;
  available: boolean;
  reason?: SlotUnavailableReason;
}

/** Parse a calendar date "YYYY-MM-DD" into the local day's [00:00:00.000, 23:59:59.999] window. */
export const parseDayWindow = (value: unknown, field = 'date'): { dayStart: Date; dayEnd: Date } => {
  const raw = String(value ?? '');
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!match) throw new ApiError(400, `${field} must be in YYYY-MM-DD format.`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dayStart = new Date(year, month - 1, day, 0, 0, 0, 0);
  if (dayStart.getFullYear() !== year || dayStart.getMonth() !== month - 1 || dayStart.getDate() !== day || month < 1 || month > 12) {
    throw new ApiError(400, `Invalid calendar date: ${raw}.`);
  }
  const dayEnd = new Date(year, month - 1, day, 23, 59, 59, 999);
  return { dayStart, dayEnd };
};

export const findDoctorLeave = (doctorId: string, start: Date, end: Date) =>
  prisma.doctorLeave.findFirst({
    where: { doctorId, cancelledAt: null, startDate: { lte: end }, endDate: { gte: start } },
    orderBy: { startDate: 'asc' },
  });

const slotLabel = (minutes: number): string => {
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return `${hours % 12 === 0 ? 12 : hours % 12}:${String(mins).padStart(2, '0')} ${hours >= 12 ? 'PM' : 'AM'}`;
};

/**
 * Every bookable slot for a doctor on a calendar day, with why unavailable slots are blocked.
 * When rescheduling, pass the appointment's own id as excludeAppointmentId so its current slot stays selectable.
 */
export const listSlots = async (doctorId: string, date: string, excludeAppointmentId?: string) => {
  const { dayStart, dayEnd } = parseDayWindow(date);
  const { appointmentDuration, maxPerDay, advanceBookingDays } = await loadSettings();

  if (dayStart.getTime() > Date.now() + advanceBookingDays * DAY_MS) {
    throw new ApiError(400, `Appointments can only be booked up to ${advanceBookingDays} days ahead.`);
  }

  const [leave, booked] = await Promise.all([
    findDoctorLeave(doctorId, dayStart, dayEnd),
    prisma.appointment.findMany({
      where: {
        doctorId,
        status: { not: 'CANCELLED' },
        scheduledAt: { gte: dayStart, lte: dayEnd },
        ...(excludeAppointmentId ? { id: { not: excludeAppointmentId } } : {}),
      },
      select: { scheduledAt: true, duration: true },
    }),
  ]);

  const now = Date.now();
  const dayFull = booked.length >= maxPerDay;
  const slots: Slot[] = [];

  for (const [startHour, endHour] of CLINIC_SESSIONS) {
    for (let minutes = startHour * 60; minutes < endHour * 60; minutes += appointmentDuration) {
      const slotStart = new Date(dayStart);
      slotStart.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
      const slotEnd = new Date(slotStart.getTime() + appointmentDuration * 60000);
      const overlaps = booked.some((apt) => {
        const aptStart = new Date(apt.scheduledAt);
        const aptEnd = new Date(aptStart.getTime() + (apt.duration || appointmentDuration) * 60000);
        return slotStart < aptEnd && slotEnd > aptStart;
      });

      let reason: SlotUnavailableReason | undefined;
      if (leave) reason = 'leave';
      else if (dayFull) reason = 'day-full';
      else if (overlaps) reason = 'booked';
      else if (slotStart.getTime() <= now) reason = 'past';

      slots.push({ label: slotLabel(minutes), scheduledAt: slotStart.toISOString(), available: !reason, ...(reason ? { reason } : {}) });
    }
  }

  return {
    doctorId,
    date,
    slots,
    leave: leave ? { id: leave.id, startDate: leave.startDate, endDate: leave.endDate, reason: leave.reason } : null,
  };
};

/**
 * Validate that an appointment can be booked at `scheduledAt` and return the normalised date/duration.
 * Throws 400 for bad/past/too-far times and 409 for doctor availability conflicts.
 */
export const assertSlotBookable = async (params: {
  doctorId: string;
  patientId: string;
  scheduledAt: Date;
  duration?: number;
  excludeAppointmentId?: string;
}): Promise<{ scheduled: Date; duration: number }> => {
  const { doctorId, patientId, excludeAppointmentId } = params;
  const scheduled = params.scheduledAt;
  if (Number.isNaN(scheduled.getTime())) throw new ApiError(400, 'Invalid scheduled time.');

  const { appointmentDuration, maxPerDay, advanceBookingDays } = await loadSettings();
  const duration = params.duration && params.duration > 0 ? Math.min(Math.round(params.duration), 240) : appointmentDuration;

  const now = Date.now();
  if (scheduled.getTime() <= now) throw new ApiError(400, 'Appointments cannot be booked in the past.');
  if (scheduled.getTime() > now + advanceBookingDays * DAY_MS) {
    throw new ApiError(400, `Appointments can only be booked up to ${advanceBookingDays} days ahead.`);
  }

  const dayStart = new Date(scheduled);
  dayStart.setHours(0, 0, 0, 0);
  const dayEnd = new Date(scheduled);
  dayEnd.setHours(23, 59, 59, 999);
  const outsideClinicHours = CLINIC_SESSIONS.every(([startHour, endHour]) => {
    const start = new Date(dayStart);
    start.setHours(startHour, 0, 0, 0);
    const end = new Date(dayStart);
    end.setHours(endHour, 0, 0, 0);
    return scheduled < start || scheduled >= end;
  });
  if (outsideClinicHours) {
    throw new ApiError(400, 'Clinic hours are 9:00 AM–12:00 PM and 2:00 PM–5:00 PM.');
  }

  const leave = await findDoctorLeave(doctorId, scheduled, scheduled);
  if (leave) {
    throw new ApiError(409, 'The doctor is on leave on that date. Please choose another day.', { code: 'DOCTOR_ON_LEAVE', leaveId: leave.id });
  }

  const conflictWindowStart = new Date(scheduled.getTime() - 240 * 60000);
  const conflictWindowEnd = new Date(scheduled.getTime() + 240 * 60000);
  const [sameDay, nearby] = await Promise.all([
    prisma.appointment.count({
      where: {
        doctorId,
        status: { not: 'CANCELLED' },
        scheduledAt: { gte: dayStart, lte: dayEnd },
        ...(excludeAppointmentId ? { id: { not: excludeAppointmentId } } : {}),
      },
    }),
    prisma.appointment.findMany({
      where: {
        doctorId,
        status: { not: 'CANCELLED' },
        scheduledAt: { gte: conflictWindowStart, lte: conflictWindowEnd },
        ...(excludeAppointmentId ? { id: { not: excludeAppointmentId } } : {}),
      },
      select: { scheduledAt: true, duration: true },
    }),
  ]);

  if (sameDay >= maxPerDay) {
    throw new ApiError(409, `This doctor is fully booked on that day (limit ${maxPerDay} appointments).`, { code: 'DAY_FULL' });
  }

  const slotEnd = new Date(scheduled.getTime() + duration * 60000);
  const overlaps = nearby.some((apt) => {
    const aptStart = new Date(apt.scheduledAt);
    const aptEnd = new Date(aptStart.getTime() + (apt.duration || appointmentDuration) * 60000);
    return scheduled < aptEnd && slotEnd > aptStart;
  });
  if (overlaps) {
    throw new ApiError(409, 'That time slot has just been taken. Please pick another time.', { code: 'SLOT_TAKEN' });
  }

  // A patient cannot be in two places at once.
  const patientClash = await prisma.appointment.findFirst({
    where: {
      patientId,
      doctorId: { not: doctorId },
      status: { not: 'CANCELLED' },
      scheduledAt: { gte: conflictWindowStart, lte: conflictWindowEnd },
      ...(excludeAppointmentId ? { id: { not: excludeAppointmentId } } : {}),
    },
    select: { scheduledAt: true, duration: true },
  });
  if (patientClash) {
    const clashStart = new Date(patientClash.scheduledAt);
    const clashEnd = new Date(clashStart.getTime() + (patientClash.duration || appointmentDuration) * 60000);
    if (scheduled < clashEnd && slotEnd > clashStart) {
      throw new ApiError(409, 'The patient already has another appointment at that time.', { code: 'PATIENT_CLASH' });
    }
  }

  return { scheduled, duration };
};

/**
 * Offer a cancelled doctor's freed time to the oldest waiting patients.
 * Entries for that doctor (or "any doctor") move from WAITING to OFFERED so reception can call and rebook them.
 */
export const offerWaitlistForDoctor = async (doctorId: string, limit = 3) => {
  const candidates = await prisma.waitlistEntry.findMany({
    where: { status: 'WAITING', OR: [{ doctorId }, { doctorId: null }] },
    orderBy: [{ preferredDate: 'asc' }, { createdAt: 'asc' }],
    take: limit,
    include: { patient: { select: { id: true, firstName: true, lastName: true, phone: true } } },
  });
  const offered = [];
  for (const entry of candidates) {
    const updated = await prisma.waitlistEntry.update({ where: { id: entry.id }, data: { status: 'OFFERED', offeredAt: new Date() } });
    offered.push({ ...updated, patient: entry.patient });
  }
  return offered;
};
