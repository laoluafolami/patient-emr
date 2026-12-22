import { Router, Request, Response, NextFunction } from 'express';
import { Prisma, UserRole } from '@prisma/client';
import prisma from '../lib/prisma';
import { authenticate, authorize } from '../middleware/auth';
import { logActivity } from '../middleware/activityLogger';
import { ApiError } from '../middleware/errorHandler';
import { currentOrganisationId } from '../lib/tenant';
import { loadSettings } from '../utils/settings';
import { requireFeature } from '../utils/subscription';

/**
 * Billing for Nigerian clinics. Every amount is an integer number of kobo
 * (1 naira = 100 kobo) so totals are exact — the frontend formats ₦.
 * Invoices are scoped to the caller's organisation by the tenant-aware Prisma client.
 */

const router = Router();
router.use(authenticate);

const ACCOUNTS_LEVEL = authorize(UserRole.ADMIN, UserRole.ACCOUNTS);

/**
 * Billing is owned by the Accounts department. Front desk and doctors are locked out unless an
 * admin enables them under Settings → Billing Visibility. Front desk may then raise invoices and
 * collect payments; accounts (and admin) can always do both.
 */
const frontDeskBillingAllowed = async (): Promise<boolean> => {
  try {
    return (await loadSettings()).allowFrontDeskBillingView;
  } catch {
    return false;
  }
};

const canReadBilling = async (role: UserRole): Promise<boolean> => {
  if (role === UserRole.ADMIN || role === UserRole.ACCOUNTS) return true;
  if (role === UserRole.FRONT_DESK) return frontDeskBillingAllowed();
  if (role === UserRole.DOCTOR) {
    try {
      return (await loadSettings()).allowDoctorBillingView;
    } catch {
      return false;
    }
  }
  return false;
};

const BILLING_READ = async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
  if (req.user && (await canReadBilling(req.user.role))) return next();
  next(new ApiError(403, 'You do not have permission to access this resource.'));
};

// Same as BILLING_READ, plus patients (scoped to their own invoices inside each handler).
const BILLING_READ_SELF = async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
  if (req.user && (req.user.role === UserRole.PATIENT || (await canReadBilling(req.user.role)))) return next();
  next(new ApiError(403, 'You do not have permission to access this resource.'));
};

// Raising invoices and recording payments: accounts always, front desk only when the setting is on.
const BILLING_WRITE = async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
  const role = req.user?.role;
  if (role === UserRole.ADMIN || role === UserRole.ACCOUNTS) return next();
  if (role === UserRole.FRONT_DESK && (await frontDeskBillingAllowed())) return next();
  next(new ApiError(403, 'You do not have permission to access this resource.'));
};

// Paystack payment links: patients pay their own invoice; staff need billing access.
const BILLING_PAY_LINK = async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
  const role = req.user?.role;
  if (role === UserRole.ADMIN || role === UserRole.ACCOUNTS || role === UserRole.PATIENT) return next();
  if (role === UserRole.FRONT_DESK && (await frontDeskBillingAllowed())) return next();
  next(new ApiError(403, 'You do not have permission to access this resource.'));
};

const ITEM_CATEGORIES = new Set(['CONSULTATION', 'LAB', 'MEDICATION', 'PROCEDURE', 'OTHER']);
const PAYMENT_METHODS = new Set(['CASH', 'TRANSFER', 'CARD', 'PAYSTACK', 'HMO']);
const REFERENCE_REQUIRED = new Set(['TRANSFER', 'CARD', 'PAYSTACK']);

const MAX_ITEM_KOBO = 100_000_000; // ₦1,000,000 per unit
const MAX_INVOICE_KOBO = 5_000_000_000; // ₦50,000,000 per invoice
const WAT_OFFSET_MS = 3_600_000; // Africa/Lagos is UTC+1 all year

const isInt = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value);

/** Start of the current day in West Africa Time (UTC+1). */
function startOfDayWAT(now = new Date()): Date {
  const wat = now.getTime() + WAT_OFFSET_MS;
  return new Date(Math.floor(wat / 86_400_000) * 86_400_000 - WAT_OFFSET_MS);
}

