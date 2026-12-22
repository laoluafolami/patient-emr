import request from 'supertest';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import app from '../app';
import prisma from '../lib/prisma';

const api = () => request(app);

const login = async (email: string, password: string) => {
  const res = await api().post('/api/auth/login').send({ email, password });
  if (res.status !== 200) throw new Error(`Login failed for ${email}: ${res.status}`);
  return res.body.data.token as string;
};

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

describe('Billing (invoices, payments, HMO claims)', () => {
  const createdInvoiceIds: string[] = [];
  let frontDesk = '';
  let admin = '';
  let doctor = '';
  let patientToken = '';
  let patientId = '';
  let patientChartId = '';
  const accountsEmail = `accounts.billing.${Date.now()}@emr.test`;
  const accountsPassword = 'Accounts#Pass123';
  let accountsId = '';
  let accountsToken = '';

  const createInvoice = async (token: string, body: Record<string, any>) => {
    const res = await api().post('/api/billing/invoices').set(auth(token)).send(body);
    if (res.status === 201) createdInvoiceIds.push(res.body.data.invoice.id);
    return res;
  };

  const baseInvoice = (overrides: Record<string, any> = {}) => ({
    patientId,
    items: [
      { description: 'Consultation', category: 'CONSULTATION', quantity: 1, unitPriceKobo: 500_000 },
      { description: 'Full blood count', category: 'LAB', quantity: 2, unitPriceKobo: 250_000 },
    ],
    ...overrides,
  });

  beforeAll(async () => {
    frontDesk = await login('frontdesk@emr.health', 'FrontDesk@EMR2024!');
    admin = await login('admin@emr.health', 'Admin@EMR2024!');
    // Front desk billing is off by default; this suite exercises the switched-on state.
    const fdSetting = await api().put('/api/settings').set(auth(admin)).send({ allowFrontDeskBillingView: true });
    if (fdSetting.status !== 200) throw new Error(`Could not enable front desk billing: ${fdSetting.status}`);
    doctor = await login('dr.smith@emr.health', 'Doctor@EMR2024!');
    patientToken = await login('patient.doe@example.com', 'Patient@EMR2024!');

    const accounts = await prisma.user.create({
      data: { email: accountsEmail, password: await bcrypt.hash(accountsPassword, 10), firstName: 'Ada', lastName: 'Accounts', role: 'ACCOUNTS' },
    });
    accountsId = accounts.id;
    accountsToken = await login(accountsEmail, accountsPassword);

    const patient = await prisma.user.findFirstOrThrow({
      where: { email: 'patient.doe@example.com' },
      select: { id: true, patientProfile: { select: { patientId: true } } },
    });
    patientId = patient.id;
    patientChartId = patient.patientProfile!.patientId;
  });

  afterAll(async () => {
    await prisma.systemSetting.deleteMany({ where: { key: { in: ['allowDoctorBillingView', 'allowFrontDeskBillingView'] } } });
    if (createdInvoiceIds.length > 0) {
      await prisma.payment.deleteMany({ where: { invoiceId: { in: createdInvoiceIds } } });
      await prisma.invoice.deleteMany({ where: { id: { in: createdInvoiceIds } } });
    }
    // Sweep any invoices left behind by an interrupted run so the test user can be removed.
    const testAccounts = await prisma.user.findMany({ where: { email: { startsWith: 'accounts.billing.' } }, select: { id: true } });
    const ids = testAccounts.map((u) => u.id);
    if (ids.length > 0) {
      const stale = await prisma.invoice.findMany({ where: { issuedById: { in: ids } }, select: { id: true } });
      const staleIds = stale.map((i) => i.id);
      if (staleIds.length > 0) {
        await prisma.payment.deleteMany({ where: { invoiceId: { in: staleIds } } });
        await prisma.invoice.deleteMany({ where: { id: { in: staleIds } } });
      }
      await prisma.session.deleteMany({ where: { userId: { in: ids } } });
      await prisma.user.deleteMany({ where: { id: { in: ids } } });
    }
  });

  it('front desk issues an invoice with exact kobo totals and a friendly number', async () => {
    const res = await createInvoice(frontDesk, baseInvoice());
    expect(res.status).toBe(201);
    const invoice = res.body.data.invoice;
    expect(invoice.invoiceNumber).toMatch(/^INV-\d{5,}$/);
    expect(invoice.subtotalKobo).toBe(1_000_000);
    expect(invoice.totalKobo).toBe(1_000_000);
    expect(invoice.balanceKobo).toBe(1_000_000);
    expect(invoice.status).toBe('ISSUED');
    expect(invoice.items).toHaveLength(2);
    expect(invoice.patient.id).toBe(patientId);
  });

  it('rejects malformed invoices without crashing', async () => {
    expect((await createInvoice(frontDesk, baseInvoice({ items: [] }))).status).toBe(400);
    expect((await createInvoice(frontDesk, baseInvoice({ items: [{ description: 'X-ray', quantity: 1, unitPriceKobo: -5 }] }))).status).toBe(400);
    expect((await createInvoice(frontDesk, baseInvoice({ items: [{ description: 'X-ray', quantity: 1.5, unitPriceKobo: 500 }] }))).status).toBe(400);
    expect((await createInvoice(frontDesk, baseInvoice({ items: [{ description: 'X-ray', quantity: 1, unitPriceKobo: 500.5 }] }))).status).toBe(400);
    expect((await createInvoice(frontDesk, baseInvoice({ discountKobo: 2_000_000 }))).status).toBe(400);
    expect((await createInvoice(frontDesk, baseInvoice({ discountKobo: 1_000_000 }))).status).toBe(400); // total must be > 0
    expect((await createInvoice(frontDesk, baseInvoice({ patientId: 'does-not-exist' }))).status).toBe(404);
    expect((await createInvoice(frontDesk, baseInvoice({ isHmo: true }))).status).toBe(400);
    expect((await createInvoice(frontDesk, 'not-an-object' as any)).status).toBe(400);
  });

  it('enforces roles: patients and doctors cannot issue invoices; doctors are blanked out of billing by default', async () => {
    expect((await createInvoice(patientToken, baseInvoice())).status).toBe(403);
    expect((await createInvoice(doctor, baseInvoice())).status).toBe(403);
    const created = await createInvoice(frontDesk, baseInvoice());
    const invoiceId = created.body.data.invoice.id;
    const read = await api().get(`/api/billing/invoices/${invoiceId}`).set(auth(doctor));
    expect(read.status).toBe(403);
    expect((await api().get('/api/billing/invoices').set(auth(doctor))).status).toBe(403);
    expect((await api().get('/api/billing/summary').set(auth(doctor))).status).toBe(403);
    expect((await api().get('/api/billing/claims').set(auth(doctor))).status).toBe(403);
    expect((await api().get('/api/billing/summary').set(auth(patientToken))).status).toBe(403);
    expect((await api().get('/api/billing/claims').set(auth(patientToken))).status).toBe(403);
    expect((await api().post(`/api/billing/invoices/${invoiceId}/payments`).set(auth(patientToken)).send({ amountKobo: 1, method: 'CASH' })).status).toBe(403);

    // The admin setting turns doctor visibility on, and off again.
    expect((await api().put('/api/settings').set(auth(admin)).send({ allowDoctorBillingView: true })).status).toBe(200);
    try {
      const allowed = await api().get(`/api/billing/invoices/${invoiceId}`).set(auth(doctor));
      expect(allowed.status).toBe(200);
      expect(allowed.body.data.invoice.id).toBe(invoiceId);
      expect((await api().get('/api/billing/summary').set(auth(doctor))).status).toBe(200);
      // Even with the setting on, doctors still cannot change billing.
      expect((await createInvoice(doctor, baseInvoice())).status).toBe(403);
      expect((await api().post(`/api/billing/invoices/${invoiceId}/void`).set(auth(doctor)).send({ reason: 'no' })).status).toBe(403);
    } finally {
      expect((await api().put('/api/settings').set(auth(admin)).send({ allowDoctorBillingView: false })).status).toBe(200);
    }
    expect((await api().get(`/api/billing/invoices/${invoiceId}`).set(auth(doctor))).status).toBe(403);
  });

  it('keeps billing hidden from front desk until the admin enables it in settings', async () => {
    expect((await api().put('/api/settings').set(auth(admin)).send({ allowFrontDeskBillingView: false })).status).toBe(200);
    try {
      const features = await api().get('/api/settings/features').set(auth(frontDesk));
      expect(features.status).toBe(200);
      expect(features.body.data.allowFrontDeskBillingView).toBe(false);

      const invoice = await createInvoice(accountsToken, baseInvoice());
      expect(invoice.status).toBe(201);
      const invoiceId = invoice.body.data.invoice.id;

      expect((await createInvoice(frontDesk, baseInvoice())).status).toBe(403);
      expect((await api().get('/api/billing/summary').set(auth(frontDesk))).status).toBe(403);
      expect((await api().get('/api/billing/invoices').set(auth(frontDesk))).status).toBe(403);
      expect((await api().get(`/api/billing/invoices/${invoiceId}`).set(auth(frontDesk))).status).toBe(403);
      expect((await api().post(`/api/billing/invoices/${invoiceId}/payments`).set(auth(frontDesk)).send({ amountKobo: 100_000, method: 'CASH' })).status).toBe(403);
      expect((await api().get('/api/billing/claims').set(auth(frontDesk))).status).toBe(403);
      // Accounts is unaffected.
      expect((await api().get('/api/billing/invoices').set(auth(accountsToken))).status).toBe(200);

      // Turning the switch on lets front desk bill and collect again.
      expect((await api().put('/api/settings').set(auth(admin)).send({ allowFrontDeskBillingView: true })).status).toBe(200);
      const onFeatures = await api().get('/api/settings/features').set(auth(frontDesk));
      expect(onFeatures.body.data.allowFrontDeskBillingView).toBe(true);
      const raised = await createInvoice(frontDesk, baseInvoice());
      expect(raised.status).toBe(201);
      const raisedId = raised.body.data.invoice.id;
      expect((await api().post(`/api/billing/invoices/${raisedId}/payments`).set(auth(frontDesk)).send({ amountKobo: 100_000, method: 'CASH' })).status).toBe(201);
      // Even when enabled, accounts-only work stays closed to front desk.
      expect((await api().post(`/api/billing/invoices/${raisedId}/void`).set(auth(frontDesk)).send({ reason: 'nope' })).status).toBe(403);
    } finally {
      expect((await api().put('/api/settings').set(auth(admin)).send({ allowFrontDeskBillingView: true })).status).toBe(200);
    }
  });

  it('gives the Accounts department billing, claim and settlement control without touching admin-only duties', async () => {
    const created = await createInvoice(accountsToken, baseInvoice());
    expect(created.status).toBe(201);
    const invoiceId = created.body.data.invoice.id;

    expect((await api().get('/api/billing/summary').set(auth(accountsToken))).status).toBe(200);
    expect((await api().get('/api/billing/invoices').set(auth(accountsToken))).status).toBe(200);
    expect((await api().get('/api/billing/claims').set(auth(accountsToken))).status).toBe(200);

    // Void is now an Accounts responsibility, not an admin-only action.
    expect((await api().post(`/api/billing/invoices/${invoiceId}/void`).set(auth(accountsToken)).send({ reason: 'Entered in error' })).status).toBe(200);

    // Accounts can also take payments on the invoices the front desk raises.
    const second = await createInvoice(frontDesk, baseInvoice());
    expect(second.status).toBe(201);
    const paid = await api().post(`/api/billing/invoices/${second.body.data.invoice.id}/payments`).set(auth(accountsToken)).send({ amountKobo: 100_000, method: 'CASH' });
    expect(paid.status).toBe(201);

    // Front desk can still bill and collect, but cannot void or manage HMO claims.
    const fdInvoice = await createInvoice(frontDesk, baseInvoice({ isHmo: true, hmoProvider: 'AXA Mansard Health', hmoMemberId: 'AXA-1' }));
    expect(fdInvoice.status).toBe(201);
    const hmoId = fdInvoice.body.data.invoice.id;
    expect((await api().post(`/api/billing/invoices/${hmoId}/void`).set(auth(frontDesk)).send({ reason: 'nope' })).status).toBe(403);
    expect((await api().get('/api/billing/claims').set(auth(frontDesk))).status).toBe(403);
    expect((await api().post(`/api/billing/invoices/${hmoId}/claim`).set(auth(frontDesk)).send({ action: 'submit' })).status).toBe(403);

    // Accounts drives the HMO claim through submit -> approve -> settle.
    expect((await api().post(`/api/billing/invoices/${hmoId}/claim`).set(auth(accountsToken)).send({ action: 'submit' })).status).toBe(200);
    expect((await api().post(`/api/billing/invoices/${hmoId}/claim`).set(auth(accountsToken)).send({ action: 'approve', approvedAmountKobo: 1_000_000 })).status).toBe(200);
    const settled = await api().post(`/api/billing/invoices/${hmoId}/claim/settle`).set(auth(accountsToken)).send({});
    expect(settled.status).toBe(200);
    expect(settled.body.data.invoice.status).toBe('PAID');

    // Accounts staff are not administrators: user administration stays admin-only.
    expect((await api().get('/api/users').set(auth(accountsToken))).status).toBe(403);
  });

  it('lets a patient see and pay only their own invoices', async () => {
    const mine = await createInvoice(frontDesk, baseInvoice());
    expect(mine.status).toBe(201);

    const otherPatient = await prisma.user.findFirstOrThrow({
      where: { role: 'PATIENT', id: { not: patientId }, organisationId: 'org_default' },
      select: { id: true },
    });
    const theirs = await createInvoice(frontDesk, baseInvoice({ patientId: otherPatient.id, items: [{ description: 'Consultation', category: 'CONSULTATION', quantity: 1, unitPriceKobo: 200_000 }] }));
    expect(theirs.status).toBe(201);

    // Even when the patient asks for someone else's patientId, they only get their own invoices.
    const list = await api().get(`/api/billing/invoices?patientId=${otherPatient.id}`).set(auth(patientToken));
    expect(list.status).toBe(200);
    const ids = list.body.data.invoices.map((i: any) => i.id);
    expect(ids).toContain(mine.body.data.invoice.id);
    expect(ids).not.toContain(theirs.body.data.invoice.id);
    expect(list.body.data.invoices.every((i: any) => i.patient.id === patientId)).toBe(true);

    const own = await api().get(`/api/billing/invoices/${mine.body.data.invoice.id}`).set(auth(patientToken));
    expect(own.status).toBe(200);

    const someoneElses = await api().get(`/api/billing/invoices/${theirs.body.data.invoice.id}`).set(auth(patientToken));
    expect(someoneElses.status).toBe(404);
    expect(someoneElses.body.data).toBeUndefined();

    // Starting a card payment for someone else's invoice is a 404; for their own invoice an
    // unconfigured Paystack answers 503 (never a payment link to another patient's invoice).
    const previous = process.env.PAYSTACK_SECRET_KEY;
    delete process.env.PAYSTACK_SECRET_KEY;
    try {
      expect((await api().post(`/api/billing/invoices/${theirs.body.data.invoice.id}/paystack-link`).set(auth(patientToken))).status).toBe(404);
      expect((await api().post(`/api/billing/invoices/${mine.body.data.invoice.id}/paystack-link`).set(auth(patientToken))).status).toBe(503);
    } finally {
      if (previous !== undefined) process.env.PAYSTACK_SECRET_KEY = previous;
    }
  });

  it('records partial and final payments, with idempotency and overpayment protection', async () => {
    const created = await createInvoice(frontDesk, baseInvoice());
    const id = created.body.data.invoice.id;

    const first = await api().post(`/api/billing/invoices/${id}/payments`).set(auth(frontDesk)).set('Idempotency-Key', `pay-${id}-1`).send({ amountKobo: 400_000, method: 'CASH' });
    expect(first.status).toBe(201);
    expect(first.body.data.invoice.status).toBe('PARTIALLY_PAID');
    expect(first.body.data.invoice.amountPaidKobo).toBe(400_000);
    expect(first.body.data.invoice.balanceKobo).toBe(600_000);

    // Same Idempotency-Key sent again (network retry) must not take money twice.
    const retry = await api().post(`/api/billing/invoices/${id}/payments`).set(auth(frontDesk)).set('Idempotency-Key', `pay-${id}-1`).send({ amountKobo: 400_000, method: 'CASH' });
    expect(retry.status).toBe(200);
    expect(retry.body.data.duplicate).toBe(true);
    expect(retry.body.data.invoice.amountPaidKobo).toBe(400_000);
    expect(retry.body.data.invoice.payments).toHaveLength(1);

    const over = await api().post(`/api/billing/invoices/${id}/payments`).set(auth(frontDesk)).send({ amountKobo: 700_000, method: 'TRANSFER', reference: `TX-OVER-${id}` });
    expect(over.status).toBe(400);
    expect(over.body.details?.outstandingKobo ?? over.body.error?.details?.outstandingKobo).toBe(600_000);

    const transferWithoutRef = await api().post(`/api/billing/invoices/${id}/payments`).set(auth(frontDesk)).send({ amountKobo: 100_000, method: 'TRANSFER' });
    expect(transferWithoutRef.status).toBe(400);

    const final = await api().post(`/api/billing/invoices/${id}/payments`).set(auth(frontDesk)).send({ amountKobo: 600_000, method: 'TRANSFER', reference: `TX-FINAL-${id}` });
    expect(final.status).toBe(201);
    expect(final.body.data.invoice.status).toBe('PAID');
    expect(final.body.data.invoice.balanceKobo).toBe(0);
    expect(final.body.data.invoice.payments).toHaveLength(2);

    const afterPaid = await api().post(`/api/billing/invoices/${id}/payments`).set(auth(frontDesk)).send({ amountKobo: 1, method: 'CASH' });
    expect(afterPaid.status).toBe(409);

    // A reference already used on this invoice cannot be reused (double-entry guard).
    const other = await createInvoice(frontDesk, baseInvoice());
    const reusedRef = await api().post(`/api/billing/invoices/${other.body.data.invoice.id}/payments`).set(auth(frontDesk)).send({ amountKobo: 100_000, method: 'TRANSFER', reference: `TX-FINAL-${id}` });
    expect(reusedRef.status).toBe(409);
  });

  it('never over-collects when the same payment is sent several times at once', async () => {
    const created = await createInvoice(frontDesk, baseInvoice());
    const id = created.body.data.invoice.id;

    const attempts = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        api().post(`/api/billing/invoices/${id}/payments`).set(auth(frontDesk)).set('Idempotency-Key', `race-${id}-${i}`).send({ amountKobo: 1_000_000, method: 'CASH' })
      )
    );
    const wins = attempts.filter((r) => r.status === 201);
    expect(wins).toHaveLength(1);

    const invoice = await api().get(`/api/billing/invoices/${id}`).set(auth(frontDesk));
    expect(invoice.body.data.invoice.status).toBe('PAID');
    expect(invoice.body.data.invoice.amountPaidKobo).toBe(1_000_000);
    expect(invoice.body.data.invoice.payments).toHaveLength(1);
  });

  it('voids unpaid invoices (admin only) and blocks payments on voided invoices', async () => {
    const created = await createInvoice(frontDesk, baseInvoice());
    const id = created.body.data.invoice.id;

    expect((await api().post(`/api/billing/invoices/${id}/void`).set(auth(frontDesk)).send({ reason: 'Duplicate entry' })).status).toBe(403);
    expect((await api().post(`/api/billing/invoices/${id}/void`).set(auth(admin)).send({ reason: 'x' })).status).toBe(400);

    const voided = await api().post(`/api/billing/invoices/${id}/void`).set(auth(admin)).send({ reason: 'Duplicate entry' });
    expect(voided.status).toBe(200);
    expect(voided.body.data.invoice.status).toBe('VOID');

    const payVoided = await api().post(`/api/billing/invoices/${id}/payments`).set(auth(frontDesk)).send({ amountKobo: 100_000, method: 'CASH' });
    expect(payVoided.status).toBe(409);

    // An invoice that already took a payment can no longer be voided.
    const paid = await createInvoice(frontDesk, baseInvoice());
    await api().post(`/api/billing/invoices/${paid.body.data.invoice.id}/payments`).set(auth(frontDesk)).send({ amountKobo: 100_000, method: 'CASH' });
    expect((await api().post(`/api/billing/invoices/${paid.body.data.invoice.id}/void`).set(auth(admin)).send({ reason: 'Wrong patient' })).status).toBe(409);
  });

  it('runs an HMO claim from pending → submitted → approved → settled, paying only the approved amount', async () => {
    const created = await createInvoice(frontDesk, {
      patientId,
      items: [{ description: 'Antenatal package', category: 'PROCEDURE', quantity: 1, unitPriceKobo: 1_500_000 }],
      isHmo: true,
      hmoProvider: 'AXA Mansard Health',
      hmoMemberId: 'AXA-99812',
    });
    expect(created.status).toBe(201);
    const id = created.body.data.invoice.id;
    expect(created.body.data.invoice.claimStatus).toBe('PENDING');

    // Cannot approve before submitting.
    expect((await api().post(`/api/billing/invoices/${id}/claim`).set(auth(accountsToken)).send({ action: 'approve', approvedAmountKobo: 1_000_000 })).status).toBe(409);

    const submitted = await api().post(`/api/billing/invoices/${id}/claim`).set(auth(accountsToken)).send({ action: 'submit' });
    expect(submitted.status).toBe(200);
    expect(submitted.body.data.invoice.claimStatus).toBe('SUBMITTED');
    expect(submitted.body.data.invoice.claimNumber).toMatch(/^CLM-INV-/);

    const approveOverTotal = await api().post(`/api/billing/invoices/${id}/claim`).set(auth(accountsToken)).send({ action: 'approve', approvedAmountKobo: 9_000_000 });
    expect(approveOverTotal.status).toBe(400);

    const approved = await api().post(`/api/billing/invoices/${id}/claim`).set(auth(accountsToken)).send({ action: 'approve', approvedAmountKobo: 1_200_000, claimNote: 'Approved per tariff' });
    expect(approved.status).toBe(200);
    expect(approved.body.data.invoice.claimStatus).toBe('APPROVED');

    // Front desk cannot even submit/approve or settle; Admin/Accounts settle, exactly once.
    expect((await api().post(`/api/billing/invoices/${id}/claim/settle`).set(auth(frontDesk))).status).toBe(403);
    const settled = await api().post(`/api/billing/invoices/${id}/claim/settle`).set(auth(admin));
    expect(settled.status).toBe(200);
    expect(settled.body.data.invoice.claimStatus).toBe('SETTLED');
    expect(settled.body.data.invoice.amountPaidKobo).toBe(1_200_000);
    expect(settled.body.data.invoice.status).toBe('PARTIALLY_PAID');
    expect(settled.body.data.invoice.balanceKobo).toBe(300_000);

    const again = await api().post(`/api/billing/invoices/${id}/claim/settle`).set(auth(admin));
    // Already settled → either duplicate-safe success or a clean 409, never a second payment.
    expect([200, 409]).toContain(again.status);
    const detail = await api().get(`/api/billing/invoices/${id}`).set(auth(admin));
    expect(detail.body.data.invoice.payments.filter((p: any) => p.method === 'HMO')).toHaveLength(1);
  });

  it('lists claims and returns a summary with kobo totals', async () => {
    const hmo = await createInvoice(frontDesk, {
      patientId,
      items: [{ description: 'Consultation', quantity: 1, unitPriceKobo: 300_000 }],
      isHmo: true,
      hmoProvider: 'Avon HMO',
    });
    const claims = await api().get('/api/billing/claims?status=PENDING').set(auth(accountsToken));
    expect(claims.status).toBe(200);
    expect(claims.body.data.claims.some((c: any) => c.id === hmo.body.data.invoice.id)).toBe(true);
    expect(claims.body.data.claims.every((c: any) => c.isHmo)).toBe(true);

    const summary = await api().get('/api/billing/summary').set(auth(admin));
    expect(summary.status).toBe(200);
    const s = summary.body.data.summary;
    expect(Number.isInteger(s.outstandingKobo)).toBe(true);
    expect(s.todayCollectedKobo).toBeGreaterThan(0);
    expect(Array.isArray(s.recentPayments)).toBe(true);
  });

  it('records a Paystack webhook payment once, verifying the signature', async () => {
    const created = await createInvoice(frontDesk, baseInvoice());
    const id = created.body.data.invoice.id;

    const previous = process.env.PAYSTACK_SECRET_KEY;
    process.env.PAYSTACK_SECRET_KEY = 'sk_test_lemon_billing';
    try {
      const payload = {
        event: 'charge.success',
        data: {
          reference: `ps-ref-${id}`,
          amount: 1_000_000,
          currency: 'NGN',
          status: 'success',
          metadata: { invoiceId: id, organisationId: 'org_default' },
        },
      };
      const raw = JSON.stringify(payload);
      const signature = crypto.createHmac('sha512', 'sk_test_lemon_billing').update(raw).digest('hex');

      const bad = await api().post('/api/billing/paystack/webhook').set('Content-Type', 'application/json').set('x-paystack-signature', 'deadbeef').send(raw);
      expect(bad.status).toBe(401);

      const ok = await api().post('/api/billing/paystack/webhook').set('Content-Type', 'application/json').set('x-paystack-signature', signature).send(raw);
      expect(ok.status).toBe(200);

      // Paystack redelivers the same event → same single payment.
      const redelivered = await api().post('/api/billing/paystack/webhook').set('Content-Type', 'application/json').set('x-paystack-signature', signature).send(raw);
      expect(redelivered.status).toBe(200);

      const detail = await api().get(`/api/billing/invoices/${id}`).set(auth(frontDesk));
      expect(detail.body.data.invoice.status).toBe('PAID');
      expect(detail.body.data.invoice.payments).toHaveLength(1);
      expect(detail.body.data.invoice.payments[0].method).toBe('PAYSTACK');
      expect(detail.body.data.invoice.payments[0].receivedBy).toBe('Paystack');
    } finally {
      if (previous === undefined) delete process.env.PAYSTACK_SECRET_KEY;
      else process.env.PAYSTACK_SECRET_KEY = previous;
    }
  });

  it('returns 503 for Paystack payment links and webhooks when no key is configured', async () => {
    const previous = process.env.PAYSTACK_SECRET_KEY;
    delete process.env.PAYSTACK_SECRET_KEY;
    try {
      const created = await createInvoice(frontDesk, baseInvoice());
      const link = await api().post(`/api/billing/invoices/${created.body.data.invoice.id}/paystack-link`).set(auth(frontDesk));
      expect(link.status).toBe(503);
      const hook = await api().post('/api/billing/paystack/webhook').set('Content-Type', 'application/json').send({ event: 'charge.success' });
      expect(hook.status).toBe(503);
    } finally {
      if (previous !== undefined) process.env.PAYSTACK_SECRET_KEY = previous;
    }
  });
});

