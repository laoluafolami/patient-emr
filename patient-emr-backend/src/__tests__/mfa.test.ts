import request from 'supertest';
import bcrypt from 'bcryptjs';
import app from '../app';
import prisma from '../lib/prisma';
import { base32Encode, generateTotp, verifyTotp, generateTotpSecret } from '../utils/mfa';

const api = () => request(app);

describe('Two-factor authentication (TOTP + recovery codes)', () => {
  const runId = Date.now().toString(36);
  const email = `mfa.${runId}@example.com`;
  const password = `test-only-${runId}-Aa1!`;
  const badLogin = `wrong-${runId}-login`;
  let userId = '';
  let adminToken = '';
  let doctorToken = '';

  beforeAll(async () => {
    const user = await prisma.user.create({
      data: {
        email,
        password: await bcrypt.hash(password, 10),
        firstName: 'Mfa',
        lastName: 'Tester',
        role: 'DOCTOR',
        emailVerified: true,
      },
    });
    userId = user.id;
    const admin = await api().post('/api/auth/login').send({ email: 'admin@emr.health', password: 'Admin@EMR2024!' });
    adminToken = admin.body.data.token;
    const doctor = await api().post('/api/auth/login').send({ email: 'dr.smith@emr.health', password: 'Doctor@EMR2024!' });
    doctorToken = doctor.body.data.token;
  });

  afterAll(async () => {
    try {
      await prisma.activityLog.deleteMany({ where: { OR: [{ userId }, { resourceId: userId }] } });
      await prisma.mfaRecoveryCode.deleteMany({ where: { userId } });
      await prisma.session.deleteMany({ where: { userId } });
      await prisma.user.deleteMany({ where: { id: userId } });
    } catch (e) {
      console.error('cleanup error', e);
    }
    await prisma.$disconnect();
  });

  const login = (body: Record<string, unknown>) => api().post('/api/auth/login').send({ email, password, ...body });
  // Wrong codes count toward the lockout threshold; clear them between sections that are not testing lockout.
  const clearAttempts = () => prisma.user.update({ where: { id: userId }, data: { failedLoginAttempts: 0 } });

  it('generates RFC 6238 compatible 6-digit codes', () => {
    // RFC 6238 published test key (ASCII "12345678901234567890"): at T=59 the 8-digit code is 94287082.
    const secret = base32Encode(Buffer.from('12345678901234567890', 'ascii'));
    expect(generateTotp(secret, 59000)).toBe('287082');
    expect(verifyTotp(secret, '287082', 59000)).toBe(true);
    expect(verifyTotp(secret, '287082', 59000 + 90 * 1000)).toBe(false);
    expect(verifyTotp(secret, 'abc123', 59000)).toBe(false);
    expect(verifyTotp(secret, '287082'.slice(0, 5), 59000)).toBe(false);
  });

  it('walks through enrol, verify, recovery code, disable and admin reset', async () => {
    // 1. Password-only login works before MFA is enrolled.
    const first = await login({});
    expect(first.status).toBe(200);
    expect(first.body.data.token).toBeDefined();
    let token = first.body.data.token as string;

    // Signed-in users can read their MFA status.
    const status0 = await api().get('/api/auth/mfa/status').set('Authorization', `Bearer ${token}`);
    expect(status0.status).toBe(200);
    expect(status0.body.data).toEqual({ mfaEnabled: false, recoveryCodesRemaining: 0 });

    // Unauthenticated callers cannot touch MFA settings.
    expect((await api().post('/api/auth/mfa/setup').send({})).status).toBe(401);

    // 2. Setup returns a secret, otpauth URL and QR image.
    const setup = await api().post('/api/auth/mfa/setup').set('Authorization', `Bearer ${token}`).send({});
    expect(setup.status).toBe(200);
    const { secret, otpauthUrl, qrCodeDataUrl } = setup.body.data;
    expect(secret).toMatch(/^[A-Z2-7]{16,}$/);
    expect(otpauthUrl).toContain('otpauth://totp/');
    expect(otpauthUrl).toContain(`secret=${secret}`);
    expect(otpauthUrl).toContain('issuer=MediCore+EMR');
    expect(qrCodeDataUrl).toMatch(/^data:image\/png;base64,/);

    // Confirming with a wrong code is refused; the pending secret stays pending.
    const wrongEnable = await api().post('/api/auth/mfa/enable').set('Authorization', `Bearer ${token}`).send({ code: '000000' });
    expect(wrongEnable.status).toBe(400);

    // 3. Confirm with a live code.
    const enable = await api()
      .post('/api/auth/mfa/enable')
      .set('Authorization', `Bearer ${token}`)
      .send({ code: generateTotp(secret) });
    expect(enable.status).toBe(200);
    expect(enable.body.data.mfaEnabled).toBe(true);
    const recoveryCodes: string[] = enable.body.data.recoveryCodes;
    expect(recoveryCodes).toHaveLength(10);
    expect(new Set(recoveryCodes).size).toBe(10);
    expect(recoveryCodes[0]).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}$/);

    // The secret is stored encrypted, never plain text.
    const stored = await prisma.user.findUnique({ where: { id: userId }, select: { mfaSecret: true } });
    expect(stored?.mfaSecret).toBeTruthy();
    expect(stored?.mfaSecret).not.toContain(secret);

    // Setting up a second time while enabled is refused.
    const setupAgain = await api().post('/api/auth/mfa/setup').set('Authorization', `Bearer ${token}`).send({});
    expect(setupAgain.status).toBe(400);

    // 4. Password alone no longer yields a session.
    const challenged = await login({});
    expect(challenged.status).toBe(200);
    expect(challenged.body.data.mfaRequired).toBe(true);
    expect(challenged.body.data.token).toBeUndefined();
    const challengeToken = challenged.body.data.challengeToken as string;
    expect(challengeToken).toBeTruthy();

    // The challenge token is not an API access token.
    const meWithChallenge = await api().get('/api/auth/me').set('Authorization', `Bearer ${challengeToken}`);
    expect(meWithChallenge.status).toBe(401);

    // Missing or forged challenge token is refused even with a valid code.
    expect((await login({ mfaCode: generateTotp(secret) })).status).toBe(401);
    expect((await login({ mfaCode: generateTotp(secret), challengeToken: 'not-a-token' })).status).toBe(401);

    // 5. Wrong code is rejected; correct TOTP code completes login.
    const wrongCode = generateTotp(secret, Date.now() - 600 * 1000);
    expect((await login({ mfaCode: wrongCode, challengeToken })).status).toBe(401);
    const withCode = await login({ mfaCode: generateTotp(secret), challengeToken });
    expect(withCode.status).toBe(200);
    expect(withCode.body.data.token).toBeDefined();
    token = withCode.body.data.token;
    await clearAttempts();

    // 6. A recovery code also works, exactly once (dashes/case insensitive).
    const recoveryChallenge = (await login({})).body.data.challengeToken as string;
    const withRecovery = await login({
      recoveryCode: recoveryCodes[0].toLowerCase().replace('-', ' '),
      challengeToken: recoveryChallenge,
    });
    expect(withRecovery.status).toBe(200);
    expect(withRecovery.body.data.token).toBeDefined();

    const reuseChallenge = (await login({})).body.data.challengeToken as string;
    expect((await login({ recoveryCode: recoveryCodes[0], challengeToken: reuseChallenge })).status).toBe(401);
    expect((await login({ recoveryCode: 'AAAA-BBBB', challengeToken: reuseChallenge })).status).toBe(401);
    await clearAttempts();

    token = withRecovery.body.data.token;
    const status1 = await api().get('/api/auth/mfa/status').set('Authorization', `Bearer ${token}`);
    expect(status1.body.data).toEqual({ mfaEnabled: true, recoveryCodesRemaining: 9 });

    // 7. Regenerating recovery codes invalidates earlier ones.
    const regen = await api()
      .post('/api/auth/mfa/recovery-codes')
      .set('Authorization', `Bearer ${token}`)
      .send({ password, code: generateTotp(secret) });
    expect(regen.status).toBe(200);
    const freshCodes: string[] = regen.body.data.recoveryCodes;
    expect(freshCodes).toHaveLength(10);
    expect(freshCodes).not.toContain(recoveryCodes[0]);
    const oldCodeChallenge = (await login({})).body.data.challengeToken as string;
    expect((await login({ recoveryCode: recoveryCodes[1], challengeToken: oldCodeChallenge })).status).toBe(401);
    await clearAttempts();

    // Wrong password/code cannot regenerate codes.
    const regenBad = await api()
      .post('/api/auth/mfa/recovery-codes')
      .set('Authorization', `Bearer ${token}`)
      .send({ password: badLogin, code: generateTotp(secret) });
    expect(regenBad.status).toBe(401);

    // 8. Disabling needs both password and a current code.
    const badDisable = await api().post('/api/auth/mfa/disable').set('Authorization', `Bearer ${token}`).send({ password, code: '000000' });
    expect(badDisable.status).toBe(400);
    const badPwDisable = await api().post('/api/auth/mfa/disable').set('Authorization', `Bearer ${token}`).send({ password: badLogin, code: generateTotp(secret) });
    expect(badPwDisable.status).toBe(401);

    const disable = await api().post('/api/auth/mfa/disable').set('Authorization', `Bearer ${token}`).send({ password, code: generateTotp(secret) });
    expect(disable.status).toBe(200);
    expect(disable.body.data.mfaEnabled).toBe(false);

    // Password alone signs in again; recovery codes are gone.
    const afterDisable = await login({});
    expect(afterDisable.status).toBe(200);
    expect(afterDisable.body.data.token).toBeDefined();
    expect(await prisma.mfaRecoveryCode.count({ where: { userId } })).toBe(0);

    // 9. Admin reset escape hatch.
    token = afterDisable.body.data.token;
    const setup2 = await api().post('/api/auth/mfa/setup').set('Authorization', `Bearer ${token}`).send({});
    const secret2 = setup2.body.data.secret as string;
    const enable2 = await api().post('/api/auth/mfa/enable').set('Authorization', `Bearer ${token}`).send({ code: generateTotp(secret2) });
    expect(enable2.status).toBe(200);

    const nonAdmin = await api().post(`/api/users/${userId}/reset-mfa`).set('Authorization', `Bearer ${doctorToken}`).send({});
    expect(nonAdmin.status).toBe(403);

    const adminReset = await api().post(`/api/users/${userId}/reset-mfa`).set('Authorization', `Bearer ${adminToken}`).send({});
    expect(adminReset.status).toBe(200);

    const postReset = await login({});
    expect(postReset.status).toBe(200);
    expect(postReset.body.data.token).toBeDefined();
    expect(await prisma.mfaRecoveryCode.count({ where: { userId } })).toBe(0);

    // Resetting again reports that MFA is already off.
    const secondReset = await api().post(`/api/users/${userId}/reset-mfa`).set('Authorization', `Bearer ${adminToken}`).send({});
    expect(secondReset.status).toBe(400);

    const audit = await prisma.activityLog.findMany({ where: { userId }, select: { action: true } });
    const actions = audit.map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['MFA_ENABLED', 'MFA_FAILED', 'MFA_RECOVERY_CODE_USED', 'MFA_DISABLED']));
  });

  it('locks the account after repeated wrong second-factor codes', async () => {
    const lockEmail = `mfa.lock.${runId}@example.com`;
    const user = await prisma.user.create({
      data: { email: lockEmail, password: await bcrypt.hash(password, 10), firstName: 'Lock', lastName: 'Tester', role: 'NURSE', emailVerified: true },
    });
    try {
      const first = await api().post('/api/auth/login').send({ email: lockEmail, password });
      const t = first.body.data.token as string;
      const setupRes = await api().post('/api/auth/mfa/setup').set('Authorization', `Bearer ${t}`).send({});
      const s = setupRes.body.data.secret as string;
      await api().post('/api/auth/mfa/enable').set('Authorization', `Bearer ${t}`).send({ code: generateTotp(s) });

      const challenge = (await api().post('/api/auth/login').send({ email: lockEmail, password })).body.data.challengeToken as string;
      const bad = generateTotp(s, Date.now() - 600 * 1000);
      const statuses: number[] = [];
      for (let i = 0; i < 5; i++) {
        statuses.push((await api().post('/api/auth/login').send({ email: lockEmail, password, mfaCode: bad, challengeToken: challenge })).status);
      }
      expect(statuses).toEqual([401, 401, 401, 401, 429]);

      // While locked, even the correct code and password are refused.
      const locked = await api().post('/api/auth/login').send({ email: lockEmail, password, mfaCode: generateTotp(s), challengeToken: challenge });
      expect(locked.status).toBe(429);
    } finally {
      await prisma.activityLog.deleteMany({ where: { userId: user.id } });
      await prisma.mfaRecoveryCode.deleteMany({ where: { userId: user.id } });
      await prisma.session.deleteMany({ where: { userId: user.id } });
      await prisma.user.deleteMany({ where: { id: user.id } });
    }
  });

  it('generated secrets are unique', () => {
    expect(generateTotpSecret()).not.toBe(generateTotpSecret());
  });
});
