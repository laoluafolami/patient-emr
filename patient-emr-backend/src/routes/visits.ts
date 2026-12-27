import { Router, Request, Response, NextFunction } from 'express';
import bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';
import { AppointmentStatus, UserRole, VisitStatus } from '@prisma/client';
import prisma from '../lib/prisma';
import { authenticate, reception, triageStaff, doctorOnly } from '../middleware/auth';
import { logActivity } from '../middleware/activityLogger';
import { ApiError } from '../middleware/errorHandler';
import {
  endOfDay,
  parseOptionalDate,
  requireDoctorProfile,
  requireString,
  startOfDay,
} from '../utils/clinical';
import { nextPatientId } from '../utils/patientId';
import { resolvePatientAccess } from '../utils/access';
import { findAccountByEmail, isUniqueViolation } from '../utils/accountLookup';
import { businessOutcome } from '../observability/middleware';

const router = Router();
router.use(authenticate);

export const visitInclude = {
  patient: {
    select: {
      id: true,
      firstName: true,
      lastName: true,
      email: true,
      phone: true,
      dateOfBirth: true,
      patientProfile: {
        select: {
          patientId: true,
          bloodType: true,
          allergies: true,
          hmoProvider: true,
          hmoPlan: true,
          hmoMemberId: true,
          insuranceNumber: true,
        },
      },
    },
  },
  doctor: {
    select: {
      id: true,
      firstName: true,
      lastName: true,
      doctorProfile: { select: { specialization: true, department: true } },
    },
  },
  appointment: { select: { id: true, scheduledAt: true, status: true, duration: true, reason: true } },
  consultation: { select: { id: true, status: true, diagnosis: true, chiefComplaint: true, notes: true, followUpDate: true, startedAt: true, completedAt: true } },
  vitalSigns: { orderBy: { recordedAt: 'desc' as const }, take: 1 },
  labOrders: {
    orderBy: { orderedAt: 'desc' as const },
    include: {
      orderedBy: { select: { id: true, firstName: true, lastName: true } },
      resultedBy: { select: { id: true, firstName: true, lastName: true } },
      reviewedBy: { select: { id: true, firstName: true, lastName: true } },
      results: { orderBy: { createdAt: 'asc' as const } },
    },
  },
} as const;

/**
 * Visit payloads carry embedded consultation notes and lab results, so shape them by role:
 * the treating doctor gets the full record, patients get their own visit without unsigned notes,
 * and reception, the lab bench and the nursing queue get vitals and flow status only
 * (clinical notes stay on the care-scoped consultations and records endpoints).
 */
export const visitIncludeFor = (role: UserRole) => {
  if (role === 'ADMIN' || role === 'DOCTOR') return visitInclude;
  if (role === 'PATIENT') {
    return {
      ...visitInclude,
      consultation: { select: { id: true, status: true, startedAt: true, completedAt: true } },
    };
  }
  return {
    patient: visitInclude.patient,
    doctor: visitInclude.doctor,
    appointment: visitInclude.appointment,
    vitalSigns: visitInclude.vitalSigns,
    consultation: { select: { id: true, status: true } },
    labOrders: { select: { id: true, status: true, orderedAt: true } },
  };
};

const ACTIVE_STATUSES: VisitStatus[] = [
  'WAITING',
  'TRIAGED',
  'ASSIGNED',
  'IN_CONSULTATION',
  'IN_LAB',
  'AWAITING_REVIEW',
  'AWAITING_PHARMACY',
];

const parseDay = (value: unknown): { gte: Date; lte: Date } | undefined => {
  if (value === undefined || value === null || value === '') return undefined;
  const raw = String(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) throw new ApiError(400, 'date must be in YYYY-MM-DD format.');
  const [y, m, d] = raw.split('-').map(Number);
  const day = new Date(y, m - 1, d);
  if (day.getFullYear() !== y || day.getMonth() !== m - 1 || day.getDate() !== d) {
    throw new ApiError(400, 'Invalid calendar date.');
  }
  return { gte: startOfDay(day), lte: endOfDay(day) };
};

const sameLocalDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

const ensureVisitAccess = (req: Request, visit: { patientId: string; doctorId: string | null }) => {
  const role = req.user!.role;
  if (role === 'PATIENT' && visit.patientId !== req.user!.userId) {
    throw new ApiError(403, 'You do not have access to this visit.');
  }
  if (role === 'DOCTOR' && visit.doctorId !== req.user!.userId) {
    throw new ApiError(403, 'This visit is not assigned to you.');
  }
};

// GET /api/visits — queue / visit list (today by default)
router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const where: any = {};
    const role = req.user!.role;

    if (role === 'PATIENT') {
      where.patientId = req.user!.userId;
    } else if (role === 'DOCTOR') {
      where.doctorId = req.user!.userId;
    }

    const day = parseDay(req.query.date);
    if (day) where.checkedInAt = day;
    else if (req.query.date === undefined) where.checkedInAt = { gte: startOfDay(), lte: endOfDay() };

    if (req.query.active === 'true') where.status = { in: ACTIVE_STATUSES };
    else if (req.query.status) {
      const statuses = String(req.query.status).split(',').map((s) => s.trim().toUpperCase());
      for (const status of statuses) {
        if (!Object.values(VisitStatus).includes(status as VisitStatus)) {
          throw new ApiError(400, `Invalid visit status: ${status}`);
        }
      }
      where.status = { in: statuses as VisitStatus[] };
    }

    if (req.query.doctorId && role !== 'DOCTOR') where.doctorId = String(req.query.doctorId);

    const visits = await prisma.visit.findMany({
      where,
      orderBy: { checkedInAt: 'asc' },
      take: 200,
      include: visitIncludeFor(req.user!.role),
    });

    res.json({ success: true, data: { visits } });
  } catch (error) {
    next(error);
  }
});

// POST /api/visits — front-desk registration / check-in (creates a WAITING visit)
router.post('/', reception, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const patientId = requireString(req.body.patientId, 'Patient ID');
    const appointmentId = req.body.appointmentId ? String(req.body.appointmentId) : null;
    const reason = req.body.reason ? String(req.body.reason).trim().slice(0, 500) : null;

    const patient = await prisma.user.findFirst({
      where: { id: patientId, role: 'PATIENT' },
      include: { patientProfile: true },
    });
    if (!patient || !patient.patientProfile) throw new ApiError(404, 'Patient not found.');
    if (patient.status !== 'ACTIVE') throw new ApiError(409, 'This patient account is not active.');

    let appointment = null;
    if (appointmentId) {
      appointment = await prisma.appointment.findUnique({ where: { id: appointmentId } });
      if (!appointment) throw new ApiError(404, 'Appointment not found.');
      if (appointment.patientId !== patient.id) {
        throw new ApiError(400, 'That appointment belongs to a different patient.');
      }
      if (!['SCHEDULED', 'CONFIRMED'].includes(appointment.status)) {
        throw new ApiError(409, `Appointment is already ${appointment.status.toLowerCase().replace(/_/g, ' ')}.`);
      }
      if (!sameLocalDay(appointment.scheduledAt, new Date())) {
        throw new ApiError(409, 'Only appointments scheduled for today can be checked in.');
      }
      const linked = await prisma.visit.findUnique({ where: { appointmentId } });
      if (linked) throw new ApiError(409, 'This appointment has already been checked in.');
    }

    const todaysVisit = await prisma.visit.findFirst({
      where: {
        patientId: patient.id,
        status: { in: ACTIVE_STATUSES },
        checkedInAt: { gte: startOfDay(), lte: endOfDay() },
      },
    });
    if (todaysVisit) throw new ApiError(409, 'This patient already has an active visit today.');

    const visit = await prisma.$transaction(async (tx) => {
      const created = await tx.visit.create({
        data: {
          patientId: patient.id,
          appointmentId: appointment?.id ?? null,
          reason: reason || appointment?.reason || null,
          checkedInById: req.user!.userId,
          status: 'WAITING',
        },
        include: visitIncludeFor(req.user!.role),
      });
      if (appointment) {
        await tx.appointment.update({ where: { id: appointment.id }, data: { status: 'CHECKED_IN' } });
      }
      return created;
    });

    await logActivity(req.user!.userId, 'VISIT_CHECKED_IN', 'visits', visit.id, { patientId: patient.id }, req);
    res.status(201).json({ success: true, message: 'Patient checked in. Please proceed to vitals.', data: { visit } });
  } catch (error) {
    next(error);
  }
});

