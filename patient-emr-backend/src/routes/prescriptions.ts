import { Router, Request, Response, NextFunction } from 'express';
import { Prisma } from '@prisma/client';
import prisma from '../lib/prisma';
import { authenticate, doctorOnly, medicalStaff } from '../middleware/auth';
import { logActivity } from '../middleware/activityLogger';
import { ApiError } from '../middleware/errorHandler';
import { resolvePatientUser, requireDoctorProfile, parseOptionalDate, requireString } from '../utils/clinical';
import { assertPatientAccess, carePatientProfileIds } from '../utils/access';
import { addPharmacyCharge, formatNaira, pharmacyPaymentGate } from '../utils/pharmacy';
import {
  notifyPharmacyPaymentRequired,
  notifyPharmacyPrescriptionSent,
} from '../utils/notifications';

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
  drug: { select: { id: true, name: true, form: true, strength: true, unitPriceKobo: true } },
  dispense: {
    select: {
      id: true,
      status: true,
      quantity: true,
      quantityDispensed: true,
      invoiceId: true,
      invoice: {
        select: {
          id: true,
          invoiceNumber: true,
          status: true,
          totalKobo: true,
          amountPaidKobo: true,
          isHmo: true,
          claimStatus: true,
          claimApprovedAmountKobo: true,
        },
      },
    },
  },
} satisfies Prisma.PrescriptionInclude;

type PrescriptionWithRelations = Prisma.PrescriptionGetPayload<{ include: typeof prescriptionInclude }>;

/** Adds the pharmacy payment state without exposing billing amounts to doctors. */
function shapePrescription(prescription: PrescriptionWithRelations) {
  const { dispense } = prescription;
  const gate = dispense ? pharmacyPaymentGate(dispense.invoice) : null;
  return {
    ...prescription,
    dispense: dispense
      ? {
          id: dispense.id,
          status: dispense.status,
          quantity: dispense.quantity,
          quantityDispensed: dispense.quantityDispensed,
          invoiceId: dispense.invoiceId,
          paymentCleared: gate?.cleared ?? false,
          paymentReason: gate?.reason ?? null,
          invoiceStatus: dispense.invoice?.status ?? null,
          invoiceNumber: dispense.invoice?.invoiceNumber ?? null,
        }
      : null,
  };
}

const MAX_QUANTITY = 1000;

const parseQuantity = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > MAX_QUANTITY) {
    throw new ApiError(400, `Quantity must be a whole number between 1 and ${MAX_QUANTITY}.`);
  }
  return value;
};

// GET /api/prescriptions/formulary — active drugs with stock on hand, for the doctor's prescribing screen
router.get('/formulary', medicalStaff, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const drugs = await prisma.drug.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
      take: 300,
      include: { batches: { select: { quantityOnHand: true, expiryDate: true } } },
    });
    const now = new Date();
    const formulary = drugs.map((drug) => {
      const { batches, ...rest } = drug;
      return {
        ...rest,
        stockOnHand: batches.filter((batch) => batch.expiryDate > now).reduce((sum, batch) => sum + batch.quantityOnHand, 0),
      };
    });
    res.json({ success: true, data: { drugs: formulary } });
  } catch (error) {
    next(error);
  }
});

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

    res.json({ success: true, data: { prescriptions: prescriptions.map(shapePrescription) } });
  } catch (error) {
    next(error);
  }
});

