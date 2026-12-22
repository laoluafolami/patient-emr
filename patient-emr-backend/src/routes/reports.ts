import { Router, Request, Response, NextFunction } from 'express';
import prisma from '../lib/prisma';
import { authenticate, doctorOnly } from '../middleware/auth';
import { logActivity } from '../middleware/activityLogger';
import { ApiError } from '../middleware/errorHandler';
import { resolvePatientUser, requireDoctorProfile, requireString } from '../utils/clinical';
import { assertPatientAccess, carePatientProfileIds } from '../utils/access';

const router = Router();
router.use(authenticate);

const reportInclude = {
  doctorProfile: {
    select: {
      specialization: true,
      user: { select: { id: true, firstName: true, lastName: true } },
    },
  },
  consultation: {
    select: {
      id: true,
      status: true,
      startedAt: true,
      completedAt: true,
      chiefComplaint: true,
      diagnosis: true,
      patientProfile: {
        select: {
          patientId: true,
          user: { select: { id: true, firstName: true, lastName: true } },
        },
      },
    },
  },
} as const;

// GET /api/reports — role scoped list
router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const where: any = {};
    const role = req.user!.role;

    if (role === 'PATIENT') {
      where.consultation = { patientProfile: { userId: req.user!.userId } };
    } else if (role === 'DOCTOR' || role === 'NURSE') {
      const careProfileIds = await carePatientProfileIds(req.user!.userId, role);
      where.consultation = { patientProfileId: { in: careProfileIds || [] } };
    } else if (role !== 'ADMIN') {
      throw new ApiError(403, 'You do not have permission to view reports.');
    }
    if (req.query.patientId && role !== 'PATIENT') {
      const patient = await resolvePatientUser(String(req.query.patientId));
      if (role !== 'ADMIN') await assertPatientAccess(req.user!.userId, role, patient.id);
      where.consultation = { patientProfileId: patient.patientProfile.id };
    }

    const reports = await prisma.report.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: reportInclude,
    });

    res.json({ success: true, data: { reports } });
  } catch (error) {
    next(error);
  }
});

// POST /api/reports — doctor creates a report for a patient
router.post('/', doctorOnly, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const title = requireString(req.body.title, 'Report title');
    const content = requireString(req.body.content, 'Report content');
    const doctorProfile = await requireDoctorProfile(req.user!.userId);

    let consultationId: string | undefined;

    if (req.body.consultationId) {
      const consultation = await prisma.consultation.findUnique({ where: { id: String(req.body.consultationId) } });
      if (!consultation) throw new ApiError(404, 'Consultation not found.');
      if (consultation.doctorProfileId !== doctorProfile.id) {
        throw new ApiError(403, 'You can only attach reports to your own consultations.');
      }
      consultationId = consultation.id;
    } else {
      const patient = await resolvePatientUser(String(req.body.patientId || ''));
      await assertPatientAccess(req.user!.userId, req.user!.role, patient.id);
      const existing = await prisma.consultation.findFirst({
        where: {
          doctorProfileId: doctorProfile.id,
          patientProfileId: patient.patientProfile.id,
          status: 'completed',
        },
        orderBy: { startedAt: 'desc' },
      });
      if (existing) {
        consultationId = existing.id;
      } else {
        const created = await prisma.consultation.create({
          data: {
            patientProfileId: patient.patientProfile.id,
            doctorProfileId: doctorProfile.id,
            chiefComplaint: title,
            status: 'completed',
            completedAt: new Date(),
          },
        });
        consultationId = created.id;
      }
    }

    const report = await prisma.report.create({
      data: {
        consultationId,
        doctorProfileId: doctorProfile.id,
        title,
        content,
      },
      include: reportInclude,
    });

    await logActivity(req.user!.userId, 'REPORT_CREATED', 'reports', report.id, { title }, req);
    res.status(201).json({ success: true, message: 'Report created successfully.', data: { report } });
  } catch (error) {
    next(error);
  }
});

const assertOwnReport = async (id: string, userId: string) => {
  const report = await prisma.report.findUnique({ where: { id } });
  if (!report) throw new ApiError(404, 'Report not found.');
  const doctorProfile = await requireDoctorProfile(userId);
  if (report.doctorProfileId !== doctorProfile.id) throw new ApiError(403, 'You can only modify your own reports.');
  return report;
};

// PATCH /api/reports/:id
router.patch('/:id', doctorOnly, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const existing = await assertOwnReport(req.params.id, req.user!.userId);
    const data: any = {};
    if (req.body.title !== undefined) data.title = requireString(req.body.title, 'Report title');
    if (req.body.content !== undefined) data.content = requireString(req.body.content, 'Report content');
    if (Object.keys(data).length === 0) throw new ApiError(400, 'No changes were provided.');

    const report = await prisma.report.update({ where: { id: existing.id }, data, include: reportInclude });
    await logActivity(req.user!.userId, 'REPORT_UPDATED', 'reports', report.id, { title: report.title }, req);
    res.json({ success: true, message: 'Report updated.', data: { report } });
  } catch (error) {
    next(error);
  }
});

// DELETE /api/reports/:id
router.delete('/:id', doctorOnly, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const existing = await assertOwnReport(req.params.id, req.user!.userId);
    await prisma.report.delete({ where: { id: existing.id } });
    await logActivity(req.user!.userId, 'REPORT_DELETED', 'reports', existing.id, { title: existing.title }, req);
    res.json({ success: true, message: 'Report deleted.' });
  } catch (error) {
    next(error);
  }
});

export default router;