// POST /api/visits/patients — register a new patient at front desk (with HMO details)
router.post('/patients', reception, businessOutcome('patient_registration'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const firstName = requireString(req.body.firstName, 'First name').slice(0, 80);
    const lastName = requireString(req.body.lastName, 'Last name').slice(0, 80);
    const phone = req.body.phone ? String(req.body.phone).trim().slice(0, 30) : null;
    const dateOfBirth = parseOptionalDate(req.body.dateOfBirth, 'dateOfBirth') || null;
    if (dateOfBirth && dateOfBirth > new Date()) throw new ApiError(400, 'Date of birth cannot be in the future.');

    const emailInput = req.body.email ? String(req.body.email).trim().toLowerCase() : '';
    if (emailInput && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailInput)) {
      throw new ApiError(400, 'Invalid email address.');
    }
    const email = emailInput || `walkin-${randomBytes(6).toString('hex')}@patients.local`;
    const existing = await findAccountByEmail(email);
    if (existing) throw new ApiError(409, 'An account with this email address already exists.');

    const pick = (v: unknown, max = 120) => (v === undefined || v === null || String(v).trim() === '' ? null : String(v).trim().slice(0, max));
    const hmoProvider = pick(req.body.hmoProvider);
    const hmoPlan = pick(req.body.hmoPlan);
    const hmoMemberId = pick(req.body.hmoMemberId, 80);
    const insuranceNumber = pick(req.body.insuranceNumber, 80);
    const address = pick(req.body.address, 300);
    const reason = pick(req.body.reason, 500);

    // Walk-in accounts cannot be logged into until an admin resets the password.
    const password = await bcrypt.hash(randomBytes(24).toString('hex'), 10);

    const { patient, visit } = await prisma.$transaction(async (tx) => {
      const patientId = await nextPatientId(tx);
      const created = await tx.user.create({
        data: {
          email,
          password,
          firstName,
          lastName,
          role: 'PATIENT',
          phone,
          dateOfBirth,
          createdBy: req.user!.userId,
          patientProfile: {
            create: {
              patientId,
              hmoProvider,
              hmoPlan,
              hmoMemberId,
              insuranceNumber,
              address,
            },
          },
        },
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          phone: true,
          dateOfBirth: true,
          role: true,
          patientProfile: {
            select: {
              patientId: true,
              hmoProvider: true,
              hmoPlan: true,
              hmoMemberId: true,
              insuranceNumber: true,
              bloodType: true,
              allergies: true,
            },
          },
        },
      });
      const createdVisit = await tx.visit.create({
        data: {
          patientId: created.id,
          reason,
          checkedInById: req.user!.userId,
          status: 'WAITING',
        },
        include: visitIncludeFor(req.user!.role),
      });
      return { patient: created, visit: createdVisit };
    }).catch((error: unknown) => {
      if (isUniqueViolation(error)) throw new ApiError(409, 'An account with this email address already exists.');
      throw error;
    });

    await logActivity(req.user!.userId, 'PATIENT_REGISTERED', 'users', patient.id, { visitId: visit.id, hmoProvider }, req);
    res.status(201).json({ success: true, message: 'Patient registered and checked in for vitals.', data: { patient, visit } });
  } catch (error) {
    next(error);
  }
});

