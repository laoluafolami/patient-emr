import { Router, Request, Response, NextFunction } from 'express';
import prisma from '../lib/prisma';
import { authenticate, medicalStaff, doctorOnly, adminOnly } from '../middleware/auth';
import { logActivity } from '../middleware/activityLogger';
import { ApiError } from '../middleware/errorHandler';
import {
  EMERGENCY_GRANT_MINUTES,
  assertPatientAccess,
  carePatientIds,
  publicAccess,
  resolvePatientAccess,
} from '../utils/access';

const router = Router();
router.use(authenticate);

// GET /api/patients — patients in the caller's care (admins see everyone)
router.get('/', medicalStaff, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const search = req.query.search as string | undefined;
    const limit = parseInt((req.query.limit as string) || '100', 10);

    const where: any = { role: 'PATIENT', status: 'ACTIVE' };
    const scopedIds = await carePatientIds(req.user!.userId, req.user!.role);
    if (scopedIds !== null) where.id = { in: scopedIds };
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
            hmoProvider: true,
            hmoPlan: true,
            hmoMemberId: true,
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

// GET /api/patients/access-grants — admin view of emergency (break-glass) chart access
router.get('/access-grants', adminOnly, async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const grants = await prisma.patientAccessGrant.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        patient: { select: { id: true, firstName: true, lastName: true, patientProfile: { select: { patientId: true } } } },
        grantedTo: { select: { id: true, firstName: true, lastName: true, doctorProfile: { select: { specialization: true } } } },
      },
    });
    const now = Date.now();
    const shaped = grants.map((g) => ({
      ...g,
      active: !g.revokedAt && g.expiresAt.getTime() > now,
    }));
    res.json({ success: true, data: { grants: shaped } });
  } catch (error) {
    next(error);
  }
});

// DELETE /api/patients/access-grants/:grantId — admin revokes an emergency grant immediately
router.delete('/access-grants/:grantId', adminOnly, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const grant = await prisma.patientAccessGrant.findUnique({ where: { id: req.params.grantId } });
    if (!grant) throw new ApiError(404, 'Access grant not found.');
    if (grant.revokedAt) {
      res.json({ success: true, message: 'Access grant was already revoked.' });
      return;
    }
    await prisma.patientAccessGrant.update({ where: { id: grant.id }, data: { revokedAt: new Date() } });
    await logActivity(
      req.user!.userId,
      'EMERGENCY_ACCESS_REVOKED',
      'patient_access_grants',
      grant.id,
      { patientUserId: grant.patientUserId, grantedToUserId: grant.grantedToUserId, byAdmin: true },
      req
    );
    res.json({ success: true, message: 'Emergency access revoked.' });
  } catch (error) {
    next(error);
  }
});

// GET /api/patients/lookup?q= — minimal identity match so a doctor can open break-glass access
router.get('/lookup', doctorOnly, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const q = String(req.query.q || '').trim();
    if (q.length < 2) {
      throw new ApiError(400, 'Enter at least two characters of the patient ID, name, email or phone.');
    }

    const patients = await prisma.user.findMany({
      where: {
        role: 'PATIENT',
        status: 'ACTIVE',
        OR: [
          { patientProfile: { patientId: { equals: q, mode: 'insensitive' } } },
          { phone: { equals: q } },
          { email: { equals: q, mode: 'insensitive' } },
          { firstName: { contains: q, mode: 'insensitive' } },
          { lastName: { contains: q, mode: 'insensitive' } },
        ],
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        dateOfBirth: true,
        patientProfile: { select: { patientId: true, hmoProvider: true } },
      },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      take: 5,
    });

    res.json({ success: true, data: { patients } });
  } catch (error) {
    next(error);
  }
});

// POST /api/patients/:id/access — a doctor opens a time-boxed break-glass grant with a written reason
router.post('/:id/access', doctorOnly, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const reason = String(req.body?.reason || '').trim();
    if (reason.length < 5) throw new ApiError(400, 'A written reason is required for emergency access.');

    const patient = await prisma.user.findFirst({
      where: { id: req.params.id, role: 'PATIENT' },
      select: { id: true, firstName: true, lastName: true },
    });
    if (!patient) throw new ApiError(404, 'Patient not found.');

    const existing = await resolvePatientAccess(req.user!.userId, req.user!.role, patient.id);
    if (existing?.basis === 'care_team') {
      throw new ApiError(409, 'This patient is already in your care — emergency access is not needed.');
    }

    const now = new Date();
    const expiresAt = new Date(now.getTime() + EMERGENCY_GRANT_MINUTES * 60 * 1000);
    let grant;
    if (existing?.basis === 'emergency' && existing.grantId) {
      // Renewing an active grant: extend it and replace the reason.
      grant = await prisma.patientAccessGrant.update({
        where: { id: existing.grantId },
        data: { reason, expiresAt },
      });
    } else {
      await prisma.patientAccessGrant.updateMany({
        where: { grantedToUserId: req.user!.userId, patientUserId: patient.id, revokedAt: null },
        data: { revokedAt: now },
      });
      grant = await prisma.patientAccessGrant.create({
        data: { patientUserId: patient.id, grantedToUserId: req.user!.userId, reason, expiresAt },
      });
    }

    await logActivity(
      req.user!.userId,
      'EMERGENCY_ACCESS_GRANTED',
      'patient_access_grants',
      grant.id,
      {
        patientUserId: patient.id,
        patientName: `${patient.firstName} ${patient.lastName}`,
        reason,
        expiresAt: expiresAt.toISOString(),
      },
      req
    );

    res.status(201).json({
      success: true,
      message: `Emergency access opened for ${EMERGENCY_GRANT_MINUTES} minutes.`,
      data: {
        access: publicAccess({ basis: 'emergency', reason: grant.reason, expiresAt: grant.expiresAt, grantId: grant.id }),
      },
    });
  } catch (error) {
    next(error);
  }
});