function parsePagination(query: Request['query'], defaultLimit = 25, maxLimit = 100) {
  const limit = Math.min(Math.max(Number.parseInt(String(query.limit ?? ''), 10) || defaultLimit, 1), maxLimit);
  const offset = Math.max(Number.parseInt(String(query.offset ?? ''), 10) || 0, 0);
  return { limit, offset };
}

const invoiceInclude = {
  patient: { select: { id: true, firstName: true, lastName: true, email: true, patientProfile: { select: { patientId: true, hmoProvider: true, hmoMemberId: true } } } },
  issuedBy: { select: { id: true, firstName: true, lastName: true } },
  items: { orderBy: { id: 'asc' } },
  payments: {
    orderBy: { receivedAt: 'desc' },
    include: { receivedBy: { select: { id: true, firstName: true, lastName: true } } },
  },
} satisfies Prisma.InvoiceInclude;

type InvoiceWithRelations = Prisma.InvoiceGetPayload<{ include: typeof invoiceInclude }>;

function shapeInvoice(invoice: InvoiceWithRelations) {
  return {
    id: invoice.id,
    invoiceNumber: invoice.invoiceNumber,
    status: invoice.status,
    currency: invoice.currency,
    subtotalKobo: invoice.subtotalKobo,
    discountKobo: invoice.discountKobo,
    totalKobo: invoice.totalKobo,
    amountPaidKobo: invoice.amountPaidKobo,
    balanceKobo: Math.max(invoice.totalKobo - invoice.amountPaidKobo, 0),
    notes: invoice.notes,
    issuedAt: invoice.issuedAt,
    voidedAt: invoice.voidedAt,
    voidReason: invoice.voidReason,
    isHmo: invoice.isHmo,
    hmoProvider: invoice.hmoProvider,
    hmoMemberId: invoice.hmoMemberId,
    claimStatus: invoice.claimStatus,
    claimNumber: invoice.claimNumber,
    claimSubmittedAt: invoice.claimSubmittedAt,
    claimApprovedAmountKobo: invoice.claimApprovedAmountKobo,
    claimNote: invoice.claimNote,
    visitId: invoice.visitId,
    pharmacyVisitId: invoice.pharmacyVisitId ?? null,
    patient: {
      id: invoice.patient.id,
      name: `${invoice.patient.firstName} ${invoice.patient.lastName}`.trim(),
      patientId: invoice.patient.patientProfile?.patientId ?? null,
      email: invoice.patient.email,
      hmoProvider: invoice.patient.patientProfile?.hmoProvider ?? null,
      hmoMemberId: invoice.patient.patientProfile?.hmoMemberId ?? null,
    },
    issuedBy: invoice.issuedBy,
    items: invoice.items.map((item) => ({
      id: item.id,
      description: item.description,
      category: item.category,
      quantity: item.quantity,
      unitPriceKobo: item.unitPriceKobo,
      totalKobo: item.totalKobo,
    })),
    payments: invoice.payments.map((payment) => ({
      id: payment.id,
      amountKobo: payment.amountKobo,
      method: payment.method,
      reference: payment.reference,
      notes: payment.notes,
      receivedAt: payment.receivedAt,
      receivedBy: payment.receivedBy
        ? `${payment.receivedBy.firstName} ${payment.receivedBy.lastName}`.trim()
        : 'Paystack',
    })),
  };
}

// ---------------------------------------------------------------- summary