// GET /api/visits/patients/search?q= — reception looks up an existing patient for check-in
router.get('/patients/search', reception, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const q = String(req.query.q || '').trim().slice(0, 80);
    if (q.length < 2) {
      res.json({ success: true, data: { patients: [] } });
      return;
    }
    // Every word must match somewhere, so "John Doe" finds the patient whose names are split across two columns.
    const terms = q.split(/\s+/).filter(Boolean).slice(0, 5);
    const patients = await prisma.user.findMany({
      where: {
        role: 'PATIENT',
        status: 'ACTIVE',
        AND: terms.map((term) => ({
          OR: [
            { firstName: { contains: term, mode: 'insensitive' as const } },
            { lastName: { contains: term, mode: 'insensitive' as const } },
            { phone: { contains: term, mode: 'insensitive' as const } },
            { email: { contains: term, mode: 'insensitive' as const } },
            { patientProfile: { is: { patientId: { contains: term, mode: 'insensitive' as const } } } },
          ],
        })),
      },
      take: 10,
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        phone: true,
        dateOfBirth: true,
        patientProfile: {
          select: { patientId: true, hmoProvider: true, hmoPlan: true, hmoMemberId: true, bloodType: true },
        },
      },
    });
    res.json({ success: true, data: { patients } });
  } catch (error) {
    next(error);
  }
});

// GET /api/visits/:id
router.get('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const visit = await prisma.visit.findUnique({ where: { id: req.params.id }, include: visitIncludeFor(req.user!.role) });
    if (!visit) throw new ApiError(404, 'Visit not found.');
    const role = req.user!.role;
    if (role === 'DOCTOR' || role === 'NURSE') {
      if (!(await resolvePatientAccess(req.user!.userId, role, visit.patientId))) {
        throw new ApiError(403, 'This patient is not in your care.', { code: 'PATIENT_NOT_IN_CARE' });
      }
    } else {
      ensureVisitAccess(req, visit);
    }
    res.json({ success: true, data: { visit } });
  } catch (error) {
    next(error);
  }
});

// POST /api/visits/:id/triage — nursing station records vitals
const vitalRanges: Record<string, { min: number; max: number; label: string }> = {
  temperature: { min: 30, max: 45, label: 'Temperature (°C)' },
  systolicBP: { min: 50, max: 300, label: 'Systolic BP' },
  diastolicBP: { min: 30, max: 200, label: 'Diastolic BP' },
  heartRate: { min: 20, max: 250, label: 'Heart rate' },
  respiratoryRate: { min: 5, max: 80, label: 'Respiratory rate' },
  oxygenSaturation: { min: 50, max: 100, label: 'Oxygen saturation' },
  weight: { min: 0.5, max: 500, label: 'Weight (kg)' },
  height: { min: 20, max: 300, label: 'Height (cm)' },
};