// POST /api/prescriptions — doctors prescribe medication (optionally from the formulary, bound to the active visit)
router.post('/', doctorOnly, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { patientId, medicationName, dosage, frequency, instructions, isActive, drugId } = req.body;
    const patient = await resolvePatientUser(String(patientId || ''));
    await assertPatientAccess(req.user!.userId, req.user!.role, patient.id);
    const doctorProfile = await requireDoctorProfile(req.user!.userId);

    let drug: { id: string; name: string; form: string; strength: string | null; unitPriceKobo: number } | null = null;
    if (drugId) {
      drug = await prisma.drug.findFirst({
        where: { id: String(drugId), isActive: true },
        select: { id: true, name: true, form: true, strength: true, unitPriceKobo: true },
      });
      if (!drug) throw new ApiError(404, 'That drug is not in the active formulary.');
    }

    const quantity = req.body.quantity === undefined ? 1 : parseQuantity(req.body.quantity);

    let visitId: string | null = null;
    if (req.body.visitId) {
      const visit = await prisma.visit.findUnique({ where: { id: String(req.body.visitId) } });
      if (!visit) throw new ApiError(404, 'Visit not found.');
      if (visit.patientId !== patient.id) throw new ApiError(400, 'Visit does not belong to this patient.');
      if (visit.doctorId && visit.doctorId !== req.user!.userId) {
        throw new ApiError(403, 'This visit is assigned to another doctor.');
      }
      visitId = visit.id;
    } else {
      // Bind to the doctor's current visit for this patient so the prescription can be sent to the pharmacy.
      const activeVisit = await prisma.visit.findFirst({
        where: {
          patientId: patient.id,
          doctorId: req.user!.userId,
          status: { in: ['ASSIGNED', 'IN_CONSULTATION', 'AWAITING_REVIEW', 'AWAITING_PHARMACY'] },
        },
        orderBy: { checkedInAt: 'desc' },
      });
      visitId = activeVisit?.id ?? null;
    }

    const prescription = await prisma.prescription.create({
      data: {
        patientProfileId: patient.patientProfile.id,
        doctorProfileId: doctorProfile.id,
        drugId: drug?.id ?? null,
        visitId,
        quantity,
        medicationName: drug ? String(medicationName || '').trim() || drug.name : requireString(medicationName, 'Medication name'),
        dosage: drug
          ? String(dosage || '').trim() || [drug.strength, drug.form.toLowerCase()].filter(Boolean).join(' ')
          : requireString(dosage, 'Dosage'),
        frequency: requireString(frequency, 'Frequency'),
        startDate: parseOptionalDate(req.body.startDate, 'startDate') || new Date(),
        endDate: parseOptionalDate(req.body.endDate, 'endDate') || null,
        instructions: instructions ? String(instructions) : null,
        isActive: isActive === undefined ? true : Boolean(isActive),
      },
      include: prescriptionInclude,
    });

    await logActivity(req.user!.userId, 'PRESCRIPTION_CREATED', 'prescriptions', prescription.id, { patientId: patient.id, medicationName: prescription.medicationName }, req);
    res.status(201).json({ success: true, message: 'Prescription created successfully.', data: { prescription: shapePrescription(prescription) } });
  } catch (error) {
    next(error);
  }
});

