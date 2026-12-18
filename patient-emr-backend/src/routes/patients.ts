import { Router, Request, Response, NextFunction } from 'express';
import prisma from '../lib/prisma';
import { authenticate, medicalStaff, adminOnly } from '../middleware/auth';
import { ApiError } from '../middleware/errorHandler';

const router = Router();
router.use(authenticate);

// Doctors and nurses can list patients
router.get('/', medicalStaff, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const search = req.query.search as string | undefined;
    const limit = parseInt(req.query.limit as string || '100', 10);

    const where: any = { role: 'PATIENT', status: 'ACTIVE' };
    if (search) {
      where.OR = [
        { firstName: { contains: search, mode: 'insensitive' } },
        { lastName: { contains: search, mode: 'insensitive' } },
        { email: { contains: search, mode: 'insensitive' } },
      ];
    }

    const patients = await prisma.user.findMany({
      where,
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        phone: true,
        dateOfBirth: true,
        createdAt: true,
        patientProfile: {
          select: {
            patientId: true,
            bloodType: true,
            allergies: true,
            emergencyContact: true,
            emergencyPhone: true,
          },
        },
        _count: {
          select: { patientAppointments: true, receivedMessages: true },
        },
      },
      orderBy: { firstName: 'asc' },
      take: Math.min(Math.max(limit, 1), 200),
    });

    res.json({ success: true, data: { patients } });
  } catch (error) {
    next(error);
  }
});

// GET /api/patients/:id/overview — full clinical snapshot for one patient
router.get('/:id/overview', medicalStaff, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const patient = await prisma.user.findFirst({
      where: { id: req.params.id, role: 'PATIENT' },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        phone: true,
        dateOfBirth: true,
        createdAt: true,
        patientProfile: {
          select: {
            id: true,
            patientId: true,
            bloodType: true,
            allergies: true,
            emergencyContact: true,
            emergencyPhone: true,
            address: true,
            insuranceNumber: true,
          },
        },
      },
    });
    if (!patient?.patientProfile) throw new ApiError(404, 'Patient not found.');
    const profileId = patient.patientProfile.id;

    const [vitals, records, consultations, prescriptions, labs, appointments] = await Promise.all([
      prisma.vitalSign.findMany({ where: { patientProfileId: profileId }, orderBy: { recordedAt: 'desc' }, take: 20 }),
      prisma.patientRecord.findMany({
        where: { patientProfileId: profileId },
        orderBy: { recordedAt: 'desc' },
        take: 10,
        include: { nurseProfile: { select: { user: { select: { firstName: true, lastName: true } } } } },
      }),
      prisma.consultation.findMany({
        where: { patientProfileId: profileId },
        orderBy: { startedAt: 'desc' },
        take: 10,
        include: {
          doctorProfile: { select: { specialization: true, user: { select: { firstName: true, lastName: true } } } },
          reports: { orderBy: { createdAt: 'desc' } },
        },
      }),
      prisma.prescription.findMany({
        where: { patientProfileId: profileId },
        orderBy: { startDate: 'desc' },
        take: 20,
        include: { doctorProfile: { select: { user: { select: { firstName: true, lastName: true } } } } },
      }),
      prisma.labResult.findMany({
        where: { patientProfileId: profileId },
        orderBy: { testDate: 'desc' },
        take: 20,
        include: { doctorProfile: { select: { user: { select: { firstName: true, lastName: true } } } } },
      }),
      prisma.appointment.findMany({
        where: { patientId: patient.id },
        orderBy: { scheduledAt: 'desc' },
        take: 10,
        include: {
          doctor: {
            select: { id: true, firstName: true, lastName: true, doctorProfile: { select: { specialization: true } } },
          },
        },
      }),
    ]);

    const latestAppointment = appointments.find((a) => a.doctor) || appointments[0];
    const assignedDoctor = latestAppointment?.doctor || null;

    res.json({
      success: true,
      data: {
        patient: {
          id: patient.id,
          firstName: patient.firstName,
          lastName: patient.lastName,
          email: patient.email,
          phone: patient.phone,
          dateOfBirth: patient.dateOfBirth,
          createdAt: patient.createdAt,
          patientProfile: patient.patientProfile,
        },
        assignedDoctor,
        latestVitals: vitals[0] || null,
        vitals,
        records,
        consultations,
        prescriptions,
        labs,
        appointments,
      },
    });
  } catch (error) {
    next(error);
  }
});

export default router;
