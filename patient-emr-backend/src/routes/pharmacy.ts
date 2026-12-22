import { Router, Request, Response, NextFunction } from 'express';
import { Prisma } from '@prisma/client';
import prisma from '../lib/prisma';
import { authenticate, authorize } from '../middleware/auth';
import { logActivity } from '../middleware/activityLogger';
import { ApiError } from '../middleware/errorHandler';
import { DRUG_FORMS, MAX_PRICE_KOBO, pharmacyPaymentGate } from '../utils/pharmacy';
import { notifyMedicationDispensed } from '../utils/notifications';
import { requireFeature } from '../utils/subscription';

const router = Router();
router.use(authenticate);
router.use(requireFeature('pharmacy'));

const pharmacyStaff = authorize('PHARMACIST', 'ADMIN');
const WAT_OFFSET_MS = 3_600_000;
const EXPIRY_ALERT_DAYS = 30;
const MAX_STOCK_UNITS = 1_000_000;
const MAX_DISPENSE_UNITS = 1000;

function startOfDayWAT(now = new Date()): Date {
  const wat = now.getTime() + WAT_OFFSET_MS;
  return new Date(Math.floor(wat / 86_400_000) * 86_400_000 - WAT_OFFSET_MS);
}

const isInt = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value);

const dispenseInclude = {
  prescription: {
    select: {
      id: true,
      medicationName: true,
      dosage: true,
      frequency: true,
      instructions: true,
      quantity: true,
      drugId: true,
      createdAt: true,
      doctorProfile: { select: { user: { select: { id: true, firstName: true, lastName: true } } } },
    },
  },
  items: { orderBy: { createdAt: 'asc' } },
  invoice: {
    select: {
      id: true,
      invoiceNumber: true,
      status: true,
      isHmo: true,
      hmoProvider: true,
      claimStatus: true,
      totalKobo: true,
      amountPaidKobo: true,
      claimApprovedAmountKobo: true,
    },
  },
} satisfies Prisma.PrescriptionDispenseInclude;

type DispenseWithRelations = Prisma.PrescriptionDispenseGetPayload<{ include: typeof dispenseInclude }>;

const patientSelect = {
  id: true,
  patientId: true,
  hmoProvider: true,
  hmoMemberId: true,
  user: { select: { id: true, firstName: true, lastName: true } },
} satisfies Prisma.PatientProfileSelect;

type PatientBrief = Prisma.PatientProfileGetPayload<{ select: typeof patientSelect }>;

/** Shapes a dispense row for the pharmacy portal: patient, medication, stock and the payment gate. */
function shapeDispense(dispense: DispenseWithRelations, patient: PatientBrief | undefined, stockOnHand: number | null) {
  const gate = pharmacyPaymentGate(dispense.invoice);
  const remaining = Math.max(dispense.quantity - dispense.quantityDispensed, 0);
  return {
    id: dispense.id,
    status: dispense.status,
    quantity: dispense.quantity,
    quantityDispensed: dispense.quantityDispensed,
    remaining,
    visitId: dispense.visitId,
    createdAt: dispense.createdAt,
    dispensedAt: dispense.dispensedAt,
    notes: dispense.notes,
    patient: patient
      ? {
          id: patient.user.id,
          name: `${patient.user.firstName} ${patient.user.lastName}`.trim(),
          patientId: patient.patientId,
          hmoProvider: patient.hmoProvider,
          hmoMember: Boolean(patient.hmoProvider && patient.hmoMemberId),
        }
      : null,
    doctor: dispense.prescription.doctorProfile?.user
      ? `${dispense.prescription.doctorProfile.user.firstName} ${dispense.prescription.doctorProfile.user.lastName}`.trim()
      : null,
    medication: {
      name: dispense.prescription.medicationName,
      dosage: dispense.prescription.dosage,
      frequency: dispense.prescription.frequency,
      instructions: dispense.prescription.instructions,
      formularyItem: Boolean(dispense.prescription.drugId),
    },
    stockOnHand,
    payment: {
      invoiceId: dispense.invoice?.id ?? null,
      invoiceNumber: dispense.invoice?.invoiceNumber ?? null,
      invoiceStatus: dispense.invoice?.status ?? null,
      isHmo: dispense.invoice?.isHmo ?? false,
      claimStatus: dispense.invoice?.claimStatus ?? null,
      cleared: gate.cleared,
      reason: gate.reason,
    },
    items: dispense.items.map((item) => ({
      id: item.id,
      drugName: item.drugName,
      batchId: item.batchId,
      batchNumber: item.batchNumber,
      expiryDate: item.expiryDate,
      quantity: item.quantity,
      unitPriceKobo: item.unitPriceKobo,
      createdAt: item.createdAt,
    })),
  };
}