// POST /api/prescriptions/:id/send-to-pharmacy — raise the medication charge and queue it for the dispensary
router.post('/:id/send-to-pharmacy', doctorOnly, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const existing = await prisma.prescription.findUnique({
      where: { id: req.params.id },
      include: { dispense: { select: { id: true } }, drug: true, patientProfile: { select: { userId: true } } },
    });
    if (!existing) throw new ApiError(404, 'Prescription not found.');
    const doctorProfile = await requireDoctorProfile(req.user!.userId);
    if (existing.doctorProfileId !== doctorProfile.id) {
      throw new ApiError(403, 'You can only send prescriptions you issued.');
    }
    if (!existing.isActive) throw new ApiError(409, 'This prescription has been discontinued.');
    if (existing.dispense) throw new ApiError(409, 'This prescription has already been sent to the pharmacy.');

    const patient = await resolvePatientUser(existing.patientProfile.userId);
    let unitPriceKobo: number;
    if (existing.drug) {
      unitPriceKobo = existing.drug.unitPriceKobo;
    } else {
      const raw = req.body?.unitPriceKobo;
      if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0 || raw > 100_000_000) {
        throw new ApiError(400, 'This prescription is not linked to a formulary drug. Choose a drug, or provide its price in kobo (unitPriceKobo).');
      }
      unitPriceKobo = raw;
    }
    if (unitPriceKobo <= 0) {
      throw new ApiError(409, 'This drug has no price in the formulary. Ask the pharmacy to set its price before sending the prescription.');
    }
    const totalKobo = unitPriceKobo * existing.quantity;
    if (totalKobo > 5_000_000_000) throw new ApiError(400, 'Medication charge is too large.');

    const description = `${existing.medicationName} ${existing.dosage} — ${existing.quantity} x ${existing.drug?.form ?? 'unit'}`.slice(0, 160);
    const hmoProvider = patient.patientProfile.hmoProvider ?? null;
    const hmoMemberId = patient.patientProfile.hmoMemberId ?? null;

    const { dispenseId, invoice } = await prisma.$transaction(async (tx) => {
      const charge = await addPharmacyCharge(tx, {
        patientId: patient.id,
        visitId: existing.visitId,
        issuedById: req.user!.userId,
        description,
        quantity: existing.quantity,
        unitPriceKobo,
        hmoProvider,
        hmoMemberId,
      });
      const created = await tx.prescriptionDispense.create({
        data: {
          prescriptionId: existing.id,
          visitId: existing.visitId,
          patientProfileId: existing.patientProfileId,
          invoiceId: charge.invoiceId,
          quantity: existing.quantity,
          status: 'PENDING',
        },
        select: { id: true },
      });
      await tx.prescription.update({ where: { id: existing.id }, data: { sentToPharmacyAt: new Date() } });
      const invoiceRow = await tx.invoice.findUniqueOrThrow({
        where: { id: charge.invoiceId },
        select: {
          id: true,
          invoiceNumber: true,
          status: true,
          isHmo: true,
          claimStatus: true,
          totalKobo: true,
          amountPaidKobo: true,
          claimApprovedAmountKobo: true,
        },
      });
      return { dispenseId: created.id, invoice: invoiceRow };
    });

    const patientName = `${patient.firstName} ${patient.lastName}`.trim();
    await logActivity(req.user!.userId, 'PRESCRIPTION_SENT_TO_PHARMACY', 'prescriptions', existing.id, {
      dispenseId,
      invoiceId: invoice.id,
      totalKobo,
    }, req);

    await notifyPharmacyPrescriptionSent({
      dispenseId,
      patientName,
      medicationName: existing.medicationName,
      quantity: existing.quantity,
    });
    const gate = pharmacyPaymentGate(invoice);
    if (!invoice.isHmo && !gate.cleared) {
      const balance = Math.max(invoice.totalKobo - invoice.amountPaidKobo, 0);
      await notifyPharmacyPaymentRequired({
        patientUserId: patient.id,
        invoiceId: invoice.id,
        medicationName: existing.medicationName,
        amountLabel: formatNaira(balance),
      });
    }

    res.status(201).json({
      success: true,
      message: invoice.isHmo
        ? 'Sent to the pharmacy. The HMO claim must be approved before the drugs can be collected.'
        : 'Sent to the pharmacy. The medication is dispensed once payment is confirmed.',
      data: {
        dispense: {
          id: dispenseId,
          status: 'PENDING',
          quantity: existing.quantity,
          quantityDispensed: 0,
          invoiceId: invoice.id,
          paymentCleared: gate.cleared,
          paymentReason: gate.reason,
          invoiceStatus: invoice.status,
          invoiceNumber: invoice.invoiceNumber,
        },
      },
    });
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
    if (req.body.quantity !== undefined) {
      if (existing.sentToPharmacyAt) throw new ApiError(409, 'The quantity cannot change after the prescription has been sent to the pharmacy.');
      data.quantity = parseQuantity(req.body.quantity);
    }
    if (Object.keys(data).length === 0) throw new ApiError(400, 'No changes were provided.');

    const prescription = await prisma.prescription.update({ where: { id: existing.id }, data, include: prescriptionInclude });
    await logActivity(req.user!.userId, 'PRESCRIPTION_UPDATED', 'prescriptions', prescription.id, { isActive: prescription.isActive }, req);
    res.json({ success: true, message: 'Prescription updated.', data: { prescription: shapePrescription(prescription) } });
  } catch (error) {
    next(error);
  }
});

export default router;
