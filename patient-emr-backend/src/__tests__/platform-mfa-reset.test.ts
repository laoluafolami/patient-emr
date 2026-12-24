import request from 'supertest';
import bcrypt from 'bcryptjs';
import app from '../app';
import prisma from '../lib/prisma';
import { sendEmail } from '../utils/email';

jest.mock('../utils/email', () => {
  const actual = jest.requireActual('../utils/email');
  return { ...actual, sendEmail: jest.fn().mockResolvedValue('http://preview.test/inbox') };
});

const api = () => request(app);
const sendEmailMock = sendEmail as jest.Mock;

describe('Platform owner: reset a clinic administrator\'s MFA (break-glass)', () => {
  const runId = Date.now().toString(36);
  const ownerPassword = 'Owner#Pass123';
  const adminPassword = 'CareStre@m2026!';
  const adminEmail = `mfa.admin.${runId}@emr.test`;
  const doctorEmail = `mfa.doctor.${runId}@emr.test`;
  const otherAdminEmail = `mfa.other.${runId}@emr.test`;
  const createdOrgIds: string[] = [];
  const createdUserIds: string[] = [];
  let clinicId = '';
  let otherClinicId = '';
  let adminId = '';
  let doctorId = '';
  let ownerToken = '';
  let supportToken = '';
  let otherAdminToken = '';

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const resetUrl = (orgId: string, userId: string) => `/api/platform/clinics/${orgId}/admins/${userId}/reset-mfa`;

  const login = (email: string, password: string) => api().post('/api/auth/login').send({ email, password });

  beforeAll(async () => {
    const hash = (pw: string) => bcrypt.hash(pw, 10);
    const clinic = await prisma.organisation.create({ data: { name: `MFA Clinic ${runId}`, slug: `mfa-clinic-${runId}`, plan: 'STARTER', status: 'TRIALING' } });
    const other = await prisma.organisation.create({ data: { name: `MFA Other ${runId}`, slug: `mfa-other-${runId}`, plan: 'STARTER', status: 'TRIALING' } });
    clinicId = clinic.id;
    otherClinicId = other.id;
    createdOrgIds.push(clinicId, otherClinicId);

    const owner = await prisma.user.create({
      data: { email: `mfa.platform.owner.${runId}@emr.test`, password: await hash(ownerPassword), firstName: 'Platform', lastName: 'Owner', role: 'PLATFORM_OWNER', organisationId: 'org_platform', status: 'ACTIVE', emailVerified: true },
    });
    const support = await prisma.user.create({
      data: { email: `mfa.platform.support.${runId}@emr.test`, password: await hash(ownerPassword), firstName: 'Platform', lastName: 'Support', role: 'PLATFORM_SUPPORT', organisationId: 'org_platform', status: 'ACTIVE', emailVerified: true },
    });
    const admin = await prisma.user.create({
      data: {
        email: adminEmail, password: await hash(adminPassword), firstName: 'Locked', lastName: 'Admin', role: 'ADMIN', organisationId: clinicId, status: 'ACTIVE', emailVerified: true,
        mfaEnabled: true, mfaSecret: 'encrypted-secret-placeholder', failedLoginAttempts: 5, lockedUntil: new Date(Date.now() + 15 * 60 * 1000),
      },
    });
    const doctor = await prisma.user.create({
      data: { email: doctorEmail, password: await hash(adminPassword), firstName: 'Mfa', lastName: 'Doctor', role: 'DOCTOR', organisationId: clinicId, status: 'ACTIVE', emailVerified: true },
    });
    const otherAdmin = await prisma.user.create({
      data: { email: otherAdminEmail, password: await hash(adminPassword), firstName: 'Other', lastName: 'Admin', role: 'ADMIN', organisationId: otherClinicId, status: 'ACTIVE', emailVerified: true },
    });
    adminId = admin.id;
    doctorId = doctor.id;
    createdUserIds.push(owner.id, support.id, adminId, doctorId, otherAdmin.id);

    await prisma.mfaRecoveryCode.createMany({ data: [1, 2, 3].map((n) => ({ userId: adminId, codeHash: `hash-${n}` })) });
    await prisma.session.createMany({
      data: [0, 1].map((n) => ({ userId: adminId, token: `mfa-admin-session-${n}-${runId}`, expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000) })),
    });

    ownerToken = (await login(owner.email, ownerPassword)).body.data.token;
    supportToken = (await login(support.email, ownerPassword)).body.data.token;
    otherAdminToken = (await login(otherAdminEmail, adminPassword)).body.data.token;
  });

  afterAll(async () => {
    try {
      const users = await prisma.user.findMany({ where: { id: { in: createdUserIds } }, select: { email: true } });
      await prisma.platformAuditLog.deleteMany({ where: { OR: [{ actorEmail: { in: users.map((u) => u.email) } }, { targetId: { in: createdUserIds } }] } });
      await prisma.activityLog.deleteMany({ where: { organisationId: { in: createdOrgIds } } });
      await prisma.mfaRecoveryCode.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.session.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
      await prisma.organisation.deleteMany({ where: { id: { in: createdOrgIds } } });
    } catch (e) {
      console.error('cleanup error', e);
    }
    await prisma.$disconnect();
  });

  const adminState = async () => {
    const [user, codes, sessions] = await Promise.all([
      prisma.user.findUnique({ where: { id: adminId }, select: { mfaEnabled: true, mfaSecret: true, mfaPendingSecret: true, failedLoginAttempts: true, lockedUntil: true } }),
      prisma.mfaRecoveryCode.count({ where: { userId: adminId } }),
      prisma.session.count({ where: { userId: adminId } }),
    ]);
    return { user: user!, codes, sessions };
  };

  it('refuses support staff, clinic admins and unauthenticated callers', async () => {
    const asSupport = await api().post(resetUrl(clinicId, adminId)).set(auth(supportToken)).send({ password: ownerPassword });
    expect(asSupport.status).toBe(403);
    const asClinicAdmin = await api().post(resetUrl(clinicId, adminId)).set(auth(otherAdminToken)).send({ password: adminPassword });
    expect(asClinicAdmin.status).toBe(403);
    const anonymous = await api().post(resetUrl(clinicId, adminId)).send({ password: ownerPassword });
    expect(anonymous.status).toBe(401);
    expect((await adminState()).user.mfaEnabled).toBe(true);
  });

  it('rejects a missing or wrong owner password without touching the account', async () => {
    const missing = await api().post(resetUrl(clinicId, adminId)).set(auth(ownerToken)).send({});
    expect(missing.status).toBe(400);
    const wrong = await api().post(resetUrl(clinicId, adminId)).set(auth(ownerToken)).send({ password: 'NotMyPassword1!' });
    expect(wrong.status).toBe(403);
    expect(wrong.body.message).toMatch(/password is incorrect/i);

    const state = await adminState();
    expect(state.user.mfaEnabled).toBe(true);
    expect(state.user.mfaSecret).toBe('encrypted-secret-placeholder');
    expect(state.codes).toBe(3);
  });

  it('rejects a target that is not an admin of the named clinic', async () => {
    const notAdmin = await api().post(resetUrl(clinicId, doctorId)).set(auth(ownerToken)).send({ password: ownerPassword });
    expect(notAdmin.status).toBe(400);
    expect(notAdmin.body.message).toMatch(/administrator accounts/i);

    // The clinic in the path must own the account: the other clinic's admin is "not found" here.
    const wrongClinic = await api().post(resetUrl(clinicId, createdUserIds[0])).set(auth(ownerToken)).send({ password: ownerPassword });
    expect(wrongClinic.status).toBe(404);

    // A non-admin can still be found by id when the org matches, but the role check stops it.
    const otherClinicMismatch = await api().post(resetUrl(otherClinicId, adminId)).set(auth(ownerToken)).send({ password: ownerPassword });
    expect(otherClinicMismatch.status).toBe(404);
  });

  it('resets MFA and lockout, revokes sessions, emails the admin and records both audit trails', async () => {
    sendEmailMock.mockClear();
    const res = await api().post(resetUrl(clinicId, adminId)).set(auth(ownerToken)).send({ password: ownerPassword });
    expect(res.status).toBe(200);
    expect(res.body.data.message).toMatch(/reset for Locked Admin/i);
    expect(res.body.data.emailSent).toBe(true);

    const state = await adminState();
    expect(state.user).toEqual({ mfaEnabled: false, mfaSecret: null, mfaPendingSecret: null, failedLoginAttempts: 0, lockedUntil: null });
    expect(state.codes).toBe(0);
    expect(state.sessions).toBe(0);

    const platformAudit = await prisma.platformAuditLog.findFirst({ where: { targetId: adminId, action: 'CLINIC_ADMIN_MFA_RESET' } });
    expect(platformAudit).not.toBeNull();
    expect(platformAudit!.metadata).toMatchObject({ email: adminEmail, organisationId: clinicId });
    expect(platformAudit!.actorEmail).toContain(`mfa.platform.owner.${runId}`);

    const clinicAudit = await prisma.activityLog.findFirst({ where: { organisationId: clinicId, resourceId: adminId, action: 'ADMIN_MFA_RESET' } });
    expect(clinicAudit).not.toBeNull();
    expect(JSON.parse(clinicAudit!.details || '{}')).toMatchObject({ targetEmail: adminEmail, by: 'platform_owner' });

    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    const mail = sendEmailMock.mock.calls[0][0];
    expect(mail.to).toBe(adminEmail);
    expect(mail.subject).toMatch(/Two-factor authentication was reset/i);
    expect(mail.html).toContain(`MFA Clinic ${runId}`);
    expect(mail.html).toContain('Locked');

    // The locked-out admin can now sign in with just their password.
    const after = await login(adminEmail, adminPassword);
    expect(after.status).toBe(200);
    expect(after.body.data.token).toBeTruthy();
    expect(after.body.data.mfaRequired).toBeFalsy();

    // A second reset is refused because MFA is already off.
    const again = await api().post(resetUrl(clinicId, adminId)).set(auth(ownerToken)).send({ password: ownerPassword });
    expect(again.status).toBe(400);
    expect(again.body.message).toMatch(/not enabled/i);
  });

  it('exposes MFA status and remaining recovery codes in the clinic detail for the console', async () => {
    const doctor = await prisma.user.findUnique({ where: { id: doctorId } });
    expect(doctor).not.toBeNull();
    await prisma.user.update({ where: { id: doctorId }, data: { mfaEnabled: true, mfaSecret: 'x' } });
    await prisma.mfaRecoveryCode.createMany({ data: [{ userId: doctorId, codeHash: 'd1' }, { userId: doctorId, codeHash: 'd2', usedAt: new Date() }] });
    const res = await api().get(`/api/platform/clinics/${clinicId}`).set(auth(supportToken));
    expect(res.status).toBe(200);
    const adminRow = res.body.data.staff.find((u: any) => u.id === adminId);
    const doctorRow = res.body.data.staff.find((u: any) => u.id === doctorId);
    expect(adminRow).toMatchObject({ mfaEnabled: false, recoveryCodesRemaining: 0 });
    expect(doctorRow).toMatchObject({ mfaEnabled: true, recoveryCodesRemaining: 1 });
  });
});