async function stockByDrug(drugIds: string[]): Promise<Map<string, number>> {
  const ids = drugIds.filter(Boolean);
  if (ids.length === 0) return new Map();
  const batches = await prisma.stockBatch.findMany({
    where: { drugId: { in: ids }, quantityOnHand: { gt: 0 }, expiryDate: { gt: new Date() } },
    select: { drugId: true, quantityOnHand: true },
  });
  const totals = new Map<string, number>();
  for (const batch of batches) totals.set(batch.drugId, (totals.get(batch.drugId) ?? 0) + batch.quantityOnHand);
  return totals;
}

async function shapeMany(dispenses: DispenseWithRelations[]) {
  const profileIds = [...new Set(dispenses.map((d) => d.patientProfileId))];
  const profiles = profileIds.length
    ? await prisma.patientProfile.findMany({ where: { id: { in: profileIds } }, select: patientSelect })
    : [];
  const profileById = new Map(profiles.map((p) => [p.id, p]));
  const stock = await stockByDrug(dispenses.map((d) => d.prescription.drugId ?? ''));
  return dispenses.map((d) =>
    shapeDispense(
      d,
      profileById.get(d.patientProfileId),
      d.prescription.drugId ? stock.get(d.prescription.drugId) ?? 0 : null
    )
  );
}

// GET /api/pharmacy/queue — prescriptions waiting to be dispensed (pending or partly dispensed)
router.get('/queue', pharmacyStaff, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const dispenses = await prisma.prescriptionDispense.findMany({
      where: { status: { in: ['PENDING', 'PARTIAL'] } },
      orderBy: { createdAt: 'asc' },
      take: 200,
      include: dispenseInclude,
    });
    res.json({ success: true, data: { dispenses: await shapeMany(dispenses) } });
  } catch (error) {
    next(error);
  }
});

// GET /api/pharmacy/dispenses/:id — one dispense record with its payment state and items
router.get('/dispenses/:id', pharmacyStaff, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const dispense = await prisma.prescriptionDispense.findUnique({ where: { id: req.params.id }, include: dispenseInclude });
    if (!dispense) throw new ApiError(404, 'Dispense record not found.');
    const [shaped] = await shapeMany([dispense]);
    res.json({ success: true, data: { dispense: shaped } });
  } catch (error) {
    next(error);
  }
});

