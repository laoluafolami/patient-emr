import request from 'supertest';
import bcrypt from 'bcryptjs';
import app from '../app';
import prisma from '../lib/prisma';
import { generateToken } from '../utils/jwt';
import { hashOpaqueToken } from '../utils/tokenHash';
import { resetRateLimits } from '../middleware/rateLimit';
import * as emailModule from '../utils/email';

const api = () => request(app);

describe('Security hardening regressions', () => {
  const runId = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const password = 'Strong#Pass123';
  const createdOrgIds: string[] = [];
  const createdUserIds: string[] = [];
  let sendEmailSpy: jest.SpyInstance;

  const makeOrg = async (label: string) => {
    const org = await prisma.organisation.create({
      data: { name: `Secure ${label} ${runId}`, slug: `secure-${label}-${runId}` },
    });
    createdOrgIds.push(org.id);
    return org;
  };

  const makeAdmin = async (organisationId: string, label: string) => {
    const user = await prisma.user.create({
      data: {
        email: `secure.${label}.${runId}@emr.test`,
        password: await bcrypt.hash(password, 10),
        firstName: 'Secure',
        lastName: label,
        role: 'ADMIN',
        organisationId,
        status: 'ACTIVE',
      },
    });
    createdUserIds.push(user.id);
    return user;
  };

  beforeAll(async () => {
    sendEmailSpy = jest.spyOn(emailModule, 'sendEmail').mockResolvedValue(null);
  });

  beforeEach(() => {
    resetRateLimits();
    sendEmailSpy.mockClear();
  });

  afterAll(async () => {
    sendEmailSpy.mockRestore();
    for (const id of createdOrgIds) {
      await prisma.systemSetting.deleteMany({ where: { organisationId: id } }).catch(() => undefined);
      await prisma.activityLog.deleteMany({ where: { organisationId: id } }).catch(() => undefined);
      const users = await prisma.user.findMany({ where: { organisationId: id }, select: { id: true } }).catch(() => []);
      for (const u of users) {
        await prisma.activityLog.deleteMany({ where: { userId: u.id } }).catch(() => undefined);
        await prisma.session.deleteMany({ where: { userId: u.id } }).catch(() => undefined);
        await prisma.user.delete({ where: { id: u.id } }).catch(() => undefined);
      }
      await prisma.organisation.delete({ where: { id } }).catch(() => undefined);
    }
    for (const id of createdUserIds) {
      await prisma.session.deleteMany({ where: { userId: id } }).catch(() => undefined);
      await prisma.user.delete({ where: { id } }).catch(() => undefined);
    }
  });

  it('stores session and password-reset tokens only as SHA-256 digests', async () => {
    const org = await makeOrg('tokens');
    const admin = await makeAdmin(org.id, 'tokens');

    const login = await api().post('/api/auth/login').send({ email: admin.email, password });
    expect(login.status).toBe(200);
    const jwt = login.body.data.token as string;
    const session = await prisma.session.findFirst({ where: { userId: admin.id } });
    expect(session).not.toBeNull();
    expect(session!.token).not.toBe(jwt);
    expect(session!.token).toBe(hashOpaqueToken(jwt));

    // Forgot-password: the raw token exists only in the email body; the database holds its digest.
    const forgot = await api().post('/api/auth/forgot-password').send({ email: admin.email });
    expect(forgot.status).toBe(200);
    expect(sendEmailSpy).toHaveBeenCalledTimes(1);
    const html = String(sendEmailSpy.mock.calls[0][0].html);
    const match = html.match(/reset-password\?token=([a-f0-9]+)/);
    expect(match).not.toBeNull();
    const rawResetToken = match![1];

    const afterForgot = await prisma.user.findUnique({ where: { id: admin.id } });
    expect(afterForgot!.resetToken).toBe(hashOpaqueToken(rawResetToken));
    expect(afterForgot!.resetToken).not.toBe(rawResetToken);

    // A token that only matches the stored digest (not its own digest) is rejected.
    const storedAsToken = await api().post('/api/auth/reset-password').send({
      token: afterForgot!.resetToken,
      password: 'NewStrong#Pass456',
      confirmPassword: 'NewStrong#Pass456',
    });
    expect(storedAsToken.status).toBe(400);

    const reset = await api().post('/api/auth/reset-password').send({
      token: rawResetToken,
      password: 'NewStrong#Pass456',
      confirmPassword: 'NewStrong#Pass456',
    });
    expect(reset.status).toBe(200);

    // The link is single-use, the old session is revoked, and the new password signs in.
    const replay = await api().post('/api/auth/reset-password').send({
      token: rawResetToken,
      password: 'Another#Pass789',
      confirmPassword: 'Another#Pass789',
    });
    expect(replay.status).toBe(400);
    const me = await api().get('/api/auth/me').set({ Authorization: `Bearer ${jwt}` });
    expect(me.status).toBe(401);
    const relogin = await api().post('/api/auth/login').send({ email: admin.email, password: 'NewStrong#Pass456' });
    expect(relogin.status).toBe(200);
  });

  it('scopes the system monitor session list and force-logout to the caller\'s clinic', async () => {
    const orgA = await makeOrg('a');
    const orgB = await makeOrg('b');
    const adminA = await makeAdmin(orgA.id, 'a');
    const adminB = await makeAdmin(orgB.id, 'b');

    const loginA = await api().post('/api/auth/login').send({ email: adminA.email, password });
    const loginB = await api().post('/api/auth/login').send({ email: adminB.email, password });
    expect(loginA.status).toBe(200);
    expect(loginB.status).toBe(200);
    const tokenA = loginA.body.data.token as string;

    const sessionA = await prisma.session.findFirst({ where: { userId: adminA.id } });
    const sessionB = await prisma.session.findFirst({ where: { userId: adminB.id } });
    expect(sessionA && sessionB).toBeTruthy();

    const monitor = await api().get('/api/system/monitor').set({ Authorization: `Bearer ${tokenA}` });
    expect(monitor.status).toBe(200);
    const listedIds = (monitor.body.data.sessions as Array<{ id: string }>).map((s) => s.id);
    expect(listedIds).toContain(sessionA!.id);
    expect(listedIds).not.toContain(sessionB!.id);
    expect(monitor.body.data.metrics.activeSessions).toBeGreaterThanOrEqual(1);

    // Another clinic's session cannot be revoked, even with its exact id.
    const crossTenant = await api()
      .post(`/api/system/sessions/${sessionB!.id}/logout`)
      .set({ Authorization: `Bearer ${tokenA}` });
    expect(crossTenant.status).toBe(404);
    expect(await prisma.session.findUnique({ where: { id: sessionB!.id } })).not.toBeNull();

    // The caller's own clinic session can still be revoked.
    const own = await api()
      .post(`/api/system/sessions/${sessionA!.id}/logout`)
      .set({ Authorization: `Bearer ${tokenA}` });
    expect(own.status).toBe(200);
    expect(await prisma.session.findUnique({ where: { id: sessionA!.id } })).toBeNull();
  });

  it('rate limits password guessing per account after ten failed sign-ins', async () => {
    const org = await makeOrg('lock');
    // Raise the per-account lockout above the limiter so this test exercises the limiter itself.
    await prisma.systemSetting.create({
      data: { organisationId: org.id, key: 'maxLoginAttempts', value: JSON.stringify(20) },
    });
    const admin = await makeAdmin(org.id, 'lock');

    for (let i = 0; i < 10; i += 1) {
      const bad = await api().post('/api/auth/login').send({ email: admin.email, password: 'Wrong#Pass000' });
      expect(bad.status).toBe(401);
    }
    const locked = await api().post('/api/auth/login').send({ email: admin.email, password: 'Wrong#Pass000' });
    expect(locked.status).toBe(429);
    expect(locked.headers['retry-after']).toBeDefined();

    // Even the correct password is refused while the account bucket is spent.
    const correct = await api().post('/api/auth/login').send({ email: admin.email, password });
    expect(correct.status).toBe(429);
  });

  it('rejects an ambiguous anonymous or forged session token without leaking why', async () => {
    const org = await makeOrg('forged');
    const admin = await makeAdmin(org.id, 'forged');
    const forged = generateToken({ userId: admin.id, email: admin.email, role: 'ADMIN' });
    // A validly signed JWT that was never issued a session row is not accepted.
    const res = await api().get('/api/auth/me').set({ Authorization: `Bearer ${forged}` });
    expect(res.status).toBe(401);
    expect(JSON.stringify(res.body)).not.toMatch(/prisma|stack|sql/i);
  });
});