router.get('/summary', BILLING_READ, async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const openWhere: Prisma.InvoiceWhereInput = { status: { in: ['ISSUED', 'PARTIALLY_PAID'] } };
    const [openInvoices, invoiced, todayPayments, recentPayments, claimPending, claimsToSettle] = await Promise.all([
      prisma.invoice.findMany({ where: openWhere, select: { totalKobo: true, amountPaidKobo: true } }),
      prisma.invoice.aggregate({ where: { status: { not: 'VOID' } }, _sum: { totalKobo: true } }),
      prisma.payment.aggregate({ where: { receivedAt: { gte: startOfDayWAT() } }, _sum: { amountKobo: true }, _count: true }),
      prisma.payment.findMany({
        orderBy: { receivedAt: 'desc' },
        take: 6,
        include: {
          receivedBy: { select: { firstName: true, lastName: true } },
          invoice: { select: { invoiceNumber: true, patient: { select: { firstName: true, lastName: true } } } },
        },
      }),
      prisma.invoice.count({ where: { claimStatus: { in: ['PENDING', 'SUBMITTED'] } } }),
      prisma.invoice.aggregate({ where: { claimStatus: 'APPROVED' }, _sum: { claimApprovedAmountKobo: true }, _count: true }),
    ]);

    const outstandingKobo = openInvoices.reduce((sum, inv) => sum + Math.max(inv.totalKobo - inv.amountPaidKobo, 0), 0);
    const unpaidCount = openInvoices.filter((inv) => inv.amountPaidKobo === 0).length;

    res.json({
      success: true,
      data: {
        summary: {
          totalInvoicedKobo: invoiced._sum.totalKobo ?? 0,
          outstandingKobo,
          openInvoiceCount: openInvoices.length,
          unpaidInvoiceCount: unpaidCount,
          todayCollectedKobo: todayPayments._sum.amountKobo ?? 0,
          todayPaymentCount: todayPayments._count,
          hmoClaimsPending: claimPending,
          hmoApprovedPendingSettlement: claimsToSettle._count,
          hmoApprovedAmountKobo: claimsToSettle._sum.claimApprovedAmountKobo ?? 0,
          recentPayments: recentPayments.map((p) => ({
            id: p.id,
            amountKobo: p.amountKobo,
            method: p.method,
            receivedAt: p.receivedAt,
            invoiceNumber: p.invoice.invoiceNumber,
            patientName: `${p.invoice.patient.firstName} ${p.invoice.patient.lastName}`.trim(),
          })),
        },
      },
    });
  } catch (error) {
    next(error);
  }
});

// ---------------------------------------------------------------- list

router.get('/invoices', BILLING_READ_SELF, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { limit, offset } = parsePagination(req.query);
    const status = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : '';
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const patientId = typeof req.query.patientId === 'string' ? req.query.patientId : '';

    const where: Prisma.InvoiceWhereInput = {};
    if (status && status !== 'ALL') {
      if (!['DRAFT', 'ISSUED', 'PARTIALLY_PAID', 'PAID', 'VOID'].includes(status)) {
        throw new ApiError(400, 'Unknown invoice status filter.');
      }
      where.status = status as Prisma.EnumInvoiceStatusFilter;
    }
    if (req.user!.role === 'PATIENT') where.patientId = req.user!.userId;
    else if (patientId) where.patientId = patientId;
    if (search) {
      where.OR = [
        { invoiceNumber: { contains: search, mode: 'insensitive' } },
        { hmoProvider: { contains: search, mode: 'insensitive' } },
        { patient: { firstName: { contains: search, mode: 'insensitive' } } },
        { patient: { lastName: { contains: search, mode: 'insensitive' } } },
        { patient: { patientProfile: { is: { patientId: { contains: search, mode: 'insensitive' } } } } },
      ];
    }

    const [total, invoices] = await Promise.all([
      prisma.invoice.count({ where }),
      prisma.invoice.findMany({
        where,
        orderBy: { issuedAt: 'desc' },
        skip: offset,
        take: limit,
        include: invoiceInclude,
      }),
    ]);

    res.json({ success: true, data: { invoices: invoices.map(shapeInvoice), total, limit, offset } });
  } catch (error) {
    next(error);
  }
});

// ---------------------------------------------------------------- create