router.post('/:id/triage', triageStaff, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const visit = await prisma.visit.findUnique({
      where: { id: req.params.id },
      include: { patient: { include: { patientProfile: true } } },
    });
    if (!visit) throw new ApiError(404, 'Visit not found.');
    if (visit.status !== 'WAITING') {
      throw new ApiError(409, 'Vitals can only be recorded while the patient is waiting for triage.');
    }
    if (!visit.patient.patientProfile) throw new ApiError(404, 'Patient profile not found.');
    const patientProfileId = visit.patient.patientProfile.id;

    const vitals: Record<string, number | null> = {};
    let provided = 0;
    for (const [field, range] of Object.entries(vitalRanges)) {
      const raw = req.body[field];
      if (raw === undefined || raw === null || raw === '') {
        vitals[field] = null;
        continue;
      }
      const n = Number(raw);
      if (!Number.isFinite(n) || n < range.min || n > range.max) {
        throw new ApiError(400, `${range.label} must be between ${range.min} and ${range.max}.`);
      }
      vitals[field] = n;
      provided += 1;
    }
    if (provided === 0) throw new ApiError(400, 'Record at least one vital sign.');
    if (
      vitals.systolicBP !== null &&
      vitals.diastolicBP !== null &&
      (vitals.diastolicBP as number) >= (vitals.systolicBP as number)
    ) {
      throw new ApiError(400, 'Diastolic BP must be lower than systolic BP.');
    }
    const notes = req.body.notes ? String(req.body.notes).trim().slice(0, 1000) : null;

    const nurseProfile = req.user!.role === 'NURSE'
      ? await prisma.nurseProfile.findUnique({ where: { userId: req.user!.userId } })
      : null;

    const { vital, updated } = await prisma.$transaction(async (tx) => {
      // Guard against two nurses triaging the same visit concurrently.
      const claimed = await tx.visit.updateMany({
        where: { id: visit.id, status: 'WAITING' },
        data: { status: 'TRIAGED', triagedAt: new Date(), triagedById: req.user!.userId },
      });
      if (claimed.count === 0) throw new ApiError(409, 'This visit has already been triaged.');
      const createdVital = await tx.vitalSign.create({
        data: {
          patientProfileId,
          nurseProfileId: nurseProfile?.id ?? null,
          visitId: visit.id,
          notes,
          ...Object.fromEntries(Object.entries(vitals).filter(([, v]) => v !== null)),
        } as any,
      });
      const visitRow = await tx.visit.findUniqueOrThrow({ where: { id: visit.id }, include: visitIncludeFor(req.user!.role) });
      return { vital: createdVital, updated: visitRow };
    });

    await logActivity(req.user!.userId, 'VISIT_TRIAGED', 'visits', visit.id, { vitalId: vital.id }, req);
    res.status(201).json({ success: true, message: 'Vitals recorded. Patient is ready for doctor assignment.', data: { visit: updated, vital } });
  } catch (error) {
    next(error);
  }
});

// POST /api/visits/:id/assign — front desk assigns the doctor after triage
router.post('/:id/assign', reception, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const doctorId = requireString(req.body.doctorId, 'Doctor ID');
    const visit = await prisma.visit.findUnique({ where: { id: req.params.id } });
    if (!visit) throw new ApiError(404, 'Visit not found.');
    if (visit.status !== 'TRIAGED') {
      throw new ApiError(409, 'A doctor can only be assigned after the patient has been triaged.');
    }

    const doctor = await prisma.user.findFirst({
      where: { id: doctorId, role: 'DOCTOR', status: 'ACTIVE' },
      include: { doctorProfile: true },
    });
    if (!doctor || !doctor.doctorProfile) throw new ApiError(404, 'Doctor not found.');

    const updated = await prisma.$transaction(async (tx) => {
      const claimed = await tx.visit.updateMany({
        where: { id: visit.id, status: 'TRIAGED' },
        data: { status: 'ASSIGNED', doctorId, assignedAt: new Date(), assignedById: req.user!.userId },
      });
      if (claimed.count === 0) throw new ApiError(409, 'This visit has already been assigned.');
      if (visit.appointmentId) {
        await tx.appointment.update({ where: { id: visit.appointmentId }, data: { doctorId } });
      }
      return tx.visit.findUniqueOrThrow({ where: { id: visit.id }, include: visitIncludeFor(req.user!.role) });
    });

    await logActivity(req.user!.userId, 'VISIT_DOCTOR_ASSIGNED', 'visits', visit.id, { doctorId }, req);
    res.json({
      success: true,
      message: `Patient directed to Dr. ${doctor.firstName} ${doctor.lastName}.`,
      data: { visit: updated },
    });
  } catch (error) {
    next(error);
  }
});

