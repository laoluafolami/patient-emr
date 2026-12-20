import { Router, Request, Response, NextFunction } from 'express';
import prisma from '../lib/prisma';
import { authenticate, doctorOnly, medicalStaff } from '../middleware/auth';
import { logActivity } from '../middleware/activityLogger';
import { ApiError } from '../middleware/errorHandler';
import { resolvePatientUser, requireDoctorProfile, parseOptionalDate, requireString } from '../utils/clinical';
import { assertPatientAccess, carePatientProfileIds } from '../utils/access';

const router = Router();
router.use(authenticate);

const prescriptionInclude = {
  patientProfile: {
    select: {
      patientId: true,
      user: { select: { id: true, firstName: true, lastName: true } },
    },
  },
  doctorProfile: {
    select: {
      specialization: true,
      user: { select: { id: true, firstName: true, lastName: true } },
    },
  },
} as const;

// GET /api/prescriptions — role scoped list
router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const where: any = {};

    if (req.user!.role === 'PATIENT') {
      const profile = await prisma.patientProfile.findUnique({ where: { userId: req.user!.userId } });
      if (!profile) throw new ApiError(404, 'Patient profile not found.');
      where.patientProfileId = profile.id;
    } else if (req.query.patientId) {
      const patient = await resolvePatientUser(String(req.query.patientId));
      await assertPatientAccess(req.user!.userId, req.user!.role, patient.id);
      where.patientProfileId = patient.patientProfile.id;
    } else {
      const careProfileIds = await carePatientProfileIds(req.user!.userId, req.user!.role);
      if (careProfileIds !== null) where.patientProfileId = { in: careProfileIds };
    }

    if (req.query.active === 'true') where.isActive = true;
    if (req.query.active === 'false') where.isActive = false;

    const prescriptions = await prisma.prescription.findMany({
      where,
      orderBy: { startDate: 'desc' },
      take: 200,
      include: prescriptionInclude,
    });

    res.json({ success: true, data: { prescriptions } });
  } catch (error) {
    next(error);
  }
});

// POST /api/prescriptions — doctors prescribe medication
router.post('/', doctorOnly, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { patientId, medicationName, dosage, frequency, instructions, isActive } = req.body;
    const patient = await resolvePatientUser(String(patientId || ''));
    await assertPatientAccess(req.user!.userId, req.user!.role, patient.id);
    const doctorProfile = await requireDoctorProfile(req.user!.userId);

    const prescription = await prisma.prescription.create({
      data: {
        patientProfileId: patient.patientProfile.id,
        doctorProfileId: doctorProfile.id,
        medicationName: requireString(medicationName, 'Medication name'),
        dosage: requireString(dosage, 'Dosage'),
        frequency: requireString(frequency, 'Frequency'),
        startDate: parseOptionalDate(req.body.startDate, 'startDate') || new Date(),
        endDate: parseOptionalDate(req.body.endDate, 'endDate') || null,
        instructions: instructions ? String(instructions) : null,
        isActive: isActive === undefined ? true : Boolean(isActive),
      },
      include: prescriptionInclude,
    });

    await logActivity(req.user!.userId, 'PRESCRIPTION_CREATED', 'prescriptions', prescription.id, { patientId: patient.id, medicationName: prescription.medicationName }, req);
    res.status(201).json({ success: true, message: 'Prescription created successfully.', data: { prescription } });
  } catch (error) {
    next(error);
  }
});

// PATCH /api/prescriptions/:id — update or discontinue (doctor owner or staff)
router.patch('/:id', medicalStaff, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const existing = await prisma.prescription.findUnique({ where: { id: req.params.id } });
    if (!existing) throw new ApiError(404, 'Prescription not found.');

    if (req.user!.role === 'DOCTOR') {
      const doctorProfile = await requireDoctorProfile(req.user!.userId);
      if (existing.doctorProfileId !== doctorProfile.id) {
        throw new ApiError(403, 'You can only modify prescriptions you issued.');
      }
    } else if (req.user!.role === 'NURSE') {
      const careProfileIds = await carePatientProfileIds(req.user!.userId, req.user!.role);
      if (!careProfileIds || !careProfileIds.includes(existing.patientProfileId)) {
        throw new ApiError(403, 'This patient is not in your care.', { code: 'PATIENT_NOT_IN_CARE' });
      }
    }

    const data: any = {};
    if (req.body.dosage !== undefined) data.dosage = requireString(req.body.dosage, 'Dosage');
    if (req.body.frequency !== undefined) data.frequency = requireString(req.body.frequency, 'Frequency');
    if (req.body.instructions !== undefined) data.instructions = req.body.instructions === null ? null : String(req.body.instructions);
    if (req.body.endDate !== undefined) data.endDate = parseOptionalDate(req.body.endDate, 'endDate') ?? null;
    if (req.body.isActive !== undefined) data.isActive = Boolean(req.body.isActive);
    if (Object.keys(data).length === 0) throw new ApiError(400, 'No changes were provided.');

    const prescription = await prisma.prescription.update({ where: { id: existing.id }, data, include: prescriptionInclude });
    await logActivity(req.user!.userId, 'PRESCRIPTION_UPDATED', 'prescriptions', prescription.id, { isActive: prescription.isActive }, req);
    res.json({ success: true, message: 'Prescription updated.', data: { prescription } });
  } catch (error) {
    next(error);
  }
});

export default router;
