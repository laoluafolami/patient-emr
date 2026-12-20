import { Router, Request, Response, NextFunction } from 'express';
import prisma from '../lib/prisma';
import { authenticate, doctorOnly } from '../middleware/auth';
import { logActivity } from '../middleware/activityLogger';
import { ApiError } from '../middleware/errorHandler';
import { resolvePatientUser, requireDoctorProfile, parseOptionalDate } from '../utils/clinical';
import { assertPatientAccess, carePatientProfileIds, resolvePatientAccess } from '../utils/access';

const router = Router();
router.use(authenticate);

const consultationInclude = {
  patientProfile: {
    select: {
      patientId: true,
      bloodType: true,
      allergies: true,
      user: { select: { id: true, firstName: true, lastName: true, dateOfBirth: true } },
    },
  },
  doctorProfile: {
    select: {
      specialization: true,
      user: { select: { id: true, firstName: true, lastName: true } },
    },
  },
  reports: { orderBy: { createdAt: 'desc' } },
  appointment: { select: { id: true, scheduledAt: true, status: true } },
  visit: { select: { id: true, status: true } },
  labOrders: {
    orderBy: { orderedAt: 'desc' },
    include: {
      orderedBy: { select: { id: true, firstName: true, lastName: true } },
      results: { orderBy: { createdAt: 'asc' } },
    },
  },
} as const;

/** Consultation belonging to a visit should only be editable while in progress (unsigned). */
const assertEditable = (consultation: { status: string }) => {
  if (consultation.status === 'completed') {
    throw new ApiError(409, 'This consultation has been signed and can no longer be edited.');
  }
};

// GET /api/consultations — role scoped list
router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const where: any = {};
    const role = req.user!.role;

    if (role === 'PATIENT') {
      const profile = await prisma.patientProfile.findUnique({ where: { userId: req.user!.userId } });
      if (!profile) throw new ApiError(404, 'Patient profile not found.');
      where.patientProfileId = profile.id;
      // Patients only see consultations their doctor has signed off.
      where.status = 'completed';
    } else if (role === 'DOCTOR') {
      await requireDoctorProfile(req.user!.userId);
      // Every consultation for a patient in this doctor's care, whoever wrote it.
      const careProfileIds = await carePatientProfileIds(req.user!.userId, role);
      where.patientProfileId = { in: careProfileIds || [] };
    } else if (role === 'NURSE') {
      const careProfileIds = await carePatientProfileIds(req.user!.userId, role);
      where.patientProfileId = { in: careProfileIds || [] };
    } else if (role !== 'ADMIN') {
      throw new ApiError(403, 'You do not have permission to view consultations.');
    }
    if (req.query.patientId && role !== 'PATIENT') {
      const patient = await resolvePatientUser(String(req.query.patientId));
      if (role !== 'ADMIN') await assertPatientAccess(req.user!.userId, role, patient.id);
      where.patientProfileId = patient.patientProfile.id;
    }
    if (req.query.status) where.status = String(req.query.status);

    const consultations = await prisma.consultation.findMany({
      where,
      orderBy: { startedAt: 'desc' },
      take: 100,
      include: consultationInclude,
    });

    res.json({ success: true, data: { consultations } });
  } catch (error) {
    next(error);
  }
});

// GET /api/consultations/:id
router.get('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const consultation = await prisma.consultation.findUnique({
      where: { id: req.params.id },
      include: consultationInclude,
    });
    if (!consultation) throw new ApiError(404, 'Consultation not found.');

    const role = req.user!.role;
    if (role === 'PATIENT') {
      if (consultation.patientProfile.user.id !== req.user!.userId) {
        throw new ApiError(403, 'You do not have access to this consultation.');
      }
    } else if (!(await resolvePatientAccess(req.user!.userId, role, consultation.patientProfile.user.id))) {
      throw new ApiError(403, 'You do not have access to this consultation.');
    }

    res.json({ success: true, data: { consultation } });
  } catch (error) {
    next(error);
  }
});