// POST /api/pharmacy/dispenses/:id/dispense — hand out medication (full or partial), FEFO from stock batches
// Payment rule: medications are paid for before dispensing, except HMO patients once the HMO approves the claim.
router.post('/dispenses/:id/dispense', pharmacyStaff, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const notes = req.body?.notes === undefined || req.body?.notes === null ? undefined : String(req.body.notes).trim().slice(0, 500);
    if (notes !== undefined && notes.length === 0) throw new ApiError(400, 'Notes cannot be blank.');

    const result = await prisma.$transaction(async (tx) => {
      const current = await tx.prescriptionDispense.findUnique({
        where: { id: req.params.id },
        include: {
          invoice: {
            select: {
              id: true,
              status: true,
              isHmo: true,
              claimStatus: true,
              totalKobo: true,
              amountPaidKobo: true,
              claimApprovedAmountKobo: true,
            },
          },
          prescription: {
            include: {
              drug: true,
              doctorProfile: { select: { user: { select: { id: true } } } },
            },
          },
        },
      });
      if (!current) throw new ApiError(404, 'Dispense record not found.');
      if (current.status === 'DISPENSED') throw new ApiError(409, 'This prescription has already been fully dispensed.');
      if (current.status === 'CANCELLED') throw new ApiError(409, 'This dispense was cancelled.');
      const remaining = current.quantity - current.quantityDispensed;
      if (remaining <= 0) throw new ApiError(409, 'This prescription has already been fully dispensed.');

      const gate = pharmacyPaymentGate(current.invoice);
      if (!gate.cleared) throw new ApiError(402, gate.reason ?? 'Payment is required before dispensing.', { code: 'PAYMENT_REQUIRED' });

      const take = req.body?.quantity === undefined ? remaining : req.body.quantity;
      if (!isInt(take) || take < 1 || take > MAX_DISPENSE_UNITS) {
        throw new ApiError(400, `Quantity to dispense must be a whole number between 1 and ${MAX_DISPENSE_UNITS}.`);
      }
      if (take > remaining) throw new ApiError(400, `Only ${remaining} unit(s) remain to be dispensed.`);

      const prescription = current.prescription;
      const now = new Date();
      let visitCompleted = false;

      // Re-read inside the transaction so two pharmacists cannot both take the last unit.
      const fresh = await tx.prescriptionDispense.findUniqueOrThrow({
        where: { id: current.id },
        select: { status: true, quantityDispensed: true },
      });
      if (fresh.quantityDispensed !== current.quantityDispensed || fresh.status !== current.status) {
        throw new ApiError(409, 'This dispense was just updated by someone else. Refresh and try again.');
      }

      const items: Prisma.DispenseItemCreateManyInput[] = [];
      if (prescription.drugId && prescription.drug) {
        // Earliest expiry first: expired batches are never handed out.
        const batches = await tx.stockBatch.findMany({
          where: { drugId: prescription.drugId, quantityOnHand: { gt: 0 }, expiryDate: { gt: now } },
          orderBy: [{ expiryDate: 'asc' }, { receivedAt: 'asc' }],
        });
        const available = batches.reduce((sum, batch) => sum + batch.quantityOnHand, 0);
        if (available < take) {
          throw new ApiError(409, `Insufficient stock: ${prescription.medicationName} has ${available} in-date unit(s) available, ${take} needed. Receive new stock first.`, { code: 'INSUFFICIENT_STOCK' });
        }
        let left = take;
        for (const batch of batches) {
          if (left === 0) break;
          const fromBatch = Math.min(left, batch.quantityOnHand);
          const cut = await tx.stockBatch.updateMany({
            where: { id: batch.id, quantityOnHand: { gte: fromBatch } },
            data: { quantityOnHand: { decrement: fromBatch } },
          });
          if (cut.count === 0) throw new ApiError(409, 'Stock changed while dispensing. Refresh and try again.');
          items.push({
            dispenseId: current.id,
            drugId: batch.drugId,
            drugName: prescription.medicationName,
            batchId: batch.id,
            batchNumber: batch.batchNumber,
            expiryDate: batch.expiryDate,
            quantity: fromBatch,
            unitPriceKobo: prescription.drug.unitPriceKobo,
          });
          left -= fromBatch;
        }
      } else {
        // Free-text (non-formulary) medication: no stock deduction possible.
        items.push({
          dispenseId: current.id,
          drugId: 'unlisted',
          drugName: prescription.medicationName,
          batchId: null,
          batchNumber: null,
          expiryDate: null,
          quantity: take,
          unitPriceKobo: 0,
        });
      }

      const newDispensed = current.quantityDispensed + take;
      const fullyDispensed = newDispensed >= current.quantity;
      await tx.prescriptionDispense.update({
        where: { id: current.id },
        data: {
          quantityDispensed: newDispensed,
          status: fullyDispensed ? 'DISPENSED' : 'PARTIAL',
          dispensedById: req.user!.userId,
          dispensedAt: now,
          ...(notes !== undefined ? { notes } : {}),
        },
      });
      await tx.dispenseItem.createMany({ data: items });

      if (fullyDispensed && current.visitId) {
        const outstanding = await tx.prescriptionDispense.count({
          where: { visitId: current.visitId, id: { not: current.id }, status: { in: ['PENDING', 'PARTIAL'] } },
        });
        if (outstanding === 0) {
          const completed = await tx.visit.updateMany({
            where: { id: current.visitId, status: 'AWAITING_PHARMACY' },
            data: { status: 'COMPLETED', completedAt: now },
          });
          visitCompleted = completed.count > 0;
        }
      }

      return {
        take,
        visitCompleted,
        fullyDispensed,
        dispenseId: current.id,
        patientProfileId: current.patientProfileId,
        visitId: current.visitId,
        invoiceId: current.invoiceId,
        medicationName: prescription.medicationName,
        doctorUserId: prescription.doctorProfile?.user.id ?? null,
      };
    });

    const patient = await prisma.patientProfile.findUnique({ where: { id: result.patientProfileId }, select: patientSelect });
    const patientName = patient ? `${patient.user.firstName} ${patient.user.lastName}`.trim() : 'Patient';

    await logActivity(req.user!.userId, 'MEDICATION_DISPENSED', 'prescriptions', result.dispenseId, {
      patientProfileId: result.patientProfileId,
      invoiceId: result.invoiceId,
      quantity: result.take,
      fullyDispensed: result.fullyDispensed,
      medicationName: result.medicationName,
    }, req);

    if (patient) {
      await notifyMedicationDispensed({
        patientUserId: patient.user.id,
        patientName,
        doctorUserId: result.doctorUserId,
        medicationName: result.medicationName,
        quantity: result.take,
        visitComplete: result.visitCompleted,
      });
    }

    const updated = await prisma.prescriptionDispense.findUniqueOrThrow({ where: { id: result.dispenseId }, include: dispenseInclude });
    const [shaped] = await shapeMany([updated]);

    res.json({
      success: true,
      message: result.visitCompleted
        ? `${result.medicationName} dispensed. The visit is now complete.`
        : result.fullyDispensed
          ? `${result.medicationName} dispensed.`
          : `${result.take} unit(s) of ${result.medicationName} dispensed. The balance is still pending.`,
      data: { dispense: shaped, visitCompleted: result.visitCompleted },
    });
  } catch (error) {
    next(error);
  }
});