router.post('/invoices', BILLING_WRITE, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = req.body ?? {};
    const patientId = typeof body.patientId === 'string' ? body.patientId : '';
    if (!patientId) throw new ApiError(400, 'Select a patient for this invoice.');

    const patient = await prisma.user.findFirst({
      where: { id: patientId, role: 'PATIENT' },
      select: { id: true, firstName: true, lastName: true },
    });
    if (!patient) throw new ApiError(404, 'Patient not found.');

    let visitId: string | null = null;
    if (body.visitId) {
      if (typeof body.visitId !== 'string') throw new ApiError(400, 'Invalid visit.');
      const visit = await prisma.visit.findFirst({ where: { id: body.visitId, patientId }, select: { id: true } });
      if (!visit) throw new ApiError(404, 'Visit not found for this patient.');
      visitId = visit.id;
    }

    const rawItems = Array.isArray(body.items) ? body.items : [];
    if (rawItems.length === 0) throw new ApiError(400, 'Add at least one charge to the invoice.');
    if (rawItems.length > 50) throw new ApiError(400, 'An invoice can hold at most 50 charges.');

    const items: Array<{ description: string; category: string; quantity: number; unitPriceKobo: number; totalKobo: number }> = rawItems.map((raw: any, index: number) => {
      const label = `Charge ${index + 1}`;
      const description = typeof raw?.description === 'string' ? raw.description.trim() : '';
      if (description.length < 2 || description.length > 160) {
        throw new ApiError(400, `${label}: description must be between 2 and 160 characters.`);
      }
      const category = typeof raw?.category === 'string' ? raw.category.toUpperCase() : 'CONSULTATION';
      if (!ITEM_CATEGORIES.has(category)) throw new ApiError(400, `${label}: unknown charge category.`);
      const quantity = raw?.quantity ?? 1;
      if (!isInt(quantity) || quantity < 1 || quantity > 100) {
        throw new ApiError(400, `${label}: quantity must be a whole number between 1 and 100.`);
      }
      const unitPriceKobo = raw?.unitPriceKobo;
      if (!isInt(unitPriceKobo) || unitPriceKobo < 0 || unitPriceKobo > MAX_ITEM_KOBO) {
        throw new ApiError(400, `${label}: unit price must be a whole number of kobo between 0 and ${MAX_ITEM_KOBO}.`);
      }
      return { description, category, quantity, unitPriceKobo, totalKobo: quantity * unitPriceKobo };
    });

    const subtotalKobo = items.reduce((sum, item) => sum + item.totalKobo, 0);
    if (subtotalKobo > MAX_INVOICE_KOBO) throw new ApiError(400, 'Invoice total is too large.');
    const discountKobo = body.discountKobo ?? 0;
    if (!isInt(discountKobo) || discountKobo < 0 || discountKobo > subtotalKobo) {
      throw new ApiError(400, 'Discount must be a whole number of kobo between 0 and the subtotal.');
    }
    const totalKobo = subtotalKobo - discountKobo;
    if (totalKobo <= 0) throw new ApiError(400, 'Invoice total must be greater than zero.');

    const isHmo = body.isHmo === true;
    const hmoProviderInput = typeof body.hmoProvider === 'string' ? body.hmoProvider.trim() : '';
    const hmoMemberInput = typeof body.hmoMemberId === 'string' ? body.hmoMemberId.trim() : '';
    if (isHmo) {
      if (hmoProviderInput.length < 2 || hmoProviderInput.length > 120) {
        throw new ApiError(400, 'Enter the HMO provider for this claim.');
      }
      if (hmoMemberInput.length > 60) throw new ApiError(400, 'HMO member ID is too long.');
    }
    const hmoProvider: string | null = isHmo ? hmoProviderInput : null;
    const hmoMemberId: string | null = isHmo ? hmoMemberInput : null;
    const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : null;

    const invoice = await prisma.$transaction(async (tx) => {
      const seqRows = await tx.$queryRaw<Array<{ nextval: bigint }>>`SELECT nextval('invoice_number_seq') AS nextval`;
      const invoiceNumber = `INV-${String(Number(seqRows[0]?.nextval ?? 0)).padStart(5, '0')}`;
      return tx.invoice.create({
        data: {
          invoiceNumber,
          patientId: patient.id,
          visitId,
          issuedById: req.user!.userId,
          subtotalKobo,
          discountKobo,
          totalKobo,
          notes: notes || null,
          isHmo,
          hmoProvider,
          hmoMemberId: hmoMemberId || null,
          claimStatus: isHmo ? 'PENDING' : 'NONE',
          items: { create: items },
        },
        include: invoiceInclude,
      });
    });

    await logActivity(req.user!.userId, 'INVOICE_ISSUED', 'invoices', invoice.id, {
      invoiceNumber: invoice.invoiceNumber,
      patientId: patient.id,
      totalKobo,
      isHmo,
    }, req);

    res.status(201).json({ success: true, data: { invoice: shapeInvoice(invoice) } });
  } catch (error) {
    next(error);
  }
});

