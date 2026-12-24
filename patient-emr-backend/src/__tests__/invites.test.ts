import request from 'supertest';
import app from '../app';
import prisma from '../lib/prisma';
import { runWithTenant } from '../lib/tenant';

const api = () => request(app);

const login = async (email: string, password: string) => {
  const res = await api().post('/api/auth/login').send({ email, password });
  if (res.status !== 200) throw new Error(`Login failed for ${email}: ${res.status}`);
  return res.body.data.token as string;
};

const tokenFromUrl = (inviteUrl: string): string => new URL(inviteUrl).searchParams.get('token') as string;

describe('Staff invitations', () => {
  let adminToken = '';
  let doctorToken = '';
  const runId = Date.now().toString(36);
  const strongPassword = `test-only-invite-${runId}-Aa1!`;
  const otherPassword = `test-only-other-${runId}-Bb2@`;
  const secondPassword = `test-only-second-${runId}-Cc3@`;
  const anotherPassword = `test-only-another-${runId}-Dd4@`;
  const inviteEmail = (name: string) => `invitee.${name}.${runId}@example.com`;
  const createdInviteIds: string[] = [];
  const createdUserIds: string[] = [];
  const createdOrgIds: string[] = [];

  beforeAll(async () => {
    adminToken = await login('admin@emr.health', 'Admin@EMR2024!');
    doctorToken = await login('dr.smith@emr.health', 'Doctor@EMR2024!');
  });

  afterAll(async () => {
    try {
      await prisma.activityLog.deleteMany({ where: { OR: [{ userId: { in: createdUserIds } }, { resourceId: { in: createdInviteIds } }] } });
      await prisma.session.deleteMany({ where: { user: { email: { contains: `.${runId}@example.com` } } } });
      await prisma.doctorProfile.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.nurseProfile.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
      await prisma.invite.deleteMany({ where: { id: { in: createdInviteIds } } });
      await prisma.organisation.deleteMany({ where: { id: { in: createdOrgIds } } });
    } catch (e) {
      console.error('cleanup error', e);
    }
    await prisma.$disconnect();
  });

  const createInvite = async (overrides: Record<string, unknown> = {}) => {
    const res = await api()
      .post('/api/invites')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ email: inviteEmail('default'), firstName: 'Ada', lastName: 'Lovelace', role: 'DOCTOR', ...overrides });
    if (res.body?.data?.invite?.id) createdInviteIds.push(res.body.data.invite.id);
    return res;
  };

  it('only lets admins invite staff and refuses invalid or existing accounts', async () => {
    const forbidden = await api().post('/api/invites').set('Authorization', `Bearer ${doctorToken}`)
      .send({ email: inviteEmail('forbidden'), firstName: 'A', lastName: 'B', role: 'DOCTOR' });
    expect(forbidden.status).toBe(403);

    const anonymous = await api().post('/api/invites').send({ email: inviteEmail('anon'), firstName: 'A', lastName: 'B', role: 'DOCTOR' });
    expect(anonymous.status).toBe(401);

    const badEmail = await createInvite({ email: 'not-an-email' });
    expect(badEmail.status).toBe(400);

    const patientRole = await createInvite({ email: inviteEmail('patient'), role: 'PATIENT' });
    expect(patientRole.status).toBe(400);

    const existing = await createInvite({ email: 'dr.smith@emr.health' });
    expect(existing.status).toBe(409);
  });

  it('builds the invite link from FRONTEND_URL, ignoring an Origin header that points at the API', async () => {
    const previous = process.env.FRONTEND_URL;
    process.env.FRONTEND_URL = 'https://app.medicore.health/';
    try {
      const res = await api()
        .post('/api/invites')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('Origin', 'http://localhost:3001')
        .send({ email: inviteEmail('origin'), firstName: 'Ada', lastName: 'Lovelace', role: 'NURSE' });
      expect(res.status).toBe(201);
      createdInviteIds.push(res.body.data.invite.id);
      const url = new URL(res.body.data.inviteUrl);
      expect(url.origin).toBe('https://app.medicore.health');
      expect(url.pathname).toBe('/accept-invite');
      expect(url.searchParams.get('token')).toBeTruthy();
    } finally {
      if (previous === undefined) delete process.env.FRONTEND_URL;
      else process.env.FRONTEND_URL = previous;
    }
  });

  it('forwards an invite link opened on the API host to the web app, keeping the token', async () => {
    const previous = process.env.FRONTEND_URL;
    process.env.FRONTEND_URL = 'https://app.medicore.health/';
    try {
      const res = await api().get('/accept-invite?token=abc123').set('Host', 'localhost:3001');
      expect(res.status).toBe(302);
      expect(res.headers.location).toBe('https://app.medicore.health/accept-invite?token=abc123');
    } finally {
      if (previous === undefined) delete process.env.FRONTEND_URL;
      else process.env.FRONTEND_URL = previous;
    }
  });

  it("builds the invite link from the admin's X-App-Origin when the frontend declares it", async () => {
    const previous = process.env.FRONTEND_URL;
    process.env.FRONTEND_URL = 'http://localhost:3000';
    try {
      const res = await api()
        .post('/api/invites')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-App-Origin', 'https://clinic-preview.example.test/')
        .send({ email: inviteEmail('apporigin'), firstName: 'Grace', lastName: 'Hopper', role: 'NURSE' });
      expect(res.status).toBe(201);
      createdInviteIds.push(res.body.data.invite.id);
      const url = new URL(res.body.data.inviteUrl);
      expect(url.origin).toBe('https://clinic-preview.example.test');
      expect(url.pathname).toBe('/accept-invite');
      expect(url.searchParams.get('token')).toBeTruthy();
    } finally {
      if (previous === undefined) delete process.env.FRONTEND_URL;
      else process.env.FRONTEND_URL = previous;
    }
  });

  it('ignores a non-http X-App-Origin and falls back to FRONTEND_URL', async () => {
    const previous = process.env.FRONTEND_URL;
    process.env.FRONTEND_URL = 'https://app.medicore.health';
    try {
      const res = await api()
        .post('/api/invites')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-App-Origin', 'javascript:alert(1)')
        .send({ email: inviteEmail('badapporigin'), firstName: 'Alan', lastName: 'Turing', role: 'NURSE' });
      expect(res.status).toBe(201);
      createdInviteIds.push(res.body.data.invite.id);
      expect(new URL(res.body.data.inviteUrl).origin).toBe('https://app.medicore.health');
    } finally {
      if (previous === undefined) delete process.env.FRONTEND_URL;
      else process.env.FRONTEND_URL = previous;
    }
  });

  it('creates an invite link without storing the raw token or exposing a password', async () => {
    const email = inviteEmail('create');
    const res = await createInvite({ email });
    expect(res.status).toBe(201);
    expect(res.body.data.invite).toMatchObject({ email, role: 'DOCTOR', status: 'PENDING' });
    expect(res.body.data.inviteUrl).toContain('/accept-invite?token=');
    expect(res.body.data.invite.password).toBeUndefined();
    expect(res.body.data.invite.tokenHash).toBeUndefined();

    const token = tokenFromUrl(res.body.data.inviteUrl);
    const stored = await prisma.invite.findUniqueOrThrow({ where: { id: res.body.data.invite.id } });
    expect(stored.tokenHash).not.toBe(token);
    expect(stored.tokenHash).toHaveLength(64);

    const details = await api().get(`/api/invites/token/${token}`);
    expect(details.status).toBe(200);
    expect(details.body.data.invite).toMatchObject({ email, role: 'DOCTOR', firstName: 'Ada', lastName: 'Lovelace' });
    expect(details.body.data.invite.tokenHash).toBeUndefined();

    const unknown = await api().get('/api/invites/token/not-a-real-token');
    expect(unknown.status).toBe(404);
  });

  it('accepts an invite once: validates the password, creates the staff account and signs in', async () => {
    const email = inviteEmail('accept');
    const res = await createInvite({ email, role: 'DOCTOR' });
    const token = tokenFromUrl(res.body.data.inviteUrl);

    const mismatch = await api().post('/api/invites/accept').send({ token, password: strongPassword, confirmPassword: otherPassword });
    expect(mismatch.status).toBe(400);

    const weak = await api().post('/api/invites/accept').send({ token, password: 'weak', confirmPassword: 'weak' });
    expect(weak.status).toBe(400);

    const accepted = await api().post('/api/invites/accept').send({ token, password: strongPassword, confirmPassword: strongPassword });
    expect(accepted.status).toBe(201);
    createdUserIds.push(accepted.body.data.user.id);
    expect(accepted.body.data.user).toMatchObject({ email, role: 'DOCTOR', firstName: 'Ada', lastName: 'Lovelace' });

    const user = await prisma.user.findUniqueOrThrow({ where: { email }, include: { doctorProfile: true, sessions: true } });
    expect(user.doctorProfile).not.toBeNull();
    expect(user.createdBy).toBeTruthy();
    expect(user.sessions).toHaveLength(0);

    const signIn = await api().post('/api/auth/login').send({ email, password: strongPassword });
    expect(signIn.status).toBe(200);
    expect(signIn.body.data.user.role).toBe('DOCTOR');

    const stored = await prisma.invite.findUniqueOrThrow({ where: { id: res.body.data.invite.id } });
    expect(stored.status).toBe('ACCEPTED');
    expect(stored.acceptedAt).not.toBeNull();

    const reused = await api().post('/api/invites/accept').send({ token, password: anotherPassword, confirmPassword: anotherPassword });
    expect(reused.status).toBe(410);
    expect((await api().get(`/api/invites/token/${token}`)).status).toBe(404);

    const list = await api().get('/api/invites').set('Authorization', `Bearer ${adminToken}`);
    expect(list.status).toBe(200);
    expect(list.body.data.invites.find((i: any) => i.id === res.body.data.invite.id)).toMatchObject({ status: 'ACCEPTED' });
  });

  it('lets only one of two simultaneous accepts create an account', async () => {
    const email = inviteEmail('race');
    const res = await createInvite({ email, role: 'NURSE' });
    const token = tokenFromUrl(res.body.data.inviteUrl);

    const [a, b] = await Promise.all([
      api().post('/api/invites/accept').send({ token, password: strongPassword, confirmPassword: strongPassword }),
      api().post('/api/invites/accept').send({ token, password: secondPassword, confirmPassword: secondPassword }),
    ]);
    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([201, 410]);

    const winner = a.status === 201 ? a : b;
    createdUserIds.push(winner.body.data.user.id);
    const users = await prisma.user.findMany({ where: { email } });
    expect(users).toHaveLength(1);
    expect(winner.body.data.user.role).toBe('NURSE');
  });

  it('revokes pending invites and resends replace the previous link', async () => {
    const toRevoke = await createInvite({ email: inviteEmail('revoke'), role: 'FRONT_DESK' });
    const revokeToken = tokenFromUrl(toRevoke.body.data.inviteUrl);
    const revoked = await api().post(`/api/invites/${toRevoke.body.data.invite.id}/revoke`).set('Authorization', `Bearer ${adminToken}`);
    expect(revoked.status).toBe(200);
    expect((await api().get(`/api/invites/token/${revokeToken}`)).status).toBe(404);
    expect((await api().post('/api/invites/accept').send({ token: revokeToken, password: strongPassword, confirmPassword: strongPassword })).status).toBe(410);
    expect((await api().post(`/api/invites/${toRevoke.body.data.invite.id}/revoke`).set('Authorization', `Bearer ${adminToken}`)).status).toBe(409);

    const toResend = await createInvite({ email: inviteEmail('resend'), role: 'LAB_TECHNICIAN' });
    const oldToken = tokenFromUrl(toResend.body.data.inviteUrl);
    const resent = await api().post(`/api/invites/${toResend.body.data.invite.id}/resend`).set('Authorization', `Bearer ${adminToken}`);
    expect(resent.status).toBe(200);
    const newToken = tokenFromUrl(resent.body.data.inviteUrl);
    expect(newToken).not.toBe(oldToken);
    expect((await api().get(`/api/invites/token/${oldToken}`)).status).toBe(404);

    const accepted = await api().post('/api/invites/accept').send({ token: newToken, password: strongPassword, confirmPassword: strongPassword });
    expect(accepted.status).toBe(201);
    createdUserIds.push(accepted.body.data.user.id);
    expect(accepted.body.data.user.role).toBe('LAB_TECHNICIAN');
  });

  it('treats expired invites as unusable and only honours the newest invite per email', async () => {
    const expiredEmail = inviteEmail('expired');
    const expired = await createInvite({ email: expiredEmail, role: 'ADMIN' });
    const expiredToken = tokenFromUrl(expired.body.data.inviteUrl);
    await prisma.invite.update({ where: { id: expired.body.data.invite.id }, data: { expiresAt: new Date(Date.now() - 60_000) } });
    expect((await api().get(`/api/invites/token/${expiredToken}`)).status).toBe(404);
    expect((await api().post('/api/invites/accept').send({ token: expiredToken, password: strongPassword, confirmPassword: strongPassword })).status).toBe(410);
    const list = await api().get('/api/invites').set('Authorization', `Bearer ${adminToken}`);
    expect(list.body.data.invites.find((i: any) => i.id === expired.body.data.invite.id).status).toBe('EXPIRED');

    const email = inviteEmail('supersede');
    const first = await createInvite({ email, role: 'NURSE' });
    const second = await createInvite({ email, role: 'NURSE' });
    expect((await api().get(`/api/invites/token/${tokenFromUrl(first.body.data.inviteUrl)}`)).status).toBe(404);
    expect((await api().get(`/api/invites/token/${tokenFromUrl(second.body.data.inviteUrl)}`)).status).toBe(200);
  });

  it('treats an email owned by a user at another clinic as taken: invite, resend and accept return 409, never a 500', async () => {
    const org = await prisma.organisation.create({ data: { name: `Other Clinic ${runId}`, slug: `other-${runId}` } });
    createdOrgIds.push(org.id);
    const otherClinicUser = (email: string) =>
      runWithTenant(org.id, () =>
        prisma.user.create({ data: { email, password: 'not-a-login', firstName: 'Other', lastName: 'Clinic', role: 'ADMIN' }, select: { id: true } })
      );
    const body = { password: strongPassword, confirmPassword: strongPassword };

    // Inviting an address that already has an account at another clinic is refused up front.
    const takenEmail = inviteEmail('takenelsewhere');
    const taken = await otherClinicUser(takenEmail);
    createdUserIds.push(taken.id);
    const blocked = await createInvite({ email: takenEmail, role: 'DOCTOR' });
    expect(blocked.status).toBe(409);
    expect(blocked.body.message).toMatch(/already exists/i);

    // Invite created first, then the same person signs up at another clinic: accepting must not crash.
    const lateEmail = inviteEmail('signeduplate');
    const invite = await createInvite({ email: lateEmail, role: 'NURSE' });
    expect(invite.status).toBe(201);
    const token = tokenFromUrl(invite.body.data.inviteUrl);
    const late = await otherClinicUser(lateEmail);
    createdUserIds.push(late.id);

    // The accept page learns about the clash on load, before the invitee picks a password.
    const looksTaken = await api().get(`/api/invites/token/${token}`);
    expect(looksTaken.status).toBe(200);
    expect(looksTaken.body.data.invite.accountExists).toBe(true);

    const fresh = await createInvite({ email: inviteEmail('notregistered'), role: 'NURSE' });
    expect(fresh.status).toBe(201);
    const looksFree = await api().get(`/api/invites/token/${tokenFromUrl(fresh.body.data.inviteUrl)}`);
    expect(looksFree.body.data.invite.accountExists).toBe(false);

    const resent = await api().post(`/api/invites/${invite.body.data.invite.id}/resend`).set('Authorization', `Bearer ${adminToken}`);
    expect(resent.status).toBe(409);

    const accepted = await api().post('/api/invites/accept').send({ token, ...body });
    expect(accepted.status).toBe(409);
    expect(accepted.body.message).toMatch(/already exists/i);

    // The invite is untouched and no second account was created in the inviting clinic.
    const stored = await prisma.invite.findUniqueOrThrow({ where: { id: invite.body.data.invite.id } });
    expect(stored.status).toBe('PENDING');
    expect(await prisma.user.count({ where: { email: lateEmail, organisationId: org.id } })).toBe(1);
    expect(await prisma.user.count({ where: { email: lateEmail, organisationId: 'org_default' } })).toBe(0);
  });
});
