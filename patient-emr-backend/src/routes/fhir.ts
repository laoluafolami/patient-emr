import { Router, Request, Response, NextFunction } from 'express';
import prisma from '../lib/prisma';
import { authenticate, authorize } from '../middleware/auth';
import { UserRole } from '@prisma/client';
import { ApiError } from '../middleware/errorHandler';
import { assertPatientAccess, carePatientIds } from '../utils/access';
import { requireFeature } from '../utils/subscription';

/**
 * Read-only FHIR R4 facade over the clinical record (Patient, Encounter, Observation,
 * DiagnosticReport, MedicationRequest) so labs, HMOs and referral partners can pull
 * a consented patient's data in a standard shape. Every read stays inside the caller's
 * clinic (tenant-scoped Prisma) and respects the same care-team rules as the UI.
 */
const router = Router();
router.use(authenticate);
router.use(authorize(UserRole.ADMIN, UserRole.DOCTOR, UserRole.NURSE));
router.use(requireFeature('fhir'));
router.use((_req, res, next) => {
  res.type('application/fhir+json; charset=utf-8');
  next();
});

const LOINC = 'http://loinc.org';
const PATIENT_ID_SYSTEM = 'urn:medicore:patient-chart-id';

function operationOutcome(error: unknown) {
  const status = error instanceof ApiError ? error.statusCode : 500;
  const message = error instanceof ApiError ? error.message : 'Internal server error';
  return {
    status,
    body: {
      resourceType: 'OperationOutcome',
      issue: [{ severity: 'error', code: status === 404 ? 'not-found' : status === 403 ? 'forbidden' : 'invalid', diagnostics: message }],
    },
  };
}

function bundle(req: Request, resources: Array<{ resourceType: string; id?: string }>, total?: number) {
  const base = `${req.protocol}://${req.get('host')}${req.baseUrl}`;
  return {
    resourceType: 'Bundle',
    type: 'searchset',
    total: total ?? resources.length,
    link: [{ relation: 'self', url: `${req.protocol}://${req.get('host')}${req.originalUrl}` }],
    entry: resources.map((resource) => ({
      fullUrl: `${base}/${resource.resourceType}/${resource.id}`,
      resource,
      search: { mode: 'match' },
    })),
  };
}

const countParam = (req: Request, fallback = 25, max = 100) =>
  Math.min(Math.max(Number.parseInt(String(req.query._count ?? ''), 10) || fallback, 1), max);

type PatientRow = {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  patientProfile: {
    patientId: string;
    address: string | null;
    bloodType: string | null;
    allergies: string | null;
    hmoProvider: string | null;
    hmoMemberId: string | null;
  } | null;
};

const patientSelect = {
  id: true,
  firstName: true,
  lastName: true,
  email: true,
  patientProfile: { select: { patientId: true, address: true, bloodType: true, allergies: true, hmoProvider: true, hmoMemberId: true } },
} as const;

function toFhirPatient(user: PatientRow) {
  const profile = user.patientProfile;
  return {
    resourceType: 'Patient',
    id: user.id,
    identifier: profile?.patientId ? [{ system: PATIENT_ID_SYSTEM, value: profile.patientId }] : [],
    active: true,
    name: [{ family: user.lastName, given: [user.firstName], text: `${user.firstName} ${user.lastName}`.trim() }],
    telecom: [{ system: 'email', value: user.email }],
    address: profile?.address ? [{ text: profile.address }] : undefined,
    extension: profile?.hmoProvider
      ? [{ url: 'urn:medicore:hmo', valueString: `${profile.hmoProvider}${profile.hmoMemberId ? ` (${profile.hmoMemberId})` : ''}` }]
      : undefined,
  };
}

