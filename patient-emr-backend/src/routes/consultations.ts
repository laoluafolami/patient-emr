import { Router, Request, Response, NextFunction } from 'express';
import prisma from '../lib/prisma';
import { authenticate, doctorOnly } from '../middleware/auth';
import { logActivity } from '../middleware/activityLogger';
import { ApiError } from '../middleware/errorHandler';
import { resolvePatientUser, requireDoctorProfile, parseOptionalDate } from '../utils/clinical';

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
} as const;

// GET /api/consultations — role scoped list
router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const where: any = {};

    if (req.user!.role === 'PATIENT') {
      const profile = await prisma.patientProfile.findUnique({ where: { userId: req.user!.userId } });
      if (!profile) throw new ApiError(404, 'Patient profile not found.');
      where.patientProfileId = profile.id;
    } else if (req.user!.role === 'DOCTOR') {
      const doctorProfile = await requireDoctorProfile(req.user!.userId);
      where.doctorProfileId = doctorProfile.id;
    }
    if (req.query.patientId) {
      const patient = await resolvePatientUser(String(req.query.patientId));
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

    if (req.user!.role === 'PATIENT') {
      if (consultation.patientProfile.user.id !== req.user!.userId) {
        throw new ApiError(403, 'You do not have access to this consultation.');
      }
    } else if (req.user!.role === 'DOCTOR') {
      const doctorProfile = await requireDoctorProfile(req.user!.userId);
      if (consultation.doctorProfile.user.id !== req.user!.userId && consultation.doctorProfileId !== doctorProfile.id) {
        throw new ApiError(403, 'You do not have access to this consultation.');
      }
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

    const consultation = await prisma.consultation.create({
      data: {
        patientProfileId: patient.patientProfile.id,
        doctorProfileId: doctorProfile.id,
        appointmentId,
        chiefComplaint: req.body.chiefComplaint ? String(req.body.chiefComplaint) : null,
        notes: req.body.notes ? String(req.body.notes) : null,
        status: 'in_progress',
      },
      include: consultationInclude,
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

    const consultation = await prisma.$transaction(async (tx) => {
      const updated = await tx.consultation.update({ where: { id: existing.id }, data, include: consultationInclude });
      if (data.status === 'completed' && updated.appointmentId) {
        await tx.appointment.update({ where: { id: updated.appointmentId }, data: { status: 'COMPLETED' } });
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