describe('FHIR R4 interoperability facade', () => {
  const runId = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  let admin = '';
  let patientId = '';
  let patientChartId = '';
  let outsiderDoctorId = '';
  let outsiderToken = '';
  const createdVitalIds: string[] = [];

  beforeAll(async () => {
    admin = await login('admin@emr.health', 'Admin@EMR2024!');
    const patient = await prisma.user.findFirstOrThrow({
      where: { email: 'patient.doe@example.com' },
      select: { id: true, patientProfile: { select: { id: true, patientId: true } } },
    });
    patientId = patient.id;
    patientChartId = patient.patientProfile!.patientId;

    const vital = await prisma.vitalSign.create({
      data: { patientProfileId: patient.patientProfile!.id, heartRate: 72, temperature: 36.8, oxygenSaturation: 98.5 },
    });
    createdVitalIds.push(vital.id);

    // A doctor in the same clinic with no care relationship to this patient (INV-3).
    const hashed = await bcrypt.hash('Outsider@2026!', 10);
    const outsider = await prisma.user.create({
      data: { email: `outsider.${runId}@emr.health`, password: hashed, firstName: 'Out', lastName: 'Sider', role: 'DOCTOR', doctorProfile: { create: {} } },
      select: { id: true },
    });
    outsiderDoctorId = outsider.id;
    outsiderToken = await login(`outsider.${runId}@emr.health`, 'Outsider@2026!');
  });

  afterAll(async () => {
    if (createdVitalIds.length) await prisma.vitalSign.deleteMany({ where: { id: { in: createdVitalIds } } });
    if (outsiderDoctorId) await prisma.user.delete({ where: { id: outsiderDoctorId } });
  });

  it('serves a CapabilityStatement as application/fhir+json', async () => {
    const res = await api().get('/api/fhir/metadata').set(auth(admin));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/fhir\+json/);
    expect(res.body.resourceType).toBe('CapabilityStatement');
    expect(res.body.fhirVersion).toBe('4.0.1');
    const types = res.body.rest[0].resource.map((r: any) => r.type);
    expect(types).toEqual(expect.arrayContaining(['Patient', 'Encounter', 'Observation', 'DiagnosticReport', 'MedicationRequest']));
  });

  it('returns a Patient by chart identifier and enforces care-team access', async () => {
    const res = await api().get(`/api/fhir/Patient?identifier=${patientChartId}`).set(auth(admin));
    expect(res.status).toBe(200);
    expect(res.body.resourceType).toBe('Bundle');
    const patient = res.body.entry[0].resource;
    expect(patient.resourceType).toBe('Patient');
    expect(patient.id).toBe(patientId);
    expect(patient.identifier[0].value).toBe(patientChartId);

    const direct = await api().get(`/api/fhir/Patient/${patientId}`).set(auth(admin));
    expect(direct.status).toBe(200);
    expect(direct.body.name[0].family).toBeTruthy();

    const denied = await api().get(`/api/fhir/Patient/${patientId}`).set(auth(outsiderToken));
    expect(denied.status).toBe(403);
    expect(denied.body.resourceType).toBe('OperationOutcome');

    const notFound = await api().get('/api/fhir/Patient?identifier=P-999999').set(auth(admin));
    expect(notFound.status).toBe(404);
    expect(notFound.body.resourceType).toBe('OperationOutcome');
  });

  it('exposes vitals as LOINC-coded Observations and other resources as Bundles', async () => {
    const observations = await api().get(`/api/fhir/Observation?patient=${patientId}`).set(auth(admin));
    expect(observations.status).toBe(200);
    expect(observations.body.resourceType).toBe('Bundle');
    const codes = observations.body.entry.map((e: any) => e.resource.code.coding[0].code);
    expect(codes).toEqual(expect.arrayContaining(['8867-4', '8310-5', '2708-6']));
    const heartRate = observations.body.entry.find((e: any) => e.resource.code.coding[0].code === '8867-4').resource;
    expect(heartRate.valueQuantity.value).toBe(72);
    expect(heartRate.valueQuantity.unit).toBe('bpm');
    expect(heartRate.subject.reference).toBe(`Patient/${patientId}`);

    for (const type of ['Encounter', 'DiagnosticReport', 'MedicationRequest']) {
      const res = await api().get(`/api/fhir/${type}?identifier=${patientChartId}`).set(auth(admin));
      expect(res.status).toBe(200);
      expect(res.body.resourceType).toBe('Bundle');
      expect(Array.isArray(res.body.entry)).toBe(true);
    }

    const missing = await api().get('/api/fhir/Observation').set(auth(admin));
    expect(missing.status).toBe(400);
    expect(missing.body.resourceType).toBe('OperationOutcome');
  });

  it('is not open to patients', async () => {
    const patientToken = await login('patient.doe@example.com', 'Patient@EMR2024!');
    const res = await api().get(`/api/fhir/Patient/${patientId}`).set(auth(patientToken));
    expect(res.status).toBe(403);
  });
});