/** Resolve ?patient=<userId> or ?identifier=P-0001 to a patient in the caller's care. */
async function targetPatient(req: Request, requireAccess = true) {
  let userId = typeof req.query.patient === 'string' ? req.query.patient.trim().replace(/^Patient\//, '') : '';
  if (!userId && typeof req.query.identifier === 'string' && req.query.identifier.trim()) {
    const chartId = req.query.identifier.trim().toUpperCase();
    const profile = await prisma.patientProfile.findFirst({ where: { patientId: chartId }, select: { userId: true } });
    if (!profile) throw new ApiError(404, 'Patient not found.');
    userId = profile.userId;
  }
  if (!userId) throw new ApiError(400, 'Provide patient=<id> or identifier=<chartId> (e.g. P-0001).');
  if (requireAccess) await assertPatientAccess(req.user!.userId, req.user!.role, userId);
  const profile = await prisma.patientProfile.findFirst({ where: { userId }, select: { id: true, patientId: true } });
  if (!profile) throw new ApiError(404, 'Patient not found.');
  return { userId, profileId: profile.id, chartId: profile.patientId };
}

// ---------------------------------------------------------------- metadata

router.get('/metadata', (_req: Request, res: Response) => {
  const resources = ['Patient', 'Encounter', 'Observation', 'DiagnosticReport', 'MedicationRequest'];
  res.json({
    resourceType: 'CapabilityStatement',
    status: 'active',
    date: new Date().toISOString(),
    kind: 'instance',
    fhirVersion: '4.0.1',
    format: ['json'],
    software: { name: 'MediCore EMR' },
    rest: [
      {
        mode: 'server',
        resource: resources.map((type) => ({
          type,
          interaction: [{ code: type === 'Patient' ? 'read' : 'search-type' }, ...(type === 'Patient' ? [{ code: 'search-type' }] : []), { code: 'read' }],
        })),
      },
    ],
  });
});

// ---------------------------------------------------------------- Patient

router.get('/Patient', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const identifier = typeof req.query.identifier === 'string' ? req.query.identifier.trim() : '';
    const id = typeof req.query._id === 'string' ? req.query._id.trim() : '';
    if (identifier || id) {
      const where = id ? { id } : { patientProfile: { is: { patientId: identifier.toUpperCase() } } };
      const user = await prisma.user.findFirst({ where: { ...where, role: 'PATIENT' }, select: patientSelect });
      if (!user) throw new ApiError(404, 'Patient not found.');
      await assertPatientAccess(req.user!.userId, req.user!.role, user.id);
      res.json(bundle(req, [toFhirPatient(user)], 1));
      return;
    }

    const allowed = await carePatientIds(req.user!.userId, req.user!.role);
    const where: any = { role: 'PATIENT' };
    if (allowed !== null) where.id = { in: allowed };
    const count = countParam(req, 25, 100);
    const users = await prisma.user.findMany({ where, select: patientSelect, orderBy: { lastName: 'asc' }, take: count });
    res.json(bundle(req, users.map(toFhirPatient), users.length));
  } catch (error) {
    next(error);
  }
});

router.get('/Patient/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = await prisma.user.findFirst({ where: { id: req.params.id, role: 'PATIENT' }, select: patientSelect });
    if (!user) throw new ApiError(404, 'Patient not found.');
    await assertPatientAccess(req.user!.userId, req.user!.role, user.id);
    res.json(toFhirPatient(user));
  } catch (error) {
    next(error);
  }
});

// ---------------------------------------------------------------- Encounter (clinic visits)

const ENCOUNTER_STATUS: Record<string, string> = {
  WAITING: 'planned',
  TRIAGED: 'planned',
  ASSIGNED: 'planned',
  IN_CONSULTATION: 'in-progress',
  IN_LAB: 'in-progress',
  AWAITING_REVIEW: 'in-progress',
  AWAITING_PHARMACY: 'in-progress',
  COMPLETED: 'finished',
  CANCELLED: 'cancelled',
};

