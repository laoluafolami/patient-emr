import request from 'supertest';
import bcrypt from 'bcryptjs';
import app from '../app';
import prisma from '../lib/prisma';
import { pharmacyPaymentGate } from '../utils/pharmacy';

const api = () => request(app);

const login = async (email: string, password: string) => {
  const res = await api().post('/api/auth/login').send({ email, password });
  if (res.status !== 200) throw new Error(`Login failed for ${email}: ${res.status}`);
  return res.body.data.token as string;
};

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

describe('Pharmacy (formulary, stock, dispensing payment rule, HMO cover)', () => {
  const stamp = Date.now();
  const pharmacistEmail = `pharmacist.test.${stamp}@emr.test`;
  const accountsEmail = `accounts.pharmacy.${stamp}@emr.test`;
  const cashEmail = `cash.patient.${stamp}@emr.test`;
  const hmoEmail = `hmo.patient.${stamp}@emr.test`;
  const password = 'Pharmacy#Pass123';

  let pharmacist = '';
  let pharmacistId = '';
  let accounts = '';
  let frontDesk = '';
  let doctor = '';
  let doctorUserId = '';
  let doctorProfileId = '';
  let cashPatientUserId = '';
  let cashProfileId = '';
  let hmoPatientUserId = '';
  let hmoProfileId = '';
  let cashVisitId = '';
  let hmoVisitId = '';

  let drugAId = ''; // Paracetamol 500mg, ₦150
  let drugBId = ''; // Amoxicillin 250mg, ₦300
  const invoiceIds: string[] = [];

  const prescribeAndSend = async (patientId: string, body: Record<string, any>): Promise<{ rx: request.Response; sent: request.Response }> => {
    const rx = await api().post('/api/prescriptions').set(auth(doctor)).send({ patientId, ...body });
    if (rx.status !== 201) return { rx, sent: rx };
    const sent = await api().post(`/api/prescriptions/${rx.body.data.prescription.id}/send-to-pharmacy`).set(auth(doctor)).send({});
    if (sent.status === 201) invoiceIds.push(sent.body.data.dispense.invoiceId);
    return { rx, sent };
  };

  beforeAll(async () => {
    frontDesk = await login('frontdesk@emr.health', 'FrontDesk@EMR2024!');
    doctor = await login('dr.smith@emr.health', 'Doctor@EMR2024!');
    const doctorUser = await prisma.user.findFirstOrThrow({
      where: { email: 'dr.smith@emr.health' },
      select: { id: true, doctorProfile: { select: { id: true } } },
    });
    doctorUserId = doctorUser.id;
    doctorProfileId = doctorUser.doctorProfile!.id;

    const hash = await bcrypt.hash(password, 10);
    const ph = await prisma.user.create({ data: { email: pharmacistEmail, password: hash, firstName: 'Pharm', lastName: 'Test', role: 'PHARMACIST' } });
    pharmacistId = ph.id;
    await prisma.user.create({ data: { email: accountsEmail, password: hash, firstName: 'Ada', lastName: 'Accounts', role: 'ACCOUNTS' } });
    pharmacist = await login(pharmacistEmail, password);
    accounts = await login(accountsEmail, password);

    const cash = await prisma.user.create({
      data: {
        email: cashEmail, password: hash, firstName: 'Cash', lastName: 'Patient', role: 'PATIENT',
        patientProfile: { create: { patientId: `PT-${stamp}-A` } },
      },
      include: { patientProfile: true },
    });
    cashPatientUserId = cash.id;
    cashProfileId = cash.patientProfile!.id;

    const hmo = await prisma.user.create({
      data: {
        email: hmoEmail, password: hash, firstName: 'Hmo', lastName: 'Patient', role: 'PATIENT',
        patientProfile: { create: { patientId: `PT-${stamp}-B`, hmoProvider: 'AXA Mansard Health', hmoMemberId: `AXA-${stamp}` } },
      },
      include: { patientProfile: true },
    });
    hmoPatientUserId = hmo.id;
    hmoProfileId = hmo.patientProfile!.id;

    // An active visit puts each patient in Dr. Smith's care (care-relationship rule) and gives the prescription a visit.
    const cashVisit = await prisma.visit.create({ data: { patientId: cashPatientUserId, doctorId: doctorUserId, status: 'IN_CONSULTATION', startedAt: new Date() } });
    cashVisitId = cashVisit.id;
    const hmoVisit = await prisma.visit.create({ data: { patientId: hmoPatientUserId, doctorId: doctorUserId, status: 'IN_CONSULTATION', startedAt: new Date() } });
    hmoVisitId = hmoVisit.id;
    await prisma.consultation.create({ data: { patientProfileId: hmoProfileId, doctorProfileId, visitId: hmoVisitId, status: 'in_progress' } });
  }, 60_000);

  afterAll(async () => {
    const visitIds = [cashVisitId, hmoVisitId].filter(Boolean);
    const dispenses = await prisma.prescriptionDispense.findMany({
      where: { OR: [{ visitId: { in: visitIds } }, { patientProfileId: { in: [cashProfileId, hmoProfileId] } }] },
      select: { id: true, prescriptionId: true, invoiceId: true },
    });
    const dispenseIds = dispenses.map((d) => d.id);
    const rxIds = dispenses.map((d) => d.prescriptionId);
    const invIds = [...new Set([...invoiceIds, ...dispenses.map((d) => d.invoiceId).filter((v): v is string => Boolean(v))])];
    if (dispenseIds.length) await prisma.dispenseItem.deleteMany({ where: { dispenseId: { in: dispenseIds } } });
    await prisma.prescriptionDispense.deleteMany({ where: { id: { in: dispenseIds } } });
    if (rxIds.length) await prisma.prescription.deleteMany({ where: { id: { in: rxIds } } });
    if (invIds.length) {
      await prisma.payment.deleteMany({ where: { invoiceId: { in: invIds } } });
      await prisma.invoiceItem.deleteMany({ where: { invoiceId: { in: invIds } } });
      await prisma.invoice.deleteMany({ where: { id: { in: invIds } } });
    }
    if (visitIds.length) {
      await prisma.consultation.deleteMany({ where: { visitId: { in: visitIds } } });
      await prisma.visit.deleteMany({ where: { id: { in: visitIds } } });
    }
    await prisma.stockBatch.deleteMany({ where: { drugId: { in: [drugAId, drugBId].filter(Boolean) } } });
    await prisma.drug.deleteMany({ where: { id: { in: [drugAId, drugBId].filter(Boolean) } } });
    await prisma.patientProfile.deleteMany({ where: { id: { in: [cashProfileId, hmoProfileId].filter(Boolean) } } });
    await prisma.user.deleteMany({ where: { id: { in: [cashPatientUserId, hmoPatientUserId, pharmacistId].filter(Boolean) } } });
    await prisma.user.deleteMany({ where: { email: { in: [accountsEmail] } } });
    await prisma.drug.deleteMany({ where: { name: { startsWith: `ZzTest ${stamp}` } } });
  }, 60_000);

  it('restricts the pharmacy endpoints to pharmacists (and admins)', async () => {
    expect((await api().get('/api/pharmacy/queue')).status).toBe(401);
    expect((await api().get('/api/pharmacy/queue').set(auth(doctor))).status).toBe(403);
    expect((await api().get('/api/pharmacy/queue').set(auth(frontDesk))).status).toBe(403);
    expect((await api().get('/api/pharmacy/inventory').set(auth(accounts))).status).toBe(403);
    const ok = await api().get('/api/pharmacy/queue').set(auth(pharmacist));
    expect(ok.status).toBe(200);
    expect(Array.isArray(ok.body.data.dispenses)).toBe(true);
  });

  it('adds drugs to the formulary and rejects bad or duplicate entries', async () => {
    const bad = await api().post('/api/pharmacy/drugs').set(auth(pharmacist)).send({ name: `ZzTest ${stamp} Bad`, unitPriceKobo: -5 });
    expect(bad.status).toBe(400);
    const badForm = await api().post('/api/pharmacy/drugs').set(auth(pharmacist)).send({ name: `ZzTest ${stamp} Form`, form: 'GAS', unitPriceKobo: 100 });
    expect(badForm.status).toBe(400);

    const a = await api().post('/api/pharmacy/drugs').set(auth(pharmacist)).send({ name: `ZzTest ${stamp} Paracetamol`, genericName: 'Paracetamol', form: 'TABLET', strength: '500mg', unitPriceKobo: 15000, reorderLevel: 5 });
    expect(a.status).toBe(201);
    drugAId = a.body.data.drug.id;

    const b = await api().post('/api/pharmacy/drugs').set(auth(pharmacist)).send({ name: `ZzTest ${stamp} Amoxicillin`, form: 'CAPSULE', strength: '250mg', unitPriceKobo: 30000, reorderLevel: 3 });
    expect(b.status).toBe(201);
    drugBId = b.body.data.drug.id;

    const dup = await api().post('/api/pharmacy/drugs').set(auth(pharmacist)).send({ name: `zztest ${stamp} paracetamol`, form: 'TABLET', strength: '500mg', unitPriceKobo: 12000 });
    expect(dup.status).toBe(409);

    const patched = await api().patch(`/api/pharmacy/drugs/${drugBId}`).set(auth(pharmacist)).send({ unitPriceKobo: 30000, reorderLevel: 4 });
    expect(patched.status).toBe(200);
    expect(patched.body.data.drug.reorderLevel).toBe(4);

    const missing = await api().patch('/api/pharmacy/drugs/does-not-exist').set(auth(pharmacist)).send({ reorderLevel: 2 });
    expect(missing.status).toBe(404);
  });

  it('receives stock batches and flags low stock and near-expiry units', async () => {
    const day = 86_400_000;
    const expired = await api().post(`/api/pharmacy/drugs/${drugAId}/stock`).set(auth(pharmacist)).send({ batchNumber: 'OLD', quantity: 5, expiryDate: new Date(Date.now() - day).toISOString() });
    expect(expired.status).toBe(400);
    const zero = await api().post(`/api/pharmacy/drugs/${drugAId}/stock`).set(auth(pharmacist)).send({ batchNumber: 'ZERO', quantity: 0, expiryDate: new Date(Date.now() + 90 * day).toISOString() });
    expect(zero.status).toBe(400);

    // drugA starts at reorder level 5: 5 units trips the low-stock alert.
    const late = await api().post(`/api/pharmacy/drugs/${drugAId}/stock`).set(auth(pharmacist)).send({ batchNumber: 'A-LATE', quantity: 5, expiryDate: new Date(Date.now() + 180 * day).toISOString() });
    expect(late.status).toBe(201);
    expect(late.body.data.drug.lowStock).toBe(true);

    const early = await api().post(`/api/pharmacy/drugs/${drugAId}/stock`).set(auth(pharmacist)).send({ batchNumber: 'A-EARLY', quantity: 10, expiryDate: new Date(Date.now() + 20 * day).toISOString() });
    expect(early.status).toBe(201);
    const topUp = await api().post(`/api/pharmacy/drugs/${drugAId}/stock`).set(auth(pharmacist)).send({ batchNumber: 'a-early', quantity: 2, expiryDate: new Date(Date.now() + 20 * day).toISOString() });
    expect(topUp.status).toBe(201);
    expect(topUp.body.data.drug.batches.length).toBe(2); // same batch + expiry merges instead of duplicating
    expect(topUp.body.data.drug.totalStock).toBe(17);
    expect(topUp.body.data.drug.expiringSoonUnits).toBe(12);
    expect(topUp.body.data.drug.lowStock).toBe(false);

    const stockB = await api().post(`/api/pharmacy/drugs/${drugBId}/stock`).set(auth(pharmacist)).send({ batchNumber: 'B-1', quantity: 20, expiryDate: new Date(Date.now() + 365 * day).toISOString() });
    expect(stockB.status).toBe(201);
    expect(stockB.body.data.drug.totalStock).toBe(20);

    const inv = await api().get(`/api/pharmacy/inventory?search=${encodeURIComponent(`ZzTest ${stamp}`)}`).set(auth(pharmacist));
    expect(inv.status).toBe(200);
    const row = inv.body.data.drugs.find((d: any) => d.id === drugAId);
    expect(row.totalStock).toBe(17);
    expect(inv.body.data.alerts.expiringSoon.some((d: any) => d.id === drugAId)).toBe(true);
  });

  it('doctor prescribes from the formulary; unpaid medication cannot be dispensed', async () => {
    const { rx, sent } = await prescribeAndSend(cashPatientUserId, { drugId: drugAId, quantity: 3, frequency: 'TDS', instructions: 'After meals' });
    expect(rx.status).toBe(201);
    expect(rx.body.data.prescription.drug.id).toBe(drugAId);
    expect(rx.body.data.prescription.quantity).toBe(3);
    expect(rx.body.data.prescription.visitId).toBe(cashVisitId);
    expect(sent.status).toBe(201);
    expect(sent.body.data.dispense.status).toBe('PENDING');
    expect(sent.body.data.dispense.paymentCleared).toBe(false);
    expect(sent.body.data.dispense.invoiceStatus).toBe('ISSUED');

    // Sending twice is refused; so is prescribing a quantity of 0.
    const again = await api().post(`/api/prescriptions/${rx.body.data.prescription.id}/send-to-pharmacy`).set(auth(doctor)).send({});
    expect(again.status).toBe(409);
    const badQty = await api().post('/api/prescriptions').set(auth(doctor)).send({ patientId: cashPatientUserId, drugId: drugAId, quantity: 0, frequency: 'OD' });
    expect(badQty.status).toBe(400);

    const queue = await api().get('/api/pharmacy/queue').set(auth(pharmacist));
    const row = queue.body.data.dispenses.find((d: any) => d.id === sent.body.data.dispense.id);
    expect(row).toBeTruthy();
    expect(row.payment.cleared).toBe(false);
    expect(row.stockOnHand).toBe(17);
    expect(row.patient.name).toBe('Cash Patient');

    const blocked = await api().post(`/api/pharmacy/dispenses/${row.id}/dispense`).set(auth(pharmacist)).send({});
    expect(blocked.status).toBe(402);
    expect(blocked.body.details.code).toBe('PAYMENT_REQUIRED');

    const invRow = await prisma.drug.findUniqueOrThrow({ where: { id: drugAId }, include: { batches: true } });
    expect(invRow.batches.reduce((s, b) => s + b.quantityOnHand, 0)).toBe(17);
  });

  it('dispenses only after payment: partial then full, earliest-expiry batch first, no double dispense', async () => {
    const queue = await api().get('/api/pharmacy/queue').set(auth(pharmacist));
    const row = queue.body.data.dispenses.find((d: any) => d.patient?.name === 'Cash Patient' && d.medication.frequency === 'TDS');
    expect(row).toBeTruthy();
    const invoiceId = row.payment.invoiceId as string;

    const pay = await api().post(`/api/billing/invoices/${invoiceId}/payments`).set(auth(frontDesk)).send({ amountKobo: 45000, method: 'CASH' });
    expect(pay.status).toBe(201);
    expect(pay.body.data.invoice.status).toBe('PAID');

    const afterPay = await api().get(`/api/pharmacy/dispenses/${row.id}`).set(auth(pharmacist));
    expect(afterPay.body.data.dispense.payment.cleared).toBe(true);

    const tooMany = await api().post(`/api/pharmacy/dispenses/${row.id}/dispense`).set(auth(pharmacist)).send({ quantity: 4 });
    expect(tooMany.status).toBe(400);
    const badQty = await api().post(`/api/pharmacy/dispenses/${row.id}/dispense`).set(auth(pharmacist)).send({ quantity: 1.5 });
    expect(badQty.status).toBe(400);

    const first = await api().post(`/api/pharmacy/dispenses/${row.id}/dispense`).set(auth(pharmacist)).send({ quantity: 2, notes: 'Two given now' });
    expect(first.status).toBe(200);
    expect(first.body.data.dispense.status).toBe('PARTIAL');
    expect(first.body.data.dispense.quantityDispensed).toBe(2);
    expect(first.body.data.dispense.items[0].batchNumber).toBe('A-EARLY'); // FEFO: 20-day batch goes before the 180-day batch
    expect(first.body.data.dispense.items[0].quantity).toBe(2);

    // No quantity given: the remaining 1 comes from the same earliest-expiry batch.
    const second = await api().post(`/api/pharmacy/dispenses/${row.id}/dispense`).set(auth(pharmacist)).send({});
    expect(second.status).toBe(200);
    expect(second.body.data.dispense.status).toBe('DISPENSED');
    expect(second.body.data.dispense.quantityDispensed).toBe(3);
    expect(second.body.data.dispense.items.length).toBe(2); // the item from the first partial handout is kept in the record
    expect(second.body.data.dispense.items[1].batchNumber).toBe('A-EARLY');
    expect(second.body.data.dispense.items[1].quantity).toBe(1);
    expect(second.body.data.visitCompleted).toBe(false); // the cash visit is still in consultation, not awaiting pharmacy

    const repeat = await api().post(`/api/pharmacy/dispenses/${row.id}/dispense`).set(auth(pharmacist)).send({});
    expect(repeat.status).toBe(409);

    const stock = await prisma.drug.findUniqueOrThrow({ where: { id: drugAId }, include: { batches: true } });
    const byBatch = Object.fromEntries(stock.batches.map((b) => [b.batchNumber, b.quantityOnHand]));
    expect(byBatch['A-EARLY']).toBe(9); // 12 - 2 - 1
    expect(byBatch['A-LATE']).toBe(5);
  });

  it('refuses to dispense more than the stock on hand and leaves stock untouched', async () => {
    const { rx, sent } = await prescribeAndSend(cashPatientUserId, { drugId: drugAId, quantity: 20, frequency: 'STAT' });
    expect(rx.status).toBe(201);
    expect(sent.status).toBe(201);
    const dispenseId = sent.body.data.dispense.id as string;
    const invoiceId = sent.body.data.dispense.invoiceId as string;
    const pay = await api().post(`/api/billing/invoices/${invoiceId}/payments`).set(auth(frontDesk)).send({ amountKobo: 300000, method: 'CASH' });
    expect(pay.status).toBe(201);

    const short = await api().post(`/api/pharmacy/dispenses/${dispenseId}/dispense`).set(auth(pharmacist)).send({});
    expect(short.status).toBe(409);
    expect(short.body.details.code).toBe('INSUFFICIENT_STOCK');

    const after = await api().get(`/api/pharmacy/dispenses/${dispenseId}`).set(auth(pharmacist));
    expect(after.body.data.dispense.status).toBe('PENDING');
    expect(after.body.data.dispense.quantityDispensed).toBe(0);
    expect(after.body.data.dispense.items).toEqual([]);
    const stock = await prisma.stockBatch.aggregate({ where: { drugId: drugAId }, _sum: { quantityOnHand: true } });
    expect(stock._sum.quantityOnHand).toBe(14); // untouched: 9 + 5
  });

  it('HMO patient: no pocket payment once the claim is approved; visit waits as AWAITING_PHARMACY until dispensed', async () => {
    const { rx, sent } = await prescribeAndSend(hmoPatientUserId, { drugId: drugBId, quantity: 2, frequency: 'BD' });
    expect(rx.status).toBe(201);
    expect(rx.body.data.prescription.visitId).toBe(hmoVisitId);
    expect(sent.status).toBe(201);
    const dispenseId = sent.body.data.dispense.id as string;
    const invoiceId = sent.body.data.dispense.invoiceId as string;
    expect(sent.body.data.dispense.invoiceStatus).toBe('ISSUED');
    expect(sent.body.data.dispense.paymentCleared).toBe(false);

    const invoice = await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId }, include: { items: true } });
    expect(invoice.isHmo).toBe(true);
    expect(invoice.claimStatus).toBe('PENDING');
    expect(invoice.totalKobo).toBe(60000);
    expect(invoice.items.some((i) => i.category === 'MEDICATION' && i.unitPriceKobo === 30000)).toBe(true);

    // Not yet approved: pharmacy is told to wait for the HMO, not to ask the patient for money.
    const waiting = await api().post(`/api/pharmacy/dispenses/${dispenseId}/dispense`).set(auth(pharmacist)).send({});
    expect(waiting.status).toBe(402);
    expect(waiting.body.details.code).toBe('PAYMENT_REQUIRED');
    expect(waiting.body.message).toMatch(/Awaiting HMO approval/);

    // Accounts submit the claim to the HMO, then record the approval.
    const submit = await api().post(`/api/billing/invoices/${invoiceId}/claim`).set(auth(accounts)).send({ action: 'submit' });
    expect(submit.status).toBe(200);
    expect(submit.body.data.invoice.claimStatus).toBe('SUBMITTED');
    const approve = await api().post(`/api/billing/invoices/${invoiceId}/claim`).set(auth(accounts)).send({ action: 'approve', approvedAmountKobo: 60000, claimNote: 'Approved in full' });
    expect(approve.status).toBe(200);
    expect(approve.body.data.invoice.claimStatus).toBe('APPROVED');

    // The doctor signs off the consultation: the visit stays open because medication is pending.
    const complete = await api().post(`/api/visits/${hmoVisitId}/complete`).set(auth(doctor)).send({ signAndComplete: true });
    expect(complete.status).toBe(200);
    expect(complete.body.data.visit.status).toBe('AWAITING_PHARMACY');

    const partial = await api().post(`/api/pharmacy/dispenses/${dispenseId}/dispense`).set(auth(pharmacist)).send({ quantity: 1 });
    expect(partial.status).toBe(200);
    expect(partial.body.data.dispense.status).toBe('PARTIAL');
    expect(partial.body.data.visitCompleted).toBe(false);

    const done = await api().post(`/api/pharmacy/dispenses/${dispenseId}/dispense`).set(auth(pharmacist)).send({});
    expect(done.status).toBe(200);
    expect(done.body.data.dispense.status).toBe('DISPENSED');
    expect(done.body.data.dispense.quantityDispensed).toBe(2);
    expect(done.body.data.visitCompleted).toBe(true);

    const visit = await prisma.visit.findUniqueOrThrow({ where: { id: hmoVisitId } });
    expect(visit.status).toBe('COMPLETED');
    const pocket = await prisma.payment.aggregate({ where: { invoiceId }, _sum: { amountKobo: true } });
    expect(pocket._sum.amountKobo ?? 0).toBe(0); // HMO patient paid nothing from pocket
    const stockB = await prisma.stockBatch.findFirstOrThrow({ where: { drugId: drugBId } });
    expect(stockB.quantityOnHand).toBe(18);
  });

  it('reports pharmacy activity and low-stock/expiry alerts', async () => {
    const res = await api().get('/api/pharmacy/reports').set(auth(pharmacist));
    expect(res.status).toBe(200);
    const data = res.body.data;
    expect(Array.isArray(data.recentDispenses)).toBe(true);
    expect(data.recentDispenses.length).toBeGreaterThanOrEqual(2);
    expect(data.activity.pendingDispenses).toBeGreaterThanOrEqual(1); // the unpaid/unsupplied 20-unit prescription stays pending
    expect(data.activity.unitsDispensedToday).toBeGreaterThanOrEqual(5); // 2 + 1 + 2 units of the two completed prescriptions
    expect(data.activity.topDispensed.length).toBeGreaterThanOrEqual(1);
    expect(data.stock.expiringSoon.some((d: any) => d.id === drugAId && d.units >= 9)).toBe(true);
    expect(data.finance.revenueTodayKobo).toBeGreaterThanOrEqual(45000); // the cash patient's medication payment
    const inv = await api().get(`/api/pharmacy/inventory?search=${encodeURIComponent(`ZzTest ${stamp}`)}`).set(auth(pharmacist));
    expect(inv.status).toBe(200);
    const row = inv.body.data.drugs.find((d: any) => d.id === drugBId);
    expect(row.totalStock).toBe(18);
    expect(row.lowStock).toBe(false);
    expect(inv.body.data.alerts.lowStock.some((d: any) => d.id === drugBId)).toBe(false);
  });

  it('payment gate rules (unit)', () => {
    const inv = (over: Record<string, any> = {}) => ({
      status: 'ISSUED', isHmo: false, claimStatus: 'NONE', claimApprovedAmountKobo: null,
      totalKobo: 100_000, amountPaidKobo: 0, ...over,
    }) as any;
    expect(pharmacyPaymentGate(null).cleared).toBe(false);
    expect(pharmacyPaymentGate(inv({ status: 'VOID' })).cleared).toBe(false);
    expect(pharmacyPaymentGate(inv({ amountPaidKobo: 100_000 })).cleared).toBe(true);
    expect(pharmacyPaymentGate(inv()).cleared).toBe(false);
    expect(pharmacyPaymentGate(inv({ isHmo: true, claimStatus: 'SUBMITTED' }))).toMatchObject({ cleared: false, reason: expect.stringMatching(/Awaiting HMO approval/) });
    expect(pharmacyPaymentGate(inv({ isHmo: true, claimStatus: 'REJECTED' }))).toMatchObject({ cleared: false, reason: expect.stringMatching(/rejected/) });
    // Zero approval covers nothing: the full balance is still due from the patient.
    expect(pharmacyPaymentGate(inv({ isHmo: true, claimStatus: 'APPROVED', claimApprovedAmountKobo: 0 }))).toMatchObject({ cleared: false, reason: expect.stringMatching(/Collect/) });
    expect(pharmacyPaymentGate(inv({ isHmo: true, claimStatus: 'APPROVED', claimApprovedAmountKobo: 100_000 })).cleared).toBe(true);
    expect(pharmacyPaymentGate(inv({ isHmo: true, claimStatus: 'SETTLED', claimApprovedAmountKobo: 100_000 })).cleared).toBe(true);
    // Partial approval: the uncovered part must be paid before collection.
    const partial = inv({ isHmo: true, claimStatus: 'APPROVED', claimApprovedAmountKobo: 60_000 });
    expect(pharmacyPaymentGate(partial)).toMatchObject({ cleared: false, reason: expect.stringMatching(/Collect/) });
    expect(pharmacyPaymentGate({ ...partial, amountPaidKobo: 40_000 }).cleared).toBe(true);
    // Already paid in full: never blocked.
    expect(pharmacyPaymentGate(inv({ isHmo: true, claimStatus: 'APPROVED', claimApprovedAmountKobo: 10_000, amountPaidKobo: 100_000 })).cleared).toBe(true);
  });
});