// ---------------------------------------------------------------- detail

router.get('/invoices/:id', BILLING_READ_SELF, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const invoice = await prisma.invoice.findUnique({ where: { id: req.params.id }, include: invoiceInclude });
    if (!invoice || (req.user!.role === 'PATIENT' && invoice.patientId !== req.user!.userId)) {
      throw new ApiError(404, 'Invoice not found.');
    }
    res.json({ success: true, data: { invoice: shapeInvoice(invoice) } });
  } catch (error) {
    next(error);
  }
});

// ---------------------------------------------------------------- payments

interface PaymentInput {
  amountKobo: number;
  method: 'CASH' | 'TRANSFER' | 'CARD' | 'PAYSTACK' | 'HMO';
  reference: string | null;
  notes: string | null;
  idempotencyKey: string | null;
  receivedById: string | null;
}

function parsePaymentInput(body: any, headers: Request['headers'], requireReference = true): PaymentInput {
  const method = typeof body?.method === 'string' ? body.method.toUpperCase() : '';
  if (!PAYMENT_METHODS.has(method)) throw new ApiError(400, 'Choose a valid payment method.');
  const amountKobo = body?.amountKobo;
  if (!isInt(amountKobo) || amountKobo <= 0 || amountKobo > MAX_INVOICE_KOBO) {
    throw new ApiError(400, 'Payment amount must be a whole number of kobo greater than zero.');
  }
  const reference = typeof body?.reference === 'string' && body.reference.trim() ? body.reference.trim().slice(0, 120) : null;
  if (requireReference && REFERENCE_REQUIRED.has(method) && !reference) {
    throw new ApiError(400, `A payment reference is required for ${method.toLowerCase()} payments.`);
  }
  const rawKey = headers['idempotency-key'];
  const idempotencyKey = typeof rawKey === 'string' && rawKey.trim() ? rawKey.trim().slice(0, 120) : null;
  const notes = typeof body?.notes === 'string' && body.notes.trim() ? body.notes.trim().slice(0, 500) : null;
  return { amountKobo, method: method as PaymentInput['method'], reference, notes, idempotencyKey, receivedById: null };
}

/**
 * Record a payment against an invoice. The invoice row is locked FOR UPDATE so two
 * simultaneous requests (double-click, network retry) can never overpay it, and an
 * Idempotency-Key makes a retried request return the original payment instead of a second one.
 */
