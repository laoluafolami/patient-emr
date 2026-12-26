import request from 'supertest';
import bcrypt from 'bcrypt';
import app from '../app';
import prisma from '../lib/prisma';
import { hashOpaqueToken } from '../utils/tokenHash';

const api = () => request(app);

describe('Session notice and session controls', () => {
  const runId = Date.now().toString(36);
  const email = `session.${runId}@example.com`;
  const password = `test-only-${runId}-Aa1!`;
  let userId = '';

  beforeAll(async () => {
    const user = await prisma.user.create({
      data: {
        email,
        password: await bcrypt.hash(password, 10),
        firstName: 'Session',
        lastName: 'Tester',
        role: 'DOCTOR',
        emailVerified: true,
      },
    });
    userId = user.id;
  });

  afterAll(async () => {
    try {
      await prisma.activityLog.deleteMany({ where: { OR: [{ userId }, { resourceId: userId }] } });
      await prisma.session.deleteMany({ where: { userId } });
      await prisma.user.deleteMany({ where: { id: userId } });
    } catch (e) {
      console.error('cleanup error', e);
    }
    await prisma.$disconnect();
  });

  // Each test starts from a clean device list.
  beforeEach(async () => {
    await prisma.session.deleteMany({ where: { userId } });
  });

  const login = (userAgent = 'jest-session-test') =>
    api().post('/api/auth/login').set('User-Agent', userAgent).send({ email, password });

  it('reports the previous sign-in (device, time) and is null on the very first sign-in', async () => {
    const first = await login('Device-A');
    expect(first.status).toBe(200);
    expect(first.body.data.lastLogin).toBeNull();

    const second = await login('Device-B');
    expect(second.status).toBe(200);
    const last = second.body.data.lastLogin;
    expect(last).not.toBeNull();
    expect(last.userAgent).toBe('Device-A');
    expect(last.ipAddress).toBeTruthy();
    expect(Math.abs(new Date(last.at).getTime() - Date.now())).toBeLessThan(60000);
    // The notice must not point at the session that was just created.
    expect(second.body.data.lastLogin.userAgent).not.toBe('Device-B');
  });

  it('caps active sessions at five most recent and clears expired rows during sign-in', async () => {
    // Seed an already-expired row that the next sign-in must prune.
    await prisma.session.create({
      data: {
        userId,
        token: hashOpaqueToken(`expired-${runId}`),
        expiresAt: new Date(Date.now() - 60_000),
        userAgent: 'Expired-Device',
      },
    });

    for (let i = 1; i <= 5; i++) {
      expect((await login(`Device-${i}`)).status).toBe(200);
    }
    const sixth = await login('Device-6');
    expect(sixth.status).toBe(200);

    const rows = await prisma.session.findMany({ where: { userId } });
    expect(rows).toHaveLength(5);
    expect(rows.some((row) => row.userAgent === 'Expired-Device')).toBe(false);
    expect(rows.some((row) => row.userAgent === 'Device-1')).toBe(false);
    expect(rows.some((row) => row.userAgent === 'Device-6')).toBe(true);
  });

  it('keeps one session per device and lets the user list and revoke them', async () => {
    const a = (await login('Device-A')).body.data.token;
    const b = (await login('Device-B')).body.data.token;

    // Both devices stay signed in.
    expect((await api().get('/api/auth/me').set('Authorization', `Bearer ${a}`)).status).toBe(200);
    expect((await api().get('/api/auth/me').set('Authorization', `Bearer ${b}`)).status).toBe(200);

    const list = await api().get('/api/auth/sessions').set('Authorization', `Bearer ${b}`);
    expect(list.status).toBe(200);
    const sessions = list.body.data.sessions as Array<{ id: string; current: boolean; userAgent: string; token?: string }>;
    expect(sessions).toHaveLength(2);
    expect(sessions.filter((s) => s.current)).toHaveLength(1);
    expect(sessions.find((s) => s.current)!.userAgent).toBe('Device-B');
    expect(sessions.every((s) => s.token === undefined)).toBe(true);

    // Revoking device A signs that device out only.
    const deviceA = sessions.find((s) => s.userAgent === 'Device-A')!;
    const revoked = await api().delete(`/api/auth/sessions/${deviceA.id}`).set('Authorization', `Bearer ${b}`);
    expect(revoked.status).toBe(200);
    expect(revoked.body.data.current).toBe(false);
    expect((await api().get('/api/auth/me').set('Authorization', `Bearer ${a}`)).status).toBe(401);
    expect((await api().get('/api/auth/me').set('Authorization', `Bearer ${b}`)).status).toBe(200);

    // Another user cannot revoke a session that is not theirs.
    const admin = await api().post('/api/auth/login').send({ email: 'admin@emr.health', password: 'Admin@EMR2024!' });
    const adminToken = admin.body.data.token;
    const remaining = (await api().get('/api/auth/sessions').set('Authorization', `Bearer ${b}`)).body.data.sessions;
    const foreign = await api().delete(`/api/auth/sessions/${remaining[0].id}`).set('Authorization', `Bearer ${adminToken}`);
    expect(foreign.status).toBe(404);

    await api().post('/api/auth/logout').set('Authorization', `Bearer ${adminToken}`);
  });

  it('signs out every other session without touching the current one', async () => {
    const a = (await login('Device-A')).body.data.token;
    const b = (await login('Device-B')).body.data.token;
    const c = (await login('Device-C')).body.data.token;

    const result = await api().delete('/api/auth/sessions/others').set('Authorization', `Bearer ${c}`);
    expect(result.status).toBe(200);
    expect(result.body.data.revoked).toBe(2);

    expect((await api().get('/api/auth/me').set('Authorization', `Bearer ${a}`)).status).toBe(401);
    expect((await api().get('/api/auth/me').set('Authorization', `Bearer ${b}`)).status).toBe(401);
    expect((await api().get('/api/auth/me').set('Authorization', `Bearer ${c}`)).status).toBe(200);

    const list = await api().get('/api/auth/sessions').set('Authorization', `Bearer ${c}`);
    expect(list.body.data.sessions).toHaveLength(1);
    expect(list.body.data.sessions[0].current).toBe(true);

    // Revoking the current session signs this browser out too.
    const current = await api().delete(`/api/auth/sessions/${list.body.data.sessions[0].id}`).set('Authorization', `Bearer ${c}`);
    expect(current.status).toBe(200);
    expect(current.body.data.current).toBe(true);
    expect((await api().get('/api/auth/me').set('Authorization', `Bearer ${c}`)).status).toBe(401);
  });

  it('advertises the session expiry and slides it forward for an active session', async () => {
    const token = (await login()).body.data.token;
    const row = await prisma.session.findUniqueOrThrow({ where: { token: hashOpaqueToken(token) } });

    // Fresh session: header matches the stored expiry, no renewal yet.
    const fresh = await api().get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    expect(fresh.status).toBe(200);
    expect(new Date(fresh.headers['x-session-expires-at']).getTime()).toBe(row.expiresAt.getTime());

    // Simulate a session past the halfway point of its lifetime.
    const soon = new Date(Date.now() + 5 * 60 * 1000);
    await prisma.session.update({ where: { id: row.id }, data: { expiresAt: soon } });

    const slid = await api().get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    expect(slid.status).toBe(200);
    const renewedAt = new Date(slid.headers['x-session-expires-at']).getTime();
    const timeoutMinutes = Number(slid.headers['x-session-timeout']);
    expect(renewedAt - Date.now()).toBeGreaterThan((timeoutMinutes - 1) * 60 * 1000);

    const updated = await prisma.session.findUniqueOrThrow({ where: { id: row.id } });
    expect(updated.expiresAt.getTime()).toBe(renewedAt);
    expect(updated.lastActiveAt.getTime()).toBeGreaterThan(row.lastActiveAt.getTime());

    // An idle session that runs out is rejected and removed.
    await prisma.session.update({ where: { id: row.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const expired = await api().get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    expect(expired.status).toBe(401);
    expect(await prisma.session.findUnique({ where: { id: row.id } })).toBeNull();
  });

  it('does not let background polls keep an idle session alive', async () => {
    const token = (await login()).body.data.token;
    const row = await prisma.session.findUniqueOrThrow({ where: { token: hashOpaqueToken(token) } });

    // Put the session past its halfway point with an old lastActiveAt, as an idle tab would have.
    const soon = new Date(Date.now() + 5 * 60 * 1000);
    const longAgo = new Date(Date.now() - 10 * 60 * 1000);
    await prisma.session.update({ where: { id: row.id }, data: { expiresAt: soon, lastActiveAt: longAgo } });

    const poll = await api()
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Background', '1');
    expect(poll.status).toBe(200);
    // Still authenticated, and told the real expiry — but neither the expiry nor last activity moved.
    expect(new Date(poll.headers['x-session-expires-at']).getTime()).toBe(soon.getTime());
    const untouched = await prisma.session.findUniqueOrThrow({ where: { id: row.id } });
    expect(untouched.expiresAt.getTime()).toBe(soon.getTime());
    expect(untouched.lastActiveAt.getTime()).toBe(longAgo.getTime());

    // A genuine (foreground) request in the same state renews the session as before.
    const activeReq = await api().get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    expect(activeReq.status).toBe(200);
    const renewed = await prisma.session.findUniqueOrThrow({ where: { id: row.id } });
    expect(renewed.expiresAt.getTime()).toBeGreaterThan(soon.getTime());
  });

  it('caps concurrent sessions per account at five devices', async () => {
    for (let i = 0; i < 7; i += 1) {
      await login(`Device-${i}`);
    }
    const active = await prisma.session.count({ where: { userId, expiresAt: { gt: new Date() } } });
    expect(active).toBe(5);
  });

  it('changing password signs out every other session and keeps the current device signed in', async () => {
    const current = (await login('Device-A')).body.data.token as string;
    const other = (await login('Device-B')).body.data.token as string;
    const newPassword = `test-only-${runId}-Bb2!`;

    const changed = await api().post('/api/auth/change-password')
      .set('Authorization', `Bearer ${current}`)
      .send({ currentPassword: password, newPassword, confirmPassword: newPassword });
    expect(changed.status).toBe(200);
    expect(changed.body.message).toMatch(/1 other session was signed out/i);

    expect((await api().get('/api/auth/me').set('Authorization', `Bearer ${current}`)).status).toBe(200);
    expect((await api().get('/api/auth/me').set('Authorization', `Bearer ${other}`)).status).toBe(401);
    expect((await api().post('/api/auth/login').send({ email, password })).status).toBe(401);

    // Restore the fixture password so later runs and cleanup keep the same credentials.
    const relogin = await api().post('/api/auth/login').send({ email, password: newPassword });
    expect(relogin.status).toBe(200);
    const restored = await api().post('/api/auth/change-password')
      .set('Authorization', `Bearer ${relogin.body.data.token}`)
      .send({ currentPassword: newPassword, newPassword: password, confirmPassword: password });
    expect(restored.status).toBe(200);
  });
});
