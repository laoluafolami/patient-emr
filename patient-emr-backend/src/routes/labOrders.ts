import { Router, Request, Response, NextFunction } from 'express';
import multer from 'multer';
import fs from 'fs';
import {
  LabOrderStatus,
  UserRole,
} from '@prisma/client';
import prisma from '../lib/prisma';
import { authenticate, doctorOnly, labStaff } from '../middleware/auth';
import { logActivity } from '../middleware/activityLogger';
import { ApiError } from '../middleware/errorHandler';
import { requireDoctorProfile, requireString } from '../utils/clinical';
import { removeUploadedFile, resolveLabFilePath, uploadLabFile } from '../lib/labUploads';
import { carePatientProfileIds, resolvePatientAccess } from '../utils/access';
import { notifyLabOrderCreated, notifyLabResultReady, notifyLabResultReviewed } from '../utils/notifications';
import { requireFeature } from '../utils/subscription';

const router = Router();
router.use(authenticate);
router.use(requireFeature('lab'));

const orderInclude = {
  patientProfile: {
    select: {
      patientId: true,
      hmoProvider: true,
      user: { select: { id: true, firstName: true, lastName: true, dateOfBirth: true } },
    },
  },
  visit: {
    select: {
      id: true,
      status: true,
      reason: true,
      doctorId: true,
      doctor: { select: { id: true, firstName: true, lastName: true } },
    },
  },
  orderedBy: { select: { id: true, firstName: true, lastName: true } },
  sampleCollectedBy: { select: { id: true, firstName: true, lastName: true } },
  resultedBy: { select: { id: true, firstName: true, lastName: true } },
  reviewedBy: { select: { id: true, firstName: true, lastName: true } },
  results: { orderBy: { createdAt: 'asc' as const } },
} as const;

const ACTIVE_ORDER_STATUSES: LabOrderStatus[] = ['ORDERED', 'SAMPLE_COLLECTED', 'RESULT_READY'];
const PENDING_REVIEW_STATUSES: LabOrderStatus[] = ['ORDERED', 'SAMPLE_COLLECTED', 'RESULT_READY'];

const uploadSingle = (req: Request, res: Response, next: NextFunction) => {
  uploadLabFile.single('file')(req, res, (err: any) => {
    if (err) {
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          next(new ApiError(413, 'Lab report file must be 10 MB or smaller.'));
          return;
        }
        next(new ApiError(400, `Upload error: ${err.message}`));
        return;
      }
      next(new ApiError(400, err.message || 'Invalid file upload.'));
      return;
    }
    next();
  });
};

const sanitizeTests = (input: unknown): string[] => {
  let raw: unknown[] = [];
  if (Array.isArray(input)) raw = input;
  else if (typeof input === 'string') raw = input.split(',').map((s) => s.trim());
  else if (input && typeof input === 'object') raw = Object.values(input as Record<string, unknown>);

  const seen = new Set<string>();
  const tests: string[] = [];
  for (const item of raw) {
    if (item === null || item === undefined) continue;
    const cleaned = String(item).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 80);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tests.push(cleaned);
  }
  if (tests.length === 0) throw new ApiError(400, 'Order at least one lab test.');
  if (tests.length > 20) throw new ApiError(400, 'A single lab order can include at most 20 tests.');
  return tests;
};

// GET /api/lab-orders — role-scoped order list
router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const role = req.user!.role;
    const allowed: UserRole[] = ['DOCTOR', 'LAB_TECHNICIAN', 'ADMIN', 'NURSE'];
    if (!allowed.includes(role)) throw new ApiError(403, 'You do not have permission to view lab orders.');

    const where: any = {};
    if (role === 'DOCTOR') {
      // Ordering doctor always sees their orders; any doctor in the patient's care team sees the full record.
      const careProfileIds = await carePatientProfileIds(req.user!.userId, role);
      where.OR = [
        { orderedById: req.user!.userId },
        ...(careProfileIds && careProfileIds.length ? [{ patientProfileId: { in: careProfileIds } }] : []),
      ];
    } else if (role === 'NURSE') {
      const careProfileIds = await carePatientProfileIds(req.user!.userId, role);
      where.patientProfileId = { in: careProfileIds || [] };
    }
    if (req.query.visitId) where.visitId = String(req.query.visitId);

    if (req.query.active === 'true') {
      where.status = { in: ACTIVE_ORDER_STATUSES };
    } else if (req.query.status) {
      const statuses = String(req.query.status).split(',').map((s) => s.trim().toUpperCase());
      for (const status of statuses) {
        if (!Object.values(LabOrderStatus).includes(status as LabOrderStatus)) {
          throw new ApiError(400, `Invalid lab order status: ${status}`);
        }
      }
      where.status = { in: statuses as LabOrderStatus[] };
    }

    const orders = await prisma.labOrder.findMany({
      where,
      orderBy: { orderedAt: 'desc' },
      take: 200,
      include: orderInclude,
    });

    res.json({ success: true, data: { orders } });
  } catch (error) {
    next(error);
  }
});