export async function recordPayment(
  invoiceId: string,
  input: PaymentInput,
  options: { organisationId: string; receivedById: string | null },
) {
  const orgId = options.organisationId;

  if (input.idempotencyKey) {
    const existing = await prisma.payment.findFirst({ where: { idempotencyKey: input.idempotencyKey }, include: { invoice: { select: { id: true } } } });
    if (existing) {
      if (existing.invoiceId !== invoiceId) {
        throw new ApiError(409, 'This Idempotency-Key was already used for a different invoice.');
      }
      return { invoice: await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId }, include: invoiceInclude }), duplicate: true };
    }
  }

  try {
    const invoiceIdAfter = await prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "invoices" WHERE "id" = ${invoiceId} AND "organisationId" = ${orgId} FOR UPDATE`;
      if (locked.length === 0) throw new ApiError(404, 'Invoice not found.');

      const invoice = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
      if (invoice.status === 'VOID') throw new ApiError(409, 'A voided invoice cannot take payments.');
      if (invoice.status === 'PAID') throw new ApiError(409, 'This invoice is already fully paid.');
      if (invoice.status === 'DRAFT') throw new ApiError(409, 'Issue the invoice before recording a payment.');

      const outstanding = invoice.totalKobo - invoice.amountPaidKobo;
      if (input.amountKobo > outstanding) {
        throw new ApiError(400, `Payment exceeds the outstanding balance (${outstanding} kobo).`, { outstandingKobo: outstanding });
      }

      if (input.reference) {
        const clash = await tx.payment.findFirst({ where: { reference: input.reference }, select: { id: true } });
        if (clash) throw new ApiError(409, 'A payment with this reference already exists.');
      }

      await tx.payment.create({
        data: {
          invoiceId,
          amountKobo: input.amountKobo,
          method: input.method,
          reference: input.reference,
          idempotencyKey: input.idempotencyKey,
          notes: input.notes,
          receivedById: options.receivedById,
        },
      });

      const newPaid = invoice.amountPaidKobo + input.amountKobo;
      await tx.invoice.update({
        where: { id: invoiceId },
        data: { amountPaidKobo: newPaid, status: newPaid >= invoice.totalKobo ? 'PAID' : 'PARTIALLY_PAID' },
      });
      return invoiceId;
    });

    const invoice = await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceIdAfter }, include: invoiceInclude });
    return { invoice, duplicate: false };
  } catch (error: any) {
    // Two simultaneous retries with the same Idempotency-Key: the loser hits the unique index.
    if (input.idempotencyKey && error?.code === 'P2002') {
      const existing = await prisma.payment.findFirst({ where: { idempotencyKey: input.idempotencyKey } });
      if (existing && existing.invoiceId === invoiceId) {
        const invoice = await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId }, include: invoiceInclude });
        return { invoice, duplicate: true };
      }
    }
    if (error?.code === 'P2002' && input.reference) {
      throw new ApiError(409, 'A payment with this reference already exists.');
    }
    throw error;
  }
}

router.post('/invoices/:id/payments', BILLING_WRITE, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const input = parsePaymentInput(req.body, req.headers);
    const result = await recordPayment(req.params.id, input, {
      organisationId: currentOrganisationId(),
      receivedById: req.user!.userId,
    });

    if (!result.duplicate) {
      await logActivity(req.user!.userId, 'PAYMENT_RECORDED', 'invoices', req.params.id, {
        invoiceNumber: result.invoice.invoiceNumber,
        amountKobo: input.amountKobo,
        method: input.method,
        reference: input.reference,
      }, req);
    }

    res.status(result.duplicate ? 200 : 201).json({
      success: true,
      data: { invoice: shapeInvoice(result.invoice), duplicate: result.duplicate },
    });
  } catch (error) {
    next(error);
  }
});

// ---------------------------------------------------------------- void

router.post('/invoices/:id/void', ACCOUNTS_LEVEL, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (reason.length < 3 || reason.length > 200) {
      throw new ApiError(400, 'Give a reason for voiding this invoice (3–200 characters).');
    }

    const invoice = await prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "invoices" WHERE "id" = ${req.params.id} AND "organisationId" = ${currentOrganisationId()} FOR UPDATE`;
      if (locked.length === 0) throw new ApiError(404, 'Invoice not found.');
      const current = await tx.invoice.findUniqueOrThrow({ where: { id: req.params.id } });
      if (current.status === 'VOID') throw new ApiError(409, 'This invoice is already void.');
      if (current.amountPaidKobo > 0) throw new ApiError(409, 'An invoice with recorded payments cannot be voided; refund or adjust it instead.');
      return tx.invoice.update({
        where: { id: req.params.id },
        data: { status: 'VOID', voidedAt: new Date(), voidReason: reason, claimStatus: current.isHmo ? 'NONE' : current.claimStatus },
        include: invoiceInclude,
      });
    });

    await logActivity(req.user!.userId, 'INVOICE_VOIDED', 'invoices', invoice.id, { invoiceNumber: invoice.invoiceNumber, reason }, req);
    res.json({ success: true, data: { invoice: shapeInvoice(invoice) } });
  } catch (error) {
    next(error);
  }
});

// ---------------------------------------------------------------- HMO claims