router.get('/Encounter', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const target = await targetPatient(req);
    const visits = await prisma.visit.findMany({
      where: { patientId: target.userId },
      include: { doctor: { select: { firstName: true, lastName: true } } },
      orderBy: { checkedInAt: 'desc' },
      take: countParam(req, 25, 100),
    });
    const resources = visits.map((visit) => ({
      resourceType: 'Encounter',
      id: visit.id,
      status: ENCOUNTER_STATUS[visit.status] || 'unknown',
      class: { system: 'http://terminology.hl7.org/CodeSystem/v3-ActCode', code: 'AMB', display: 'ambulatory' },
      subject: { reference: `Patient/${target.userId}` },
      period: { start: visit.checkedInAt.toISOString(), ...(visit.completedAt ? { end: visit.completedAt.toISOString() } : {}) },
      reasonCode: visit.reason ? [{ text: visit.reason }] : undefined,
      participant: visit.doctor
        ? [{ individual: { display: `Dr. ${visit.doctor.firstName} ${visit.doctor.lastName}`.trim() } }]
        : undefined,
    }));
    res.json(bundle(req, resources));
  } catch (error) {
    next(error);
  }
});

router.get('/Encounter/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const visit = await prisma.visit.findUnique({
      where: { id: req.params.id },
      include: { doctor: { select: { firstName: true, lastName: true } } },
    });
    if (!visit) throw new ApiError(404, 'Encounter not found.');
    await assertPatientAccess(req.user!.userId, req.user!.role, visit.patientId);
    res.json({
      resourceType: 'Encounter',
      id: visit.id,
      status: ENCOUNTER_STATUS[visit.status] || 'unknown',
      class: { system: 'http://terminology.hl7.org/CodeSystem/v3-ActCode', code: 'AMB', display: 'ambulatory' },
      subject: { reference: `Patient/${visit.patientId}` },
      period: { start: visit.checkedInAt.toISOString(), ...(visit.completedAt ? { end: visit.completedAt.toISOString() } : {}) },
      reasonCode: visit.reason ? [{ text: visit.reason }] : undefined,
    });
  } catch (error) {
    next(error);
  }
});

// ---------------------------------------------------------------- Observation (vital signs)

const VITALS: Array<{ field: 'temperature' | 'systolicBP' | 'diastolicBP' | 'heartRate' | 'respiratoryRate' | 'oxygenSaturation' | 'weight' | 'height'; code: string; display: string; unit: string; ucum: string }> = [
  { field: 'temperature', code: '8310-5', display: 'Body temperature', unit: '°C', ucum: 'Cel' },
  { field: 'systolicBP', code: '8480-6', display: 'Systolic blood pressure', unit: 'mmHg', ucum: 'mm[Hg]' },
  { field: 'diastolicBP', code: '8462-4', display: 'Diastolic blood pressure', unit: 'mmHg', ucum: 'mm[Hg]' },
  { field: 'heartRate', code: '8867-4', display: 'Heart rate', unit: 'bpm', ucum: '/min' },
  { field: 'respiratoryRate', code: '9279-1', display: 'Respiratory rate', unit: 'breaths/min', ucum: '/min' },
  { field: 'oxygenSaturation', code: '2708-6', display: 'Oxygen saturation', unit: '%', ucum: '%' },
  { field: 'weight', code: '29463-7', display: 'Body weight', unit: 'kg', ucum: 'kg' },
  { field: 'height', code: '8302-2', display: 'Body height', unit: 'cm', ucum: 'cm' },
];

router.get('/Observation', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const target = await targetPatient(req);
    const vitals = await prisma.vitalSign.findMany({
      where: { patientProfileId: target.profileId },
      orderBy: { recordedAt: 'desc' },
      take: countParam(req, 25, 100),
    });
    const resources: any[] = [];
    for (const vital of vitals) {
      for (const item of VITALS) {
        const value = vital[item.field];
        if (value === null || value === undefined) continue;
        resources.push({
          resourceType: 'Observation',
          id: `${vital.id}-${item.code}`,
          status: 'final',
          category: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/observation-category', code: 'vital-signs', display: 'Vital Signs' }] }],
          code: { coding: [{ system: LOINC, code: item.code, display: item.display }], text: item.display },
          subject: { reference: `Patient/${target.userId}` },
          effectiveDateTime: vital.recordedAt.toISOString(),
          valueQuantity: { value, unit: item.unit, system: 'http://unitsofmeasure.org', code: item.ucum },
        });
      }
    }
    res.json(bundle(req, resources));
  } catch (error) {
    next(error);
  }
});