// POST /api/lab-orders — doctor orders tests for a visit in consultation
router.post('/', doctorOnly, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const doctorProfile = await requireDoctorProfile(req.user!.userId);
    const visitId = requireString(req.body.visitId, 'Visit ID');
    const tests = sanitizeTests(req.body.tests);
    const clinicalNotes = req.body.clinicalNotes
      ? String(req.body.clinicalNotes).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 2000)
      : null;
    const sampleType = req.body.sampleType
      ? String(req.body.sampleType).trim().slice(0, 60)
      : null;

    const visit = await prisma.visit.findUnique({
      where: { id: visitId },
      include: { patient: { include: { patientProfile: true } }, consultation: true },
    });
    if (!visit) throw new ApiError(404, 'Visit not found.');
    if (visit.doctorId !== req.user!.userId) throw new ApiError(403, 'This visit is assigned to another doctor.');
    if (!['IN_CONSULTATION', 'AWAITING_REVIEW'].includes(visit.status)) {
      throw new ApiError(409, 'Lab tests can only be ordered during an active consultation.');
    }
    if (!visit.patient.patientProfile) throw new ApiError(404, 'Patient profile not found.');
    const consultation = visit.consultation ?? (await prisma.consultation.findUnique({ where: { visitId: visit.id } }));
    if (!consultation) throw new ApiError(409, 'Start the consultation before ordering lab tests.');
    if (consultation.status === 'completed') throw new ApiError(409, 'This consultation has already been signed.');

    const order = await prisma.$transaction(async (tx) => {
      const claimed = await tx.visit.updateMany({
        where: { id: visit.id, status: { in: ['IN_CONSULTATION', 'AWAITING_REVIEW'] } },
        data: { status: 'IN_LAB', labSentAt: new Date() },
      });
      if (claimed.count === 0) throw new ApiError(409, 'The visit status changed. Refresh and try again.');

      const createdOrder = await tx.labOrder.create({
        data: {
          visitId: visit.id,
          patientProfileId: visit.patient.patientProfile!.id,
          orderedById: req.user!.userId,
          consultationId: consultation.id,
          clinicalNotes,
          sampleType,
          status: 'ORDERED',
          results: {
            create: tests.map((testName) => ({
              patientProfileId: visit.patient.patientProfile!.id,
              doctorProfileId: doctorProfile.id,
              testName,
              testDate: new Date(),
              status: 'PENDING',
            })),
          },
        },
        include: orderInclude,
      });
      return createdOrder;
    });

    await logActivity(req.user!.userId, 'LAB_ORDER_CREATED', 'lab_orders', order.id, { visitId: visit.id, tests }, req);
    await notifyLabOrderCreated({ id: order.id, tests, patientName: `${visit.patient.firstName} ${visit.patient.lastName}`.trim() });
    res.status(201).json({
      success: true,
      message: 'Lab order sent. Patient can proceed to the laboratory.',
      data: { order },
    });
  } catch (error) {
    next(error);
  }
});

// POST /api/lab-orders/:id/sample — lab bench marks the sample as collected
router.post('/:id/sample', labStaff, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const existing = await prisma.labOrder.findUnique({ where: { id: req.params.id } });
    if (!existing) throw new ApiError(404, 'Lab order not found.');
    if (existing.status !== 'ORDERED') {
      throw new ApiError(409, 'The sample has already been collected for this order.');
    }
    const sampleType = req.body.sampleType
      ? String(req.body.sampleType).trim().slice(0, 60)
      : existing.sampleType;

    const claimed = await prisma.labOrder.updateMany({
      where: { id: existing.id, status: 'ORDERED' },
      data: {
        status: 'SAMPLE_COLLECTED',
        sampleCollectedAt: new Date(),
        sampleCollectedById: req.user!.userId,
        sampleType,
      },
    });
    if (claimed.count === 0) throw new ApiError(409, 'The sample has already been collected for this order.');

    const order = await prisma.labOrder.findUniqueOrThrow({ where: { id: existing.id }, include: orderInclude });
    await logActivity(req.user!.userId, 'LAB_SAMPLE_COLLECTED', 'lab_orders', order.id, { sampleType }, req);
    res.json({ success: true, message: 'Sample marked as collected.', data: { order } });
  } catch (error) {
    next(error);
  }
});