// DELETE /api/patients/:id/access — the doctor ends their own emergency access early
router.delete('/:id/access', doctorOnly, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { count } = await prisma.patientAccessGrant.updateMany({
      where: { grantedToUserId: req.user!.userId, patientUserId: req.params.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (count > 0) {
      await logActivity(
        req.user!.userId,
        'EMERGENCY_ACCESS_REVOKED',
        'patient_access_grants',
        req.params.id,
        { patientUserId: req.params.id },
        req
      );
    }
    res.json({ success: true, message: 'Emergency access ended.' });
  } catch (error) {
    next(error);
  }
});

// GET /api/patients/:id/overview — full clinical snapshot for one patient in the caller's care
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
            hmoProvider: true,
            hmoPlan: true,
            hmoMemberId: true,
          },
        },
      },
    });
    if (!patient?.patientProfile) throw new ApiError(404, 'Patient not found.');

    const access = await assertPatientAccess(req.user!.userId, req.user!.role, patient.id);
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

    // Every chart open is audited with the patient and the legal basis for access.
    await logActivity(
      req.user!.userId,
      access.basis === 'emergency' ? 'EMERGENCY_RECORD_VIEWED' : 'PATIENT_RECORD_VIEWED',
      'patients',
      patient.id,
      {
        basis: access.basis,
        ...(access.basis === 'emergency'
          ? { reason: access.reason, grantId: access.grantId, expiresAt: access.expiresAt?.toISOString() }
          : {}),
      },
      req
    );

    res.json({
      success: true,
      data: {
        access: publicAccess(access),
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

// GET /api/patients/:id/audit — every recorded action that touched one patient, newest first
// (admin only). Logs reference the patient either directly or through one of their clinical
// records, so the id set covers the patient, their chart records and their visits.
router.get('/:id/audit', adminOnly, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const patient = await prisma.user.findFirst({
      where: { id: req.params.id, role: 'PATIENT' },
      select: { id: true, firstName: true, lastName: true, patientProfile: { select: { id: true, patientId: true } } },
    });
    if (!patient) throw new ApiError(404, 'Patient not found.');

    const requested = parseInt(String(req.query.limit ?? ''), 10);
    const limit = Number.isFinite(requested) && requested > 0 ? Math.min(requested, 500) : 100;
    const profileId = patient.patientProfile?.id ?? null;

    const idSet = new Set<string>([patient.id]);
    const visits = await prisma.visit.findMany({ where: { patientId: patient.id }, select: { id: true } });
    const visitIds = visits.map((v) => v.id);
    visits.forEach((v) => idSet.add(v.id));

    if (profileId) {
      const [vitals, consultations, labOrders, labResults, prescriptions, records] = await Promise.all([
        prisma.vitalSign.findMany({ where: { patientProfileId: profileId }, select: { id: true } }),
        prisma.consultation.findMany({ where: { patientProfileId: profileId }, select: { id: true } }),
        prisma.labOrder.findMany({ where: { patientProfileId: profileId }, select: { id: true } }),
        prisma.labResult.findMany({ where: { patientProfileId: profileId }, select: { id: true } }),
        prisma.prescription.findMany({ where: { patientProfileId: profileId }, select: { id: true } }),
        prisma.patientRecord.findMany({ where: { patientProfileId: profileId }, select: { id: true } }),
      ]);
      const consultationIds = consultations.map((c) => c.id);
      const reports = consultationIds.length
        ? await prisma.report.findMany({ where: { consultationId: { in: consultationIds } }, select: { id: true } })
        : [];
      [...vitals, ...consultations, ...labOrders, ...labResults, ...prescriptions, ...records, ...reports].forEach((r) =>
        idSet.add(r.id)
      );
    }

    const OR: any[] = [
      { resourceId: { in: Array.from(idSet) } },
      { details: { contains: patient.id } },
      ...visitIds.slice(0, 30).map((visitId) => ({ details: { contains: visitId } })),
    ];

    const [events, total, grants] = await Promise.all([
      prisma.activityLog.findMany({
        where: { OR },
        orderBy: { createdAt: 'desc' },
        take: limit,
        select: {
          id: true,
          action: true,
          resource: true,
          resourceId: true,
          details: true,
          ipAddress: true,
          userAgent: true,
          createdAt: true,
          user: { select: { id: true, firstName: true, lastName: true, role: true } },
        },
      }),
      prisma.activityLog.count({ where: { OR } }),
      prisma.patientAccessGrant.findMany({
        where: { patientUserId: patient.id },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          reason: true,
          createdAt: true,
          expiresAt: true,
          revokedAt: true,
          grantedTo: { select: { id: true, firstName: true, lastName: true, role: true } },
        },
      }),
    ]);

    res.json({
      success: true,
      data: {
        patient: {
          id: patient.id,
          firstName: patient.firstName,
          lastName: patient.lastName,
          chartNumber: patient.patientProfile?.patientId ?? null,
        },
        events,
        grants,
        total,
      },
    });
  } catch (error) {
    next(error);
  }
});

export default router;