// ---------------------------------------------------------------- DiagnosticReport (lab orders)

const LAB_STATUS: Record<string, string> = {
  ORDERED: 'registered',
  SAMPLE_COLLECTED: 'registered',
  RESULT_READY: 'preliminary',
  REVIEWED: 'final',
  CANCELLED: 'cancelled',
};

router.get('/DiagnosticReport', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const target = await targetPatient(req);
    const orders = await prisma.labOrder.findMany({
      where: { patientProfileId: target.profileId },
      include: { results: { orderBy: { createdAt: 'asc' } }, orderedBy: { select: { firstName: true, lastName: true } } },
      orderBy: { orderedAt: 'desc' },
      take: countParam(req, 25, 100),
    });
    const resources = orders.map((order) => ({
      resourceType: 'DiagnosticReport',
      id: order.id,
      status: LAB_STATUS[order.status] || 'registered',
      category: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v2-0074', code: 'LAB', display: 'Laboratory' }] }],
      code: {
        text: order.results.length > 0 ? order.results.map((r) => r.testName).join(', ') : 'Laboratory order',
      },
      subject: { reference: `Patient/${target.userId}` },
      issued: (order.resultReadyAt || order.orderedAt).toISOString(),
      performer: [{ display: `Dr. ${order.orderedBy.firstName} ${order.orderedBy.lastName}`.trim() }],
      conclusion: order.results
        .map((r) => `${r.testName}: ${r.results || r.notes || 'See attached report'}`)
        .join('\n') || undefined,
      presentedForm: order.results
        .filter((r) => r.attachmentName)
        .map((r) => ({ title: r.attachmentName || 'Attachment', contentType: r.attachmentMime || 'application/octet-stream' })),
    }));
    res.json(bundle(req, resources));
  } catch (error) {
    next(error);
  }
});

// ---------------------------------------------------------------- MedicationRequest (prescriptions)

router.get('/MedicationRequest', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const target = await targetPatient(req);
    const prescriptions = await prisma.prescription.findMany({
      where: { patientProfileId: target.profileId },
      include: { doctorProfile: { include: { user: { select: { firstName: true, lastName: true } } } } },
      orderBy: { createdAt: 'desc' },
      take: countParam(req, 25, 100),
    });
    const resources = prescriptions.map((rx) => ({
      resourceType: 'MedicationRequest',
      id: rx.id,
      status: rx.isActive ? 'active' : 'stopped',
      intent: 'order',
      medicationCodeableConcept: { text: rx.medicationName },
      subject: { reference: `Patient/${target.userId}` },
      authoredOn: rx.createdAt.toISOString(),
      requester: { display: `Dr. ${rx.doctorProfile.user.firstName} ${rx.doctorProfile.user.lastName}`.trim() },
      dosageInstruction: [{ text: `${rx.dosage} — ${rx.frequency}${rx.instructions ? ` — ${rx.instructions}` : ''}` }],
      dispenseRequest: {
        validityPeriod: { start: rx.startDate.toISOString(), ...(rx.endDate ? { end: rx.endDate.toISOString() } : {}) },
      },
    }));
    res.json(bundle(req, resources));
  } catch (error) {
    next(error);
  }
});

// Shape errors as FHIR OperationOutcome (this router must be mounted before the global JSON 404/error handlers)
router.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const { status, body } = operationOutcome(error);
  res.status(status).json(body);
});

export default router;
