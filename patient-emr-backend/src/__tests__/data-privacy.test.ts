import request from 'supertest';
import bcrypt from 'bcryptjs';
import fs from 'fs';
import app from '../app';
import prisma from '../lib/prisma';
import { sendEmail } from '../utils/email';
import { exportFilePath } from '../utils/dataExport';

jest.mock('../utils/email', () => {
  const actual = jest.requireActual('../utils/email');
  return { ...actual, sendEmail: jest.fn().mockResolvedValue('http://preview.test/inbox') };
});

const api = () => request(app);
const sendEmailMock = sendEmail as jest.Mock;

describe('Tenant data export, clinic closure and platform owner data requests', () => {
  const runId = Date.now().toString(36);
  const password = 'CareStre@m2026!';
  const ownerPassword = 'Owner#Pass123';
  const adminAEmail = `dp.admin.a.${runId}@emr.test`;
  const doctorAEmail = `dp.doctor.a.${runId}@emr.test`;
  const adminBEmail = `dp.admin.b.${runId}@emr.test`;
  const ownerEmail = `dp.owner.${runId}@emr.test`;
  const supportEmail = `dp.support.${runId}@emr.test`;
  const orgIds: string[] = [];
  const userIds: string[] = [];
  let orgA = { id: '', name: '', slug: '' };
  let orgB = { id: '', name: '', slug: '' };
  let adminAToken = '';
  let doctorAToken = '';
  let adminBToken = '';
  let ownerToken = '';
  let supportToken = '';

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const login = (email: string, pw: string) => api().post('/api/auth/login').send({ email, password: pw });

  const waitForExport = async (token: string, id: string) => {
    for (let i = 0; i < 80; i += 1) {
      const res = await api().get('/api/data-exports').set(auth(token));
      const found = (res.body?.data?.exports ?? []).find((e: { id: string }) => e.id === id);
      if (found && found.status !== 'PROCESSING') return found;
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error('Export did not finish in time');
  };

  beforeAll(async () => {
    const hash = (pw: string) => bcrypt.hash(pw, 10);
    const a = await prisma.organisation.create({ data: { name: `DP Clinic A ${runId}`, slug: `dp-a-${runId}`, plan: 'STARTER', status: 'ACTIVE', dataRetentionDays: 30, billingEmail: adminAEmail } });
    const b = await prisma.organisation.create({ data: { name: `DP Clinic B ${runId}`, slug: `dp-b-${runId}`, plan: 'STARTER', status: 'ACTIVE', dataRetentionDays: 90, billingEmail: adminBEmail } });
    orgA = { id: a.id, name: a.name, slug: a.slug };
    orgB = { id: b.id, name: b.name, slug: b.slug };
    orgIds.push(a.id, b.id);

    const mk = (email: string, role: string, organisationId: string | null, pw: string) => prisma.user.create({
      data: { email, password: pw, firstName: 'DP', lastName: role, role: role as never, organisationId: organisationId ?? undefined, status: 'ACTIVE', emailVerified: true },
    });
    const adminA = await mk(adminAEmail, 'ADMIN', a.id, await hash(password));
    const doctorA = await mk(doctorAEmail, 'DOCTOR', a.id, await hash(password));
    const adminB = await mk(adminBEmail, 'ADMIN', b.id, await hash(password));
    const owner = await mk(ownerEmail, 'PLATFORM_OWNER', null, await hash(ownerPassword));
    const support = await mk(supportEmail, 'PLATFORM_SUPPORT', null, await hash(ownerPassword));
    userIds.push(adminA.id, doctorA.id, adminB.id, owner.id, support.id);

    // One patient in clinic B so the purge has identifiable data to remove.
    const patient = await mk(`dp.patient.b.${runId}@emr.test`, 'PATIENT', b.id, await hash(password));
    userIds.push(patient.id);
    await prisma.patientProfile.create({ data: { userId: patient.id, patientId: `DP-${runId}` } });

    adminAToken = (await login(adminAEmail, password)).body.data.token;
    doctorAToken = (await login(doctorAEmail, password)).body.data.token;
    adminBToken = (await login(adminBEmail, password)).body.data.token;
    ownerToken = (await login(ownerEmail, ownerPassword)).body.data.token;
    supportToken = (await login(supportEmail, ownerPassword)).body.data.token;
  });

  afterAll(async () => {
    try {
      await prisma.dataExport.deleteMany({ where: { organisationId: { in: orgIds } } });
      await prisma.activityLog.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.platformAuditLog.deleteMany({ where: { OR: [{ actorEmail: { in: [ownerEmail, supportEmail] } }, { targetId: { in: orgIds } }] } });
      await prisma.patientProfile.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      await prisma.organisation.deleteMany({ where: { id: { in: orgIds } } });
    } catch (e) {
      console.error('cleanup failed', e);
    }
    await prisma.$disconnect();
  });

  afterEach(() => { sendEmailMock.mockClear(); });

  describe('tenant export', () => {
    it('is admin-only and requires the admin to re-enter their password', async () => {
      const asDoctor = await api().post('/api/data-exports').set(auth(doctorAToken)).send({ password });
      expect(asDoctor.status).toBe(403);

      const noPassword = await api().post('/api/data-exports').set(auth(adminAToken)).send({});
      expect(noPassword.status).toBe(400);

      const wrongPassword = await api().post('/api/data-exports').set(auth(adminAToken)).send({ password: 'not-my-password' });
      expect(wrongPassword.status).toBe(403);
      expect(wrongPassword.body.details?.code ?? wrongPassword.body.code).toBe('WRONG_PASSWORD');
    });

    it('builds a zip bundle that only the owning clinic can download', async () => {
      const created = await api().post('/api/data-exports').set(auth(adminAToken)).send({ password });
      expect(created.status).toBe(202);
      const id = created.body.data.export.id as string;

      const done = await waitForExport(adminAToken, id);
      expect(done.status).toBe('READY');
      expect(done.downloadCount).toBe(0);

      // Another clinic's admin cannot see or download it.
      const otherList = await api().get('/api/data-exports').set(auth(adminBToken));
      expect((otherList.body.data.exports as Array<{ id: string }>).some((e) => e.id === id)).toBe(false);
      const otherDownload = await api().get(`/api/data-exports/${id}/download`).set(auth(adminBToken));
      expect(otherDownload.status).toBe(404);

      const fileRes = await api().get(`/api/data-exports/${id}/download`).set(auth(adminAToken)).buffer(true).parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
      expect(fileRes.status).toBe(200);
      expect(Buffer.isBuffer(fileRes.body)).toBe(true);
      expect((fileRes.body as Buffer).subarray(0, 2).toString('latin1')).toBe('PK');

      const after = await prisma.dataExport.findUnique({ where: { id } });
      expect(after?.downloadCount).toBe(1);

      // Remove the archive now that it has been checked so tests leave nothing behind.
      const stored = after?.storedName;
      if (stored) fs.rmSync(exportFilePath(stored), { force: true });
    });

    it('refuses a second export while one is still being prepared', async () => {
      const first = await api().post('/api/data-exports').set(auth(adminAToken)).send({ password });
      expect(first.status).toBe(202);
      const second = await api().post('/api/data-exports').set(auth(adminAToken)).send({ password });
      expect(second.status).toBe(409);
      const done = await waitForExport(adminAToken, first.body.data.export.id);
      expect(done.status).toBe('READY');
      if (done.storedName) fs.rmSync(exportFilePath(done.storedName), { force: true });
    });
  });

  describe('clinic closure request and read-only grace period', () => {
    it('requires a password, sets the grace period from the chosen retention and makes the clinic read-only', async () => {
      const wrong = await api().post('/api/data-exports/closure').set(auth(adminAToken)).send({ password: 'nope', reason: 'closing' });
      expect(wrong.status).toBe(403);

      const res = await api().post('/api/data-exports/closure').set(auth(adminAToken)).send({ password, reason: 'Moving to another system' });
      expect(res.status).toBe(200);
      const purgeAfter = new Date(res.body.data.closurePurgeAfter).getTime();
      const days = (purgeAfter - Date.now()) / (24 * 60 * 60 * 1000);
      expect(days).toBeGreaterThan(29.5);
      expect(days).toBeLessThanOrEqual(30.1);

      // Writes are refused with ORG_READ_ONLY, reads and exports still work.
      const write = await api().post('/api/patients').set(auth(adminAToken)).send({ firstName: 'Blocked', lastName: 'Patient' });
      expect(write.status).toBe(403);
      expect(write.body.code ?? write.body.details?.code).toBe('ORG_READ_ONLY');

      const read = await api().get('/api/data-exports').set(auth(adminAToken));
      expect(read.status).toBe(200);

      // A second closure request is a conflict.
      const again = await api().post('/api/data-exports/closure').set(auth(adminAToken)).send({ password });
      expect(again.status).toBe(409);
    });

    it('can be withdrawn by the clinic admin, restoring full access', async () => {
      const wrong = await api().delete('/api/data-exports/closure').set(auth(adminAToken)).send({ password: 'wrong' });
      expect(wrong.status).toBe(403);

      const withdrawn = await api().delete('/api/data-exports/closure').set(auth(adminAToken)).send({ password });
      expect(withdrawn.status).toBe(200);

      const org = await prisma.organisation.findUnique({ where: { id: orgA.id } });
      expect(org?.closureRequestedAt).toBeNull();

      const write = await api().post('/api/patients').set(auth(adminAToken)).send({ firstName: 'Allowed', lastName: 'Patient' });
      expect(write.status).not.toBe(403);
      expect(write.body.code ?? write.body.details?.code).not.toBe('ORG_READ_ONLY');
    });
  });

  describe('platform owner: data requests, restore, legal hold and purge', () => {
    it('lists exports and closures for platform staff, but only the owner can restore or hold', async () => {
      await api().post('/api/data-exports/closure').set(auth(adminAToken)).send({ password, reason: 'Test restore' });

      const list = await api().get('/api/platform/data/requests').set(auth(supportToken));
      expect(list.status).toBe(200);
      expect((list.body.data.closures as Array<{ id: string }>).some((c) => c.id === orgA.id)).toBe(true);
      expect((list.body.data.exports as Array<{ organisationName: string }>).some((e) => e.organisationName === orgA.name)).toBe(true);

      const supportRestore = await api().post(`/api/platform/data/clinics/${orgA.id}/restore`).set(auth(supportToken)).send({ reason: 'nope' });
      expect(supportRestore.status).toBe(403);
      const supportHold = await api().patch(`/api/platform/data/clinics/${orgA.id}/legal-hold`).set(auth(supportToken)).send({ legalHold: true, note: 'x' });
      expect(supportHold.status).toBe(403);
      const supportPurge = await api().post(`/api/platform/data/clinics/${orgA.id}/purge`).set(auth(supportToken)).send({ confirmName: orgA.name });
      expect(supportPurge.status).toBe(403);

      const restored = await api().post(`/api/platform/data/clinics/${orgA.id}/restore`).set(auth(ownerToken)).send({ reason: 'Called the clinic admin' });
      expect(restored.status).toBe(200);
      expect(restored.body.data.closureRequestedAt).toBeNull();
      expect(sendEmailMock).toHaveBeenCalledWith(expect.objectContaining({ to: adminAEmail }));

      const audit = await prisma.platformAuditLog.findFirst({ where: { action: 'CLINIC_CLOSURE_RESTORED', targetId: orgA.id } });
      expect(audit).not.toBeNull();
    });

    it('owner can request an export on behalf of a clinic and must record how the request was verified', async () => {
      const noNote = await api().post(`/api/platform/data/clinics/${orgA.id}/exports`).set(auth(ownerToken)).send({});
      expect(noNote.status).toBe(400);

      const res = await api().post(`/api/platform/data/clinics/${orgA.id}/exports`).set(auth(ownerToken)).send({ note: 'Verified by phone call' });
      expect(res.status).toBe(202);
      const done = await waitForExport(adminAToken, res.body.data.id);
      expect(done.status).toBe('READY');
      if (done.storedName) fs.rmSync(exportFilePath(done.storedName), { force: true });
    });

    it('legal hold blocks an early purge, and purge requires typing the clinic name exactly', async () => {
      const close = await api().post('/api/data-exports/closure').set(auth(adminBToken)).send({ password, reason: 'Closing clinic B' });
      expect(close.status).toBe(200);

      const hold = await api().patch(`/api/platform/data/clinics/${orgB.id}/legal-hold`).set(auth(ownerToken)).send({ legalHold: true, note: 'Dispute open' });
      expect(hold.status).toBe(200);
      expect(hold.body.data.legalHold).toBe(true);

      // Even with the grace period elapsed, a hold blocks deletion.
      await prisma.organisation.update({ where: { id: orgB.id }, data: { closurePurgeAfter: new Date(Date.now() - 1000) } });
      const blocked = await api().post(`/api/platform/data/clinics/${orgB.id}/purge`).set(auth(ownerToken)).send({ confirmName: orgB.name });
      expect(blocked.status).toBe(409);
      expect((await prisma.patientProfile.count({ where: { user: { organisationId: orgB.id } } }))).toBe(1);

      const release = await api().patch(`/api/platform/data/clinics/${orgB.id}/legal-hold`).set(auth(ownerToken)).send({ legalHold: false, note: 'Dispute closed' });
      expect(release.status).toBe(200);

      const wrongName = await api().post(`/api/platform/data/clinics/${orgB.id}/purge`).set(auth(ownerToken)).send({ confirmName: 'not the clinic' });
      expect(wrongName.status).toBe(400);

      // Not yet due: move the due date into the future and confirm the purge is refused.
      await prisma.organisation.update({ where: { id: orgB.id }, data: { closurePurgeAfter: new Date(Date.now() + 24 * 60 * 60 * 1000) } });
      const notDue = await api().post(`/api/platform/data/clinics/${orgB.id}/purge`).set(auth(ownerToken)).send({ confirmName: orgB.name });
      expect(notDue.status).toBe(409);

      await prisma.organisation.update({ where: { id: orgB.id }, data: { closurePurgeAfter: new Date(Date.now() - 1000) } });
      const purged = await api().post(`/api/platform/data/clinics/${orgB.id}/purge`).set(auth(ownerToken)).send({ confirmName: orgB.name });
      expect(purged.status).toBe(200);
      expect(purged.body.data.certificateRef).toMatch(/^DEL-/);

      // Clinic data is gone; the organisation row stays as the deletion certificate.
      expect(await prisma.patientProfile.count({ where: { user: { organisationId: orgB.id } } })).toBe(0);
      expect(await prisma.user.count({ where: { organisationId: orgB.id } })).toBe(0);
      const cert = await prisma.organisation.findUnique({ where: { id: orgB.id } });
      expect(cert).not.toBeNull();
      expect(cert?.purgedAt).not.toBeNull();

      const restorePurged = await api().post(`/api/platform/data/clinics/${orgB.id}/restore`).set(auth(ownerToken)).send({ reason: 'too late' });
      expect(restorePurged.status).toBe(409);
      const exportPurged = await api().post(`/api/platform/data/clinics/${orgB.id}/exports`).set(auth(ownerToken)).send({ note: 'too late' });
      expect(exportPurged.status).toBe(409);

      // Deletion certificate emailed to the clinic admin.
      expect(sendEmailMock).toHaveBeenCalledWith(expect.objectContaining({ to: adminBEmail }));
    });
  });
});