// ---------------------------------------------------------------------------
// Formulary & stock
// ---------------------------------------------------------------------------

function shapeDrug(drug: Prisma.DrugGetPayload<{ include: { batches: true } }>, now = new Date()) {
  const soon = now.getTime() + EXPIRY_ALERT_DAYS * 86_400_000;
  let totalStock = 0;
  let expiredUnits = 0;
  let expiringSoonUnits = 0;
  let inventoryValueKobo = 0;
  const batches = drug.batches
    .map((batch) => {
      const expired = batch.expiryDate.getTime() <= now.getTime();
      const expiringSoon = !expired && batch.expiryDate.getTime() <= soon && batch.quantityOnHand > 0;
      if (expired) expiredUnits += batch.quantityOnHand;
      else if (batch.quantityOnHand > 0) {
        totalStock += batch.quantityOnHand;
        inventoryValueKobo += batch.quantityOnHand * drug.unitPriceKobo;
        if (expiringSoon) expiringSoonUnits += batch.quantityOnHand;
      }
      return { ...batch, expired, expiringSoon };
    })
    .sort((a, b) => a.expiryDate.getTime() - b.expiryDate.getTime());
  return {
    ...drug,
    batches,
    totalStock,
    expiredUnits,
    expiringSoonUnits,
    inventoryValueKobo,
    lowStock: drug.isActive && totalStock <= drug.reorderLevel,
  };
}

const parsePrice = (value: unknown, field: string): number => {
  if (!isInt(value) || value < 0 || value > MAX_PRICE_KOBO) {
    throw new ApiError(400, `${field} must be a whole number of kobo between 0 and ${MAX_PRICE_KOBO}.`);
  }
  return value;
};

const parseReorderLevel = (value: unknown): number => {
  if (!isInt(value) || value < 0 || value > 100_000) throw new ApiError(400, 'Reorder level must be a whole number between 0 and 100000.');
  return value;
};

const parseForm = (value: unknown): string => {
  const form = String(value ?? '').toUpperCase();
  if (!(DRUG_FORMS as readonly string[]).includes(form)) throw new ApiError(400, `Form must be one of: ${DRUG_FORMS.join(', ')}.`);
  return form;
};

const parseExpiry = (value: unknown): Date => {
  const raw = new Date(String(value ?? ''));
  if (Number.isNaN(raw.getTime())) throw new ApiError(400, 'A valid expiry date is required.');
  // Expiry is a calendar date, not a time: store it as midnight West Africa Time so receiving the
  // same batch again (regardless of the time component sent) tops up the same stock row.
  const date = new Date(Math.floor((raw.getTime() + WAT_OFFSET_MS) / 86_400_000) * 86_400_000 - WAT_OFFSET_MS);
  if (date.getTime() <= Date.now()) throw new ApiError(400, 'Expiry date must be in the future. Expired stock cannot be received.');
  if (date.getTime() > Date.now() + 20 * 365 * 86_400_000) throw new ApiError(400, 'Expiry date is too far in the future.');
  return date;
};