// PATCH /api/lab-orders/results/:resultId — lab enters a test result (+ optional report file)
router.patch('/results/:resultId', labStaff, uploadSingle, async (req: Request, res: Response, next: NextFunction) => {
  const file = req.file;
  try {
    const result = await prisma.labResult.findUnique({
      where: { id: req.params.resultId },
      include: { labOrder: true },
    });
    if (!result) throw new ApiError(404, 'Lab result not found.');
    if (!result.labOrder) throw new ApiError(400, 'This result is not attached to a lab order.');
    const order = result.labOrder;
    if (['ORDERED'].includes(order.status)) {
      throw new ApiError(409, 'Collect the sample before entering results.');
    }
    if (['REVIEWED', 'CANCELLED'].includes(order.status)) {
      throw new ApiError(409, `This order is ${order.status.toLowerCase().replace(/_/g, ' ')} and can no longer be edited.`);
    }

    const resultsInput = req.body.results;
    const resultsText = resultsInput === undefined || resultsInput === null
      ? ''
      : typeof resultsInput === 'string' ? resultsInput.trim() : JSON.stringify(resultsInput);
    if (!resultsText) throw new ApiError(400, 'Enter the test result before submitting.');
    if (resultsText.length > 5000) throw new ApiError(400, 'Result text must be 5000 characters or fewer.');
    const notes = req.body.notes
      ? String(req.body.notes).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 2000)
      : null;

    const now = new Date();
    const order_result = await prisma.$transaction(async (tx) => {
      await tx.labResult.update({
        where: { id: result.id },
        data: {
          results: resultsText,
          notes,
          status: 'COMPLETED',
          resultedAt: now,
          resultedById: req.user!.userId,
          ...(file
            ? {
                fileUrl: file.filename,
                attachmentName: (file.originalname || 'lab-report').slice(0, 200),
                attachmentMime: file.mimetype,
              }
            : {}),
        },
      });

      const pending = await tx.labResult.count({
        where: { labOrderId: order.id, status: { not: 'COMPLETED' } },
      });
      if (pending === 0) {
        await tx.labOrder.update({
          where: { id: order.id },
          data: { status: 'RESULT_READY', resultReadyAt: now, resultedById: req.user!.userId },
        });
        if (order.visitId) {
          await tx.visit.updateMany({
            where: { id: order.visitId, status: { in: ['IN_LAB', 'AWAITING_REVIEW'] } },
            data: { status: 'AWAITING_REVIEW' },
          });
        }
      }
      return tx.labOrder.findUniqueOrThrow({ where: { id: order.id }, include: orderInclude });
    });

    await logActivity(req.user!.userId, 'LAB_RESULT_ENTERED', 'lab_results', result.id, { labOrderId: order.id, hasFile: !!file }, req);
    if (order_result.status === 'RESULT_READY') {
      // Only notify once the whole order is complete (the transition to RESULT_READY).
      await notifyLabResultReady({
        id: order_result.id,
        orderedById: order_result.orderedById,
        patientName: `${order_result.patientProfile.user.firstName} ${order_result.patientProfile.user.lastName}`.trim(),
      });
    }
    res.json({
      success: true,
      message: order_result.status === 'RESULT_READY'
        ? 'Results complete. The ordering doctor has been notified.'
        : 'Result saved.',
      data: { order: order_result },
    });
  } catch (error) {
    removeUploadedFile(file);
    next(error);
  }
});