// POST /api/consultations — doctor starts a consultation
router.post('/', doctorOnly, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const patient = await resolvePatientUser(String(req.body.patientId || ''));
    const doctorProfile = await requireDoctorProfile(req.user!.userId);
    let appointmentId: string | null = null;

    if (req.body.appointmentId) {
      const appointment = await prisma.appointment.findUnique({ where: { id: String(req.body.appointmentId) } });
      if (!appointment) throw new ApiError(404, 'Appointment not found.');
      if (appointment.doctorId !== req.user!.userId) throw new ApiError(403, 'This appointment belongs to another doctor.');
      if (appointment.patientId !== patient.id) throw new ApiError(400, 'Appointment does not belong to this patient.');
      const linked = await prisma.consultation.findUnique({ where: { appointmentId: appointment.id } });
      if (linked) {
        const existing = await prisma.consultation.findUnique({ where: { id: linked.id }, include: consultationInclude });
        res.json({ success: true, data: { consultation: existing } });
        return;
      }
      appointmentId = appointment.id;
    }

    let visitId: string | null = null;
    if (appointmentId) {
      const visit = await prisma.visit.findUnique({ where: { appointmentId } });
      if (visit) visitId = visit.id;
    } else if (req.body.visitId) {
      const visit = await prisma.visit.findUnique({ where: { id: String(req.body.visitId) } });
      if (!visit) throw new ApiError(404, 'Visit not found.');
      if (visit.patientId !== patient.id) throw new ApiError(400, 'Visit does not belong to this patient.');
      if (visit.doctorId && visit.doctorId !== req.user!.userId) {
        throw new ApiError(403, 'This visit is assigned to another doctor.');
      }
      if (!['TRIAGED', 'ASSIGNED', 'IN_CONSULTATION'].includes(visit.status)) {
        throw new ApiError(409, `This visit is ${visit.status.toLowerCase().replace(/_/g, ' ')} and cannot be seen yet.`);
      }
      visitId = visit.id;
    } else {
      // A consultation always belongs to the patient's current clinic visit; bind it automatically
      // so signing it completes the visit and it shows up in the patient's record.
      const activeVisit = await prisma.visit.findFirst({
        where: {
          patientId: patient.id,
          doctorId: req.user!.userId,
          status: { in: ['ASSIGNED', 'IN_CONSULTATION', 'IN_LAB', 'AWAITING_REVIEW'] },
        },
        orderBy: { checkedInAt: 'desc' },
      });
      if (!activeVisit) {
        throw new ApiError(409, 'This patient has no active visit with you. Ask the front desk to check them in and assign them to you first.');
      }
      visitId = activeVisit.id;
    }

    if (visitId) {
      const existing = await prisma.consultation.findUnique({ where: { visitId }, include: consultationInclude });
      if (existing) {
        res.json({ success: true, data: { consultation: existing } });
        return;
      }
    }

    const consultation = await prisma.$transaction(async (tx) => {
      const created = await tx.consultation.create({
        data: {
          patientProfileId: patient.patientProfile.id,
          doctorProfileId: doctorProfile.id,
          appointmentId,
          visitId,
          chiefComplaint: req.body.chiefComplaint ? String(req.body.chiefComplaint) : null,
          notes: req.body.notes ? String(req.body.notes) : null,
          status: 'in_progress',
        },
        include: consultationInclude,
      });
      if (visitId) {
        await tx.visit.updateMany({
          where: { id: visitId, status: { in: ['TRIAGED', 'ASSIGNED'] } },
          data: { status: 'IN_CONSULTATION', doctorId: req.user!.userId, startedAt: new Date() },
        });
      }
      return created;
    });

    await logActivity(req.user!.userId, 'CONSULTATION_STARTED', 'consultations', consultation.id, { patientId: patient.id }, req);
    res.status(201).json({ success: true, message: 'Consultation started.', data: { consultation } });
  } catch (error) {
    next(error);
  }
});

// PATCH /api/consultations/:id — doctor saves / completes consultation
router.patch('/:id', doctorOnly, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const existing = await prisma.consultation.findUnique({ where: { id: req.params.id } });
    if (!existing) throw new ApiError(404, 'Consultation not found.');
    const doctorProfile = await requireDoctorProfile(req.user!.userId);
    if (existing.doctorProfileId !== doctorProfile.id) {
      throw new ApiError(403, 'You can only modify your own consultations.');
    }
    assertEditable(existing);

    const data: any = {};
    for (const field of ['chiefComplaint', 'diagnosis', 'notes'] as const) {
      if (req.body[field] !== undefined) data[field] = req.body[field] === null ? null : String(req.body[field]);
    }
    if (req.body.followUpDate !== undefined) {
      data.followUpDate = req.body.followUpDate ? parseOptionalDate(req.body.followUpDate, 'followUpDate') : null;
    }
    if (req.body.status !== undefined) {
      if (!['in_progress', 'completed'].includes(req.body.status)) throw new ApiError(400, 'Invalid consultation status.');
      data.status = req.body.status;
      data.completedAt = req.body.status === 'completed' ? new Date() : null;
    }
    if (Object.keys(data).length === 0) throw new ApiError(400, 'No changes were provided.');

    // Signing a consultation that belongs to a visit must follow the same rules as POST /visits/:id/complete.
    if (data.status === 'completed' && existing.visitId) {
      const pendingLabs = await prisma.labOrder.count({
        where: { visitId: existing.visitId, status: { in: ['ORDERED', 'SAMPLE_COLLECTED', 'RESULT_READY'] } },
      });
      if (pendingLabs > 0) throw new ApiError(409, 'Review all lab results before completing this visit.');
    }

    const consultation = await prisma.$transaction(async (tx) => {
      const updated = await tx.consultation.update({ where: { id: existing.id }, data, include: consultationInclude });
      if (data.status === 'completed') {
        if (updated.appointmentId) {
          await tx.appointment.update({ where: { id: updated.appointmentId }, data: { status: 'COMPLETED' } });
        }
        if (updated.visitId) {
          const claimed = await tx.visit.updateMany({
            where: { id: updated.visitId, status: { in: ['IN_CONSULTATION', 'AWAITING_REVIEW'] } },
            data: { status: 'COMPLETED', completedAt: new Date() },
          });
          if (claimed.count === 0) throw new ApiError(409, 'This visit is no longer active and cannot be completed.');
        }
      }
      return updated;
    });

    await logActivity(
      req.user!.userId,
      data.status === 'completed' ? 'CONSULTATION_COMPLETED' : 'CONSULTATION_UPDATED',
      'consultations',
      consultation.id,
      { status: consultation.status },
      req
    );
    res.json({ success: true, message: 'Consultation saved.', data: { consultation } });
  } catch (error) {
    next(error);
  }
});

export default router;