// GET /api/pharmacy/inventory — formulary with batches, stock levels and expiry/low-stock flags
router.get('/inventory', pharmacyStaff, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const search = String(req.query.search ?? '').trim();
    const drugs = await prisma.drug.findMany({
      where: search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { genericName: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {},
      orderBy: { name: 'asc' },
      take: 300,
      include: { batches: true },
    });
    const now = new Date();
    const shaped = drugs.map((drug) => shapeDrug(drug, now));
    res.json({
      success: true,
      data: {
        drugs: shaped,
        alerts: {
          lowStock: shaped.filter((d) => d.lowStock).map((d) => ({ id: d.id, name: d.name, totalStock: d.totalStock, reorderLevel: d.reorderLevel })),
          expiringSoon: shaped
            .filter((d) => d.expiringSoonUnits > 0)
            .map((d) => ({ id: d.id, name: d.name, units: d.expiringSoonUnits, earliestExpiry: d.batches.find((b) => b.expiringSoon)?.expiryDate ?? null })),
          expired: shaped
            .filter((d) => d.expiredUnits > 0)
            .map((d) => ({ id: d.id, name: d.name, units: d.expiredUnits })),
        },
      },
    });
  } catch (error) {
    next(error);
  }
});

// POST /api/pharmacy/drugs — add a drug to the formulary
router.post('/drugs', pharmacyStaff, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const name = String(req.body?.name ?? '').trim();
    if (name.length < 2 || name.length > 120) throw new ApiError(400, 'Drug name must be 2 to 120 characters.');
    const genericNameRaw = String(req.body?.genericName ?? '').trim();
    if (genericNameRaw.length > 120) throw new ApiError(400, 'Generic name must be 120 characters or fewer.');
    const strengthRaw = String(req.body?.strength ?? '').trim();
    if (strengthRaw.length > 40) throw new ApiError(400, 'Strength must be 40 characters or fewer.');
    const form = parseForm(req.body?.form ?? 'TABLET');
    const unitPriceKobo = parsePrice(req.body?.unitPriceKobo ?? 0, 'unitPriceKobo');
    const reorderLevel = req.body?.reorderLevel === undefined ? 10 : parseReorderLevel(req.body.reorderLevel);

    const duplicate = await prisma.drug.findFirst({
      where: { name: { equals: name, mode: 'insensitive' }, form, strength: strengthRaw || null },
      select: { id: true },
    });
    if (duplicate) throw new ApiError(409, 'A drug with this name, form and strength already exists in the formulary.');

    const drug = await prisma.drug.create({
      data: {
        name,
        genericName: genericNameRaw || null,
        form,
        strength: strengthRaw || null,
        unitPriceKobo,
        reorderLevel,
      },
      include: { batches: true },
    });
    await logActivity(req.user!.userId, 'DRUG_CREATED', 'pharmacy', drug.id, { name, form, strength: drug.strength, unitPriceKobo }, req);
    res.status(201).json({ success: true, message: 'Drug added to the formulary.', data: { drug: shapeDrug(drug) } });
  } catch (error) {
    next(error);
  }
});