// POST /api/visits/:id/start — assigned doctor starts the consultation
router.post('/:id/start', doctorOnly, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const doctorProfile = await requireDoctorProfile(req.user!.userId);
    const visit = await prisma.visit.findUnique({
      where: { id: req.params.id },
      include: { patient: { include: { patientProfile: true } } },
    });
    if (!visit) throw new ApiError(404, 'Visit not found.');
    if (visit.doctorId !== req.user!.userId) throw new ApiError(403, 'This visit is assigned to another doctor.');
    if (!['ASSIGNED', 'IN_CONSULTATION'].includes(visit.status)) {
      throw new ApiError(409, 'The patient is not ready for consultation yet.');
    }
    if (!visit.patient.patientProfile) throw new ApiError(404, 'Patient profile not found.');

    const existing = await prisma.consultation.findUnique({ where: { visitId: visit.id } });
    if (existing) {
      res.json({ success: true, data: { consultation: existing } });
      return;
    }

    const { consultation, updated } = await prisma.$transaction(async (tx) => {
      const claimed = await tx.visit.updateMany({
        where: { id: visit.id, doctorId: req.user!.userId, status: 'ASSIGNED' },
        data: { status: 'IN_CONSULTATION', startedAt: new Date() },
      });
      if (claimed.count === 0) throw new ApiError(409, 'The consultation has already been started.');
      const created = await tx.consultation.create({
        data: {
          patientProfileId: visit.patient.patientProfile!.id,
          doctorProfileId: doctorProfile.id,
          appointmentId: visit.appointmentId,
          visitId: visit.id,
          chiefComplaint: visit.reason,
          status: 'in_progress',
        },
      });
      const visitRow = await tx.visit.findUniqueOrThrow({ where: { id: visit.id }, include: visitIncludeFor(req.user!.role) });
      return { consultation: created, updated: visitRow };
    });

    await logActivity(req.user!.userId, 'CONSULTATION_STARTED', 'visits', visit.id, { consultationId: consultation.id }, req);
    res.status(201).json({ success: true, message: 'Consultation started.', data: { consultation, visit: updated } });
  } catch (error) {
    next(error);
  }
});

// POST /api/visits/:id/complete — doctor signs off the visit
router.post('/:id/complete', doctorOnly, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const doctorProfile = await requireDoctorProfile(req.user!.userId);
    const visit = await prisma.visit.findUnique({ where: { id: req.params.id } });
    if (!visit) throw new ApiError(404, 'Visit not found.');
    if (visit.doctorId !== req.user!.userId) throw new ApiError(403, 'This visit is assigned to another doctor.');
    if (!['IN_CONSULTATION', 'AWAITING_REVIEW'].includes(visit.status)) {
      throw new ApiError(409, 'Only an active consultation that is not in the lab can be completed.');
    }

    const consultation = await prisma.consultation.findUnique({ where: { visitId: visit.id } });
    if (!consultation) throw new ApiError(409, 'Start the consultation before completing the visit.');
    if (consultation.doctorProfileId !== doctorProfile.id) throw new ApiError(403, 'You can only complete your own consultation.');
    if (consultation.status === 'completed') throw new ApiError(409, 'This consultation has already been signed.');

    const pendingLabs = await prisma.labOrder.count({
      where: { visitId: visit.id, status: { in: ['ORDERED', 'SAMPLE_COLLECTED', 'RESULT_READY'] } },
    });
    if (pendingLabs > 0) throw new ApiError(409, 'Review all lab results before completing this visit.');

    // Medication sent to the pharmacy keeps the visit open until it is dispensed (and paid, unless HMO-approved).
    const pendingPharmacy = await prisma.prescriptionDispense.count({
      where: { visitId: visit.id, status: { in: ['PENDING', 'PARTIAL'] } },
    });
    const nextStatus: VisitStatus = pendingPharmacy > 0 ? 'AWAITING_PHARMACY' : 'COMPLETED';

    const data: any = { status: 'completed', completedAt: new Date() };
    for (const field of ['diagnosis', 'notes'] as const) {
      if (req.body[field] !== undefined) data[field] = req.body[field] === null ? null : String(req.body[field]);
    }
    if (req.body.followUpDate !== undefined) {
      data.followUpDate = req.body.followUpDate ? parseOptionalDate(req.body.followUpDate, 'followUpDate') : null;
    }

    const { updated, updatedConsultation } = await prisma.$transaction(async (tx) => {
      const claimed = await tx.visit.updateMany({
        where: { id: visit.id, status: { in: ['IN_CONSULTATION', 'AWAITING_REVIEW'] } },
        data:
          nextStatus === 'AWAITING_PHARMACY'
            ? { status: 'AWAITING_PHARMACY' }
            : { status: 'COMPLETED', completedAt: new Date() },
      });
      if (claimed.count === 0) throw new ApiError(409, 'This visit is no longer active.');
      const savedConsultation = await tx.consultation.update({ where: { id: consultation.id }, data });
      if (visit.appointmentId) {
        await tx.appointment.update({ where: { id: visit.appointmentId }, data: { status: AppointmentStatus.COMPLETED } });
      }
      const visitRow = await tx.visit.findUniqueOrThrow({ where: { id: visit.id }, include: visitIncludeFor(req.user!.role) });
      return { updated: visitRow, updatedConsultation: savedConsultation };
    });

    await logActivity(req.user!.userId, 'VISIT_COMPLETED', 'visits', visit.id, { consultationId: consultation.id, awaitingPharmacy: nextStatus === 'AWAITING_PHARMACY' }, req);
    res.json({
      success: true,
      message:
        nextStatus === 'AWAITING_PHARMACY'
          ? 'Consultation signed. The visit stays open until the pharmacy dispenses the medication.'
          : 'Visit completed.',
      data: { visit: updated, consultation: updatedConsultation },
    });
  } catch (error) {
    next(error);
  }
});