router.get('/claims', requireFeature('hmoClaims'), ACCOUNTS_LEVEL, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { limit, offset } = parsePagination(req.query);
    const status = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : '';
    const where: Prisma.InvoiceWhereInput = { isHmo: true, status: { not: 'VOID' } };
    if (status && status !== 'ALL') {
      if (!['PENDING', 'SUBMITTED', 'APPROVED', 'REJECTED', 'SETTLED'].includes(status)) {
        throw new ApiError(400, 'Unknown claim status filter.');
      }
      where.claimStatus = status as Prisma.EnumClaimStatusFilter;
    }
    const [total, invoices] = await Promise.all([
      prisma.invoice.count({ where }),
      prisma.invoice.findMany({ where, orderBy: { issuedAt: 'desc' }, skip: offset, take: limit, include: invoiceInclude }),
    ]);
    res.json({ success: true, data: { claims: invoices.map(shapeInvoice), total, limit, offset } });
  } catch (error) {
    next(error);
  }
});

router.post('/invoices/:id/claim', requireFeature('hmoClaims'), ACCOUNTS_LEVEL, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const action = typeof req.body?.action === 'string' ? req.body.action.toLowerCase() : '';
    const invoice = await prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "invoices" WHERE "id" = ${req.params.id} AND "organisationId" = ${currentOrganisationId()} FOR UPDATE`;
      if (locked.length === 0) throw new ApiError(404, 'Invoice not found.');
      const current = await tx.invoice.findUniqueOrThrow({ where: { id: req.params.id } });
      if (!current.isHmo) throw new ApiError(400, 'This invoice is not an HMO claim.');
      if (current.status === 'VOID') throw new ApiError(409, 'This invoice is void.');

      if (action === 'submit') {
        if (!['PENDING', 'REJECTED'].includes(current.claimStatus)) {
          throw new ApiError(409, 'Only a pending or rejected claim can be submitted.');
        }
        const rawNumber = typeof req.body?.claimNumber === 'string' ? req.body.claimNumber.trim() : '';
        if (rawNumber.length > 60) throw new ApiError(400, 'Claim number is too long.');
        return tx.invoice.update({
          where: { id: current.id },
          data: { claimStatus: 'SUBMITTED', claimSubmittedAt: new Date(), claimNumber: rawNumber || current.claimNumber || `CLM-${current.invoiceNumber}` },
          include: invoiceInclude,
        });
      }

      if (action === 'approve') {
        if (current.claimStatus !== 'SUBMITTED') throw new ApiError(409, 'Only a submitted claim can be approved.');
        const approved = req.body?.approvedAmountKobo;
        if (!isInt(approved) || approved < 0 || approved > current.totalKobo) {
          throw new ApiError(400, 'Approved amount must be a whole number of kobo between 0 and the invoice total.');
        }
        const note = typeof req.body?.claimNote === 'string' ? req.body.claimNote.trim().slice(0, 300) : null;
        return tx.invoice.update({
          where: { id: current.id },
          data: { claimStatus: 'APPROVED', claimApprovedAmountKobo: approved, claimNote: note },
          include: invoiceInclude,
        });
      }

      if (action === 'reject') {
        if (current.claimStatus !== 'SUBMITTED') throw new ApiError(409, 'Only a submitted claim can be rejected.');
        const note = typeof req.body?.claimNote === 'string' ? req.body.claimNote.trim() : '';
        if (note.length < 3) throw new ApiError(400, 'Give a reason for rejecting the claim.');
        return tx.invoice.update({
          where: { id: current.id },
          data: { claimStatus: 'REJECTED', claimNote: note.slice(0, 300) },
          include: invoiceInclude,
        });
      }

      throw new ApiError(400, 'Action must be submit, approve or reject.');
    });

    await logActivity(req.user!.userId, 'HMO_CLAIM_UPDATED', 'invoices', invoice.id, {
      invoiceNumber: invoice.invoiceNumber,
      action,
      claimStatus: invoice.claimStatus,
      claimApprovedAmountKobo: invoice.claimApprovedAmountKobo,
    }, req);
    res.json({ success: true, data: { invoice: shapeInvoice(invoice) } });
  } catch (error) {
    next(error);
  }
});

/** HMO pays the approved portion of a claim; any shortfall stays the patient's balance. */
router.post('/invoices/:id/claim/settle', requireFeature('hmoClaims'), ACCOUNTS_LEVEL, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const invoiceBefore = await prisma.invoice.findUnique({ where: { id: req.params.id } });
    if (!invoiceBefore) throw new ApiError(404, 'Invoice not found.');
    if (invoiceBefore.claimStatus !== 'APPROVED') throw new ApiError(409, 'Only an approved claim can be settled.');
    if (invoiceBefore.claimApprovedAmountKobo <= 0) throw new ApiError(409, 'The HMO approved a zero amount, so there is nothing to settle.');

    const reference = `claim:${invoiceBefore.invoiceNumber}`;
    const existing = await prisma.payment.findFirst({ where: { reference } });
    let duplicate = false;
    if (!existing) {
      await recordPayment(req.params.id, {
        amountKobo: invoiceBefore.claimApprovedAmountKobo,
        method: 'HMO',
        reference,
        notes: 'HMO claim settlement',
        idempotencyKey: null,
        receivedById: req.user!.userId,
      }, { organisationId: currentOrganisationId(), receivedById: req.user!.userId });
    } else {
      duplicate = true;
    }

    const invoice = await prisma.invoice.update({
      where: { id: req.params.id },
      data: { claimStatus: 'SETTLED' },
      include: invoiceInclude,
    });
    if (!duplicate) {
      await logActivity(req.user!.userId, 'HMO_CLAIM_SETTLED', 'invoices', invoice.id, {
        invoiceNumber: invoice.invoiceNumber,
        amountKobo: invoiceBefore.claimApprovedAmountKobo,
      }, req);
    }
    res.json({ success: true, data: { invoice: shapeInvoice(invoice), duplicate } });
  } catch (error) {
    next(error);
  }
});

// ---------------------------------------------------------------- Paystack payment link

/**
 * Start a Paystack checkout for the outstanding balance. Returns a hosted
 * authorization URL the front desk can open or share with the patient.
 * Card details never touch this server; settlement arrives via the signed webhook.
 */
router.post('/invoices/:id/paystack-link', BILLING_PAY_LINK, async (req: Request, res: Response, next: NextFunction) => {
  try {
    // Ownership and state are checked before configuration, so a patient never learns
    // whether someone else's invoice exists (or whether Paystack is set up).
    const invoice = await prisma.invoice.findUnique({
      where: { id: req.params.id },
      include: { patient: { select: { email: true } } },
    });
    if (!invoice || (req.user!.role === 'PATIENT' && invoice.patientId !== req.user!.userId)) {
      throw new ApiError(404, 'Invoice not found.');
    }
    if (invoice.status === 'VOID') throw new ApiError(409, 'A voided invoice cannot be paid.');
    const outstanding = invoice.totalKobo - invoice.amountPaidKobo;
    if (outstanding <= 0) throw new ApiError(409, 'This invoice is already fully paid.');

    const secret = process.env.PAYSTACK_SECRET_KEY;
    if (!secret) throw new ApiError(503, 'Paystack is not configured on this server. Set PAYSTACK_SECRET_KEY to enable card payments.');

    const reference = `inv-${invoice.invoiceNumber}-${Date.now()}`;
    let payload: any;
    try {
      const response = await fetch('https://api.paystack.co/transaction/initialize', {
        method: 'POST',
        headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: invoice.patient.email,
          amount: outstanding,
          currency: 'NGN',
          reference,
          metadata: { invoiceId: invoice.id, organisationId: currentOrganisationId(), invoiceNumber: invoice.invoiceNumber },
        }),
      });
      payload = await response.json();
      if (!response.ok || !payload?.status) throw new Error('paystack rejected');
    } catch {
      throw new ApiError(502, 'Paystack could not start this payment. Try again shortly.');
    }

    await logActivity(req.user!.userId, 'PAYMENT_LINK_CREATED', 'invoices', invoice.id, { invoiceNumber: invoice.invoiceNumber, amountKobo: outstanding }, req);
    res.json({
      success: true,
      data: { authorizationUrl: payload.data.authorization_url, reference, accessCode: payload.data.access_code },
    });
  } catch (error) {
    next(error);
  }
});

export default router;