// PATCH /api/pharmacy/drugs/:id — edit price, reorder level or details
router.patch('/drugs/:id', pharmacyStaff, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const existing = await prisma.drug.findUnique({ where: { id: req.params.id } });
    if (!existing) throw new ApiError(404, 'Drug not found.');
    const data: Prisma.DrugUpdateInput = {};
    if (req.body?.name !== undefined) {
      const name = String(req.body.name).trim();
      if (name.length < 2 || name.length > 120) throw new ApiError(400, 'Drug name must be 2 to 120 characters.');
      data.name = name;
    }
    if (req.body?.genericName !== undefined) {
      const genericName = req.body.genericName === null ? '' : String(req.body.genericName).trim();
      if (genericName.length > 120) throw new ApiError(400, 'Generic name must be 120 characters or fewer.');
      data.genericName = genericName || null;
    }
    if (req.body?.strength !== undefined) {
      const strength = req.body.strength === null ? '' : String(req.body.strength).trim();
      if (strength.length > 40) throw new ApiError(400, 'Strength must be 40 characters or fewer.');
      data.strength = strength || null;
    }
    if (req.body?.form !== undefined) data.form = parseForm(req.body.form);
    if (req.body?.unitPriceKobo !== undefined) data.unitPriceKobo = parsePrice(req.body.unitPriceKobo, 'unitPriceKobo');
    if (req.body?.reorderLevel !== undefined) data.reorderLevel = parseReorderLevel(req.body.reorderLevel);
    if (req.body?.isActive !== undefined) data.isActive = Boolean(req.body.isActive);
    if (Object.keys(data).length === 0) throw new ApiError(400, 'No changes were provided.');

    if (data.name !== undefined || data.form !== undefined || data.strength !== undefined) {
      const duplicate = await prisma.drug.findFirst({
        where: {
          id: { not: existing.id },
          name: { equals: (data.name as string) ?? existing.name, mode: 'insensitive' },
          form: (data.form as string) ?? existing.form,
          strength: data.strength !== undefined ? (data.strength as string | null) : existing.strength,
        },
        select: { id: true },
      });
      if (duplicate) throw new ApiError(409, 'A drug with this name, form and strength already exists in the formulary.');
    }

    const drug = await prisma.drug.update({ where: { id: existing.id }, data, include: { batches: true } });
    await logActivity(req.user!.userId, 'DRUG_UPDATED', 'pharmacy', drug.id, {
      changed: Object.keys(data),
      unitPriceKobo: drug.unitPriceKobo,
      reorderLevel: drug.reorderLevel,
      isActive: drug.isActive,
    }, req);
    res.json({ success: true, message: 'Drug updated.', data: { drug: shapeDrug(drug) } });
  } catch (error) {
    next(error);
  }
});

// POST /api/pharmacy/drugs/:id/stock — receive a stock batch
router.post('/drugs/:id/stock', pharmacyStaff, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const drug = await prisma.drug.findUnique({ where: { id: req.params.id } });
    if (!drug) throw new ApiError(404, 'Drug not found.');
    if (!drug.isActive) throw new ApiError(409, 'This drug is inactive. Reactivate it before receiving stock.');

    const batchNumber = String(req.body?.batchNumber ?? '').trim();
    if (batchNumber.length < 1 || batchNumber.length > 60) throw new ApiError(400, 'Batch number must be 1 to 60 characters.');
    const quantity = req.body?.quantity;
    if (!isInt(quantity) || quantity < 1 || quantity > MAX_STOCK_UNITS) {
      throw new ApiError(400, `Quantity must be a whole number between 1 and ${MAX_STOCK_UNITS}.`);
    }
    const expiryDate = parseExpiry(req.body?.expiryDate);

    const batch = await prisma.$transaction(async (tx) => {
      // Same batch number + same expiry = the same physical batch; top it up rather than duplicating.
      const open = await tx.stockBatch.findFirst({
        where: { drugId: drug.id, batchNumber: { equals: batchNumber, mode: 'insensitive' }, expiryDate, quantityOnHand: { gt: 0 } },
      });
      if (open) {
        return tx.stockBatch.update({
          where: { id: open.id },
          data: { quantityOnHand: { increment: quantity }, quantityReceived: { increment: quantity }, receivedById: req.user!.userId, receivedAt: new Date() },
        });
      }
      return tx.stockBatch.create({
        data: { drugId: drug.id, batchNumber, expiryDate, quantityReceived: quantity, quantityOnHand: quantity, receivedById: req.user!.userId },
      });
    });

    await logActivity(req.user!.userId, 'STOCK_RECEIVED', 'pharmacy', drug.id, { batchId: batch.id, batchNumber: batch.batchNumber, quantity, expiryDate: expiryDate.toISOString() }, req);
    const refreshed = await prisma.drug.findUniqueOrThrow({ where: { id: drug.id }, include: { batches: true } });
    res.status(201).json({ success: true, message: `Received ${quantity} unit(s) of ${drug.name}.`, data: { drug: shapeDrug(refreshed) } });
  } catch (error) {
    next(error);
  }
});