// POST /api/visits/:id/cancel — reception or the assigned doctor cancels a visit
router.post('/:id/cancel', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const role = req.user!.role;
    const allowed: UserRole[] = ['FRONT_DESK', 'ADMIN', 'NURSE', 'DOCTOR'];
    if (!allowed.includes(role)) throw new ApiError(403, 'You do not have permission to cancel visits.');

    const visit = await prisma.visit.findUnique({ where: { id: req.params.id } });
    if (!visit) throw new ApiError(404, 'Visit not found.');
    if (role === 'DOCTOR' && visit.doctorId !== req.user!.userId) {
      throw new ApiError(403, 'This visit is assigned to another doctor.');
    }
    if (['COMPLETED', 'CANCELLED'].includes(visit.status)) {
      throw new ApiError(409, 'This visit can no longer be cancelled.');
    }
    const reason = req.body.reason ? String(req.body.reason).trim().slice(0, 500) : null;

    const updated = await prisma.$transaction(async (tx) => {
      const claimed = await tx.visit.updateMany({
        where: { id: visit.id, status: { in: ACTIVE_STATUSES } },
        data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: reason },
      });
      if (claimed.count === 0) throw new ApiError(409, 'This visit can no longer be cancelled.');
      await tx.labOrder.updateMany({
        where: { visitId: visit.id, status: { in: ['ORDERED', 'SAMPLE_COLLECTED', 'RESULT_READY'] } },
        data: { status: 'CANCELLED' },
      });
      await tx.prescriptionDispense.updateMany({
        where: { visitId: visit.id, status: { in: ['PENDING', 'PARTIAL'] } },
        data: { status: 'CANCELLED' },
      });
      if (visit.appointmentId) {
        await tx.appointment.updateMany({
          where: { id: visit.appointmentId, status: 'CHECKED_IN' },
          data: { status: 'CONFIRMED' },
        });
      }
      return tx.visit.findUniqueOrThrow({ where: { id: visit.id }, include: visitIncludeFor(req.user!.role) });
    });

    await logActivity(req.user!.userId, 'VISIT_CANCELLED', 'visits', visit.id, { reason }, req);
    res.json({ success: true, message: 'Visit cancelled.', data: { visit: updated } });
  } catch (error) {
    next(error);
  }
});

export default router;