// GET /api/lab-orders/results/:resultId/file — authenticated download of an uploaded lab report
router.get('/results/:resultId/file', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await prisma.labResult.findUnique({
      where: { id: req.params.resultId },
      include: {
        labOrder: { select: { orderedById: true } },
        patientProfile: { select: { userId: true } },
        doctorProfile: { select: { userId: true } },
      },
    });
    if (!result) throw new ApiError(404, 'Lab result not found.');

    const role = req.user!.role;
    const userId = req.user!.userId;
    let allowed = false;
    if (role === 'ADMIN' || role === 'LAB_TECHNICIAN') allowed = true;
    else if (role === 'DOCTOR' || role === 'NURSE') {
      allowed = Boolean(await resolvePatientAccess(userId, role, result.patientProfile.userId));
    } else if (role === 'PATIENT') {
      allowed = result.patientProfile.userId === userId && ['COMPLETED', 'REVIEWED'].includes(result.status);
    }
    if (!allowed) throw new ApiError(403, 'You do not have access to this lab report.');
    if (!result.fileUrl) throw new ApiError(404, 'No report file was uploaded for this result.');

    const filePath = resolveLabFilePath(result.fileUrl);
    if (!fs.existsSync(filePath)) throw new ApiError(404, 'Report file is no longer available.');

    const downloadName = (result.attachmentName || 'lab-report').replace(/["\r\n]/g, '');
    res.setHeader('Content-Type', result.attachmentMime || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
    res.sendFile(filePath, (err) => {
      if (err) next(err);
    });
  } catch (error) {
    next(error);
  }
});

// POST /api/lab-orders/:id/review — ordering doctor acknowledges results
router.post('/:id/review', doctorOnly, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const order = await prisma.labOrder.findUnique({ where: { id: req.params.id } });
    if (!order) throw new ApiError(404, 'Lab order not found.');
    if (order.orderedById !== req.user!.userId) {
      throw new ApiError(403, 'Only the ordering doctor can review these results.');
    }
    if (order.status === 'REVIEWED') throw new ApiError(409, 'These results have already been reviewed.');
    if (order.status !== 'RESULT_READY') {
      throw new ApiError(409, 'Results are not ready for review yet.');
    }
    const now = new Date();
    const updated = await prisma.$transaction(async (tx) => {
      const claimed = await tx.labOrder.updateMany({
        where: { id: order.id, status: 'RESULT_READY' },
        data: { status: 'REVIEWED', reviewedAt: now, reviewedById: req.user!.userId },
      });
      if (claimed.count === 0) throw new ApiError(409, 'These results have already been reviewed.');
      await tx.labResult.updateMany({
        where: { labOrderId: order.id },
        data: { status: 'REVIEWED', reviewedAt: now, reviewedById: req.user!.userId },
      });
      if (order.visitId) {
        const outstanding = await tx.labOrder.count({
          where: { visitId: order.visitId, status: { in: PENDING_REVIEW_STATUSES } },
        });
        if (outstanding === 0) {
          await tx.visit.updateMany({
            where: { id: order.visitId, status: { in: ['IN_LAB', 'AWAITING_REVIEW'] } },
            data: { status: 'IN_CONSULTATION' },
          });
        }
      }
      return tx.labOrder.findUniqueOrThrow({ where: { id: order.id }, include: orderInclude });
    });

    await logActivity(req.user!.userId, 'LAB_RESULTS_REVIEWED', 'lab_orders', order.id, { visitId: order.visitId }, req);
    await notifyLabResultReviewed({
      id: updated.id,
      patientId: updated.patientProfile.user.id,
      doctor: { id: req.user!.userId, firstName: updated.orderedBy.firstName, lastName: updated.orderedBy.lastName, role: 'DOCTOR' },
    });
    res.json({ success: true, message: 'Results marked as reviewed.', data: { order: updated } });
  } catch (error) {
    next(error);
  }
});

// POST /api/lab-orders/:id/cancel — ordering doctor or reception cancels a pending order
router.post('/:id/cancel', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const role = req.user!.role;
    const order = await prisma.labOrder.findUnique({ where: { id: req.params.id } });
    if (!order) throw new ApiError(404, 'Lab order not found.');
    if (role === 'DOCTOR') {
      if (order.orderedById !== req.user!.userId) throw new ApiError(403, 'Only the ordering doctor can cancel this order.');
    } else if (!['ADMIN', 'FRONT_DESK'].includes(role)) {
      throw new ApiError(403, 'You do not have permission to cancel lab orders.');
    }
    if (!ACTIVE_ORDER_STATUSES.includes(order.status)) {
      throw new ApiError(409, 'This lab order can no longer be cancelled.');
    }

    const updated = await prisma.$transaction(async (tx) => {
      const claimed = await tx.labOrder.updateMany({
        where: { id: order.id, status: { in: ACTIVE_ORDER_STATUSES } },
        data: { status: 'CANCELLED' },
      });
      if (claimed.count === 0) throw new ApiError(409, 'This lab order can no longer be cancelled.');
      await tx.labResult.updateMany({
        where: { labOrderId: order.id, status: 'PENDING' },
        data: { status: 'COMPLETED', notes: 'Order cancelled' },
      });
      if (order.visitId) {
        const outstanding = await tx.labOrder.count({
          where: { visitId: order.visitId, status: { in: PENDING_REVIEW_STATUSES } },
        });
        if (outstanding === 0) {
          await tx.visit.updateMany({
            where: { id: order.visitId, status: { in: ['IN_LAB', 'AWAITING_REVIEW'] } },
            data: { status: 'IN_CONSULTATION' },
          });
        }
      }
      return tx.labOrder.findUniqueOrThrow({ where: { id: order.id }, include: orderInclude });
    });

    await logActivity(req.user!.userId, 'LAB_ORDER_CANCELLED', 'lab_orders', order.id, {}, req);
    res.json({ success: true, message: 'Lab order cancelled.', data: { order: updated } });
  } catch (error) {
    next(error);
  }
});

export default router;
