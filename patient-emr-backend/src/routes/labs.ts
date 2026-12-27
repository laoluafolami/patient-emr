import { Router, Request, Response, NextFunction } from 'express';
import prisma from '../lib/prisma';
import { authenticate, medicalStaff } from '../middleware/auth';
import { logActivity } from '../middleware/activityLogger';
import { ApiError } from '../middleware/errorHandler';
import { resolvePatientUser, requireDoctorProfile, parseOptionalDate, requireString } from '../utils/clinical';
import { assertPatientAccess, carePatientProfileIds } from '../utils/access';
import { requireFeature } from '../utils/subscription';
import { businessOutcome } from '../observability/middleware';

const router = Router();
router.use(authenticate);
router.use(requireFeature('lab'));

const labInclude = {
  patientProfile: {
    select: {
      patientId: true,
      user: { select: { id: true, firstName: true, lastName: true } },
    },
  },
  doctorProfile: {
    select: {
      user: { select: { id: true, firstName: true, lastName: true } },
    },
  },
} as const;

// GET /api/labs — role scoped list
router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const where: any = {};

    if (req.user!.role === 'PATIENT') {
      const profile = await prisma.patientProfile.findUnique({ where: { userId: req.user!.userId } });
      if (!profile) throw new ApiError(404, 'Patient profile not found.');
      where.patientProfileId = profile.id;
      where.status = { in: ['COMPLETED', 'REVIEWED'] };
    } else if (req.query.patientId) {
      const patient = await resolvePatientUser(String(req.query.patientId));
      await assertPatientAccess(req.user!.userId, req.user!.role, patient.id);
      where.patientProfileId = patient.patientProfile.id;
    } else {
      const careProfileIds = await carePatientProfileIds(req.user!.userId, req.user!.role);
      if (careProfileIds !== null) where.patientProfileId = { in: careProfileIds };
    }

    if (req.query.status) where.status = String(req.query.status).toUpperCase();

    const labs = await prisma.labResult.findMany({
      where,
      orderBy: { testDate: 'desc' },
      take: 100,
      include: labInclude,
    });

    res.json({ success: true, data: { labs } });
  } catch (error) {
    next(error);
  }
});

// POST /api/labs — staff upload a lab result
router.post('/', medicalStaff, businessOutcome('lab_upload'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { patientId, testName, results, notes, fileUrl } = req.body;
    const patient = await resolvePatientUser(String(patientId || ''));
    await assertPatientAccess(req.user!.userId, req.user!.role, patient.id);
    const name = requireString(testName, 'Test name');
    const testDate = parseOptionalDate(req.body.testDate, 'testDate') || new Date();

    const requestedStatus = String(req.body.status || '').toUpperCase();
    const status = ['PENDING', 'COMPLETED', 'REVIEWED'].includes(requestedStatus)
      ? (requestedStatus as 'PENDING' | 'COMPLETED' | 'REVIEWED')
      : (results ? 'COMPLETED' : 'PENDING');

    const doctorProfile = req.user!.role === 'DOCTOR' ? await requireDoctorProfile(req.user!.userId) : null;
    const resultText = results === undefined || results === null
      ? null
      : typeof results === 'string' ? results : JSON.stringify(results);

    const lab = await prisma.labResult.create({
      data: {
        patientProfileId: patient.patientProfile.id,
        doctorProfileId: doctorProfile?.id || null,
        testName: name,
        testDate,
        status,
        results: resultText,
        notes: notes ? String(notes) : null,
        fileUrl: fileUrl ? String(fileUrl) : null,
      },
      include: labInclude,
    });

    await logActivity(req.user!.userId, 'LAB_RESULT_UPLOADED', 'lab_results', lab.id, { patientId: patient.id, testName: name }, req);
    res.status(201).json({ success: true, message: 'Lab result saved successfully.', data: { lab } });
  } catch (error) {
    next(error);
  }
});

// PATCH /api/labs/:id — staff update / review a result
router.patch('/:id', medicalStaff, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const existing = await prisma.labResult.findUnique({ where: { id: req.params.id } });
    if (!existing) throw new ApiError(404, 'Lab result not found.');

    const careProfileIds = await carePatientProfileIds(req.user!.userId, req.user!.role);
    if (careProfileIds !== null && !careProfileIds.includes(existing.patientProfileId)) {
      throw new ApiError(403, 'This patient is not in your care.', { code: 'PATIENT_NOT_IN_CARE' });
    }

    const { testName, results, notes, status } = req.body;
    const data: any = {};

    if (testName !== undefined) data.testName = requireString(testName, 'Test name');
    if (results !== undefined) data.results = results === null ? null : typeof results === 'string' ? results : JSON.stringify(results);
    if (notes !== undefined) data.notes = notes === null ? null : String(notes);
    if (req.body.testDate !== undefined) data.testDate = parseOptionalDate(req.body.testDate, 'testDate');
    if (status !== undefined) {
      const upper = String(status).toUpperCase();
      if (!['PENDING', 'COMPLETED', 'REVIEWED'].includes(upper)) {
        throw new ApiError(400, 'Invalid lab status.');
      }
      data.status = upper;
    }
    if (Object.keys(data).length === 0) throw new ApiError(400, 'No changes were provided.');

    const lab = await prisma.labResult.update({ where: { id: existing.id }, data, include: labInclude });

    await logActivity(
      req.user!.userId,
      data.status === 'REVIEWED' ? 'LAB_RESULT_REVIEWED' : 'LAB_RESULT_UPDATED',
      'lab_results',
      lab.id,
      { status: lab.status },
      req
    );
    res.json({ success: true, message: 'Lab result updated.', data: { lab } });
  } catch (error) {
    next(error);
  }
});

export default router;