// GET /api/pharmacy/reports — stock alerts, dispensing activity and pharmacy revenue for the dashboard
router.get('/reports', pharmacyStaff, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const now = new Date();
    const dayStart = startOfDayWAT(now);
    const monthStart = new Date(dayStart);
    monthStart.setDate(monthStart.getDate() - 29);

    const drugs = await prisma.drug.findMany({ where: { isActive: true }, include: { batches: true } });
    const shaped = drugs.map((drug) => shapeDrug(drug, now));

    const [pendingCount, dispensedToday, dispensedMonth, revenueToday, revenueMonth, topDispensed, recentDispenses] = await Promise.all([
      prisma.prescriptionDispense.count({ where: { status: { in: ['PENDING', 'PARTIAL'] } } }),
      prisma.dispenseItem.aggregate({ where: { createdAt: { gte: dayStart } }, _sum: { quantity: true } }),
      prisma.dispenseItem.aggregate({ where: { createdAt: { gte: monthStart } }, _sum: { quantity: true } }),
      prisma.payment.aggregate({
        where: { receivedAt: { gte: dayStart }, invoice: { pharmacyVisitId: { not: null } } },
        _sum: { amountKobo: true },
      }),
      prisma.payment.aggregate({
        where: { receivedAt: { gte: monthStart }, invoice: { pharmacyVisitId: { not: null } } },
        _sum: { amountKobo: true },
      }),
      prisma.dispenseItem.groupBy({
        by: ['drugName'],
        where: { createdAt: { gte: monthStart } },
        _sum: { quantity: true },
        orderBy: { _sum: { quantity: 'desc' } },
        take: 5,
      }),
      prisma.prescriptionDispense.findMany({
        where: { status: { in: ['DISPENSED', 'PARTIAL'] } },
        orderBy: { dispensedAt: 'desc' },
        take: 8,
        include: {
          prescription: { select: { medicationName: true, dosage: true } },
        },
      }),
    ]);

    const recentProfileIds = [...new Set(recentDispenses.map((d) => d.patientProfileId))];
    const recentProfiles = recentProfileIds.length
      ? await prisma.patientProfile.findMany({ where: { id: { in: recentProfileIds } }, select: { id: true, patientId: true, user: { select: { firstName: true, lastName: true } } } })
      : [];
    const recentProfileById = new Map(recentProfiles.map((p) => [p.id, p]));

    res.json({
      success: true,
      data: {
        generatedAt: now.toISOString(),
        stock: {
          formularyCount: shaped.length,
          totalUnits: shaped.reduce((sum, d) => sum + d.totalStock, 0),
          inventoryValueKobo: shaped.reduce((sum, d) => sum + d.inventoryValueKobo, 0),
          lowStock: shaped.filter((d) => d.lowStock).map((d) => ({ id: d.id, name: d.name, totalStock: d.totalStock, reorderLevel: d.reorderLevel })),
          expiringSoon: shaped.filter((d) => d.expiringSoonUnits > 0).map((d) => ({ id: d.id, name: d.name, units: d.expiringSoonUnits, earliestExpiry: d.batches.find((b) => b.expiringSoon)?.expiryDate ?? null })),
          expired: shaped.filter((d) => d.expiredUnits > 0).map((d) => ({ id: d.id, name: d.name, units: d.expiredUnits })),
        },
        activity: {
          pendingDispenses: pendingCount,
          unitsDispensedToday: dispensedToday._sum.quantity ?? 0,
          unitsDispensed30Days: dispensedMonth._sum.quantity ?? 0,
          topDispensed: topDispensed.map((row) => ({ drugName: row.drugName, quantity: row._sum.quantity ?? 0 })),
        },
        finance: {
          revenueTodayKobo: revenueToday._sum.amountKobo ?? 0,
          revenue30DaysKobo: revenueMonth._sum.amountKobo ?? 0,
        },
        recentDispenses: recentDispenses.map((d) => {
          const profile = recentProfileById.get(d.patientProfileId);
          return {
            id: d.id,
            status: d.status,
            quantity: d.quantity,
            quantityDispensed: d.quantityDispensed,
            dispensedAt: d.dispensedAt,
            medicationName: d.prescription.medicationName,
            dosage: d.prescription.dosage,
            patientName: profile ? `${profile.user.firstName} ${profile.user.lastName}`.trim() : 'Patient',
            patientId: profile?.patientId ?? null,
          };
        }),
      },
    });
  } catch (error) {
    next(error);
  }
});

export default router;
