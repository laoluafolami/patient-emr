import request from 'supertest';
import bcrypt from 'bcryptjs';
import app from '../app';
import prisma from '../lib/prisma';
import { generateTotp } from '../utils/mfa';

const api = () => request(app);
const DAY = 24 * 60 * 60 * 1000;

describe('SaaS platform: public pricing, self-serve signup, clinic billing and owner console', () => {
  const runId = Date.now().toString(36);
  const password = 'Strong#Pass123';
  const createdOrgIds: string[] = [];
  const createdUserIds: string[] = [];
  let ownerToken = '';
  let supportToken = '';
  let clinicAId = '';
  let clinicAToken = '';
  let clinicAEmail = '';
  let clinicBId = '';
  let clinicBToken = '';
  const savedSecret = process.env.PAYSTACK_SECRET_KEY;
  const savedSignupMax = process.env.SIGNUP_MAX_PER_HOUR;

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  const signup = async (overrides: Record<string, unknown> = {}) => {
    const body = {
      clinicName: `Lemon Clinic ${runId}`,
      adminFirstName: 'Lemon',
      adminLastName: 'Owner',
      email: `clinic.a.${runId}@emr.test`,
      password,
      planCode: 'GROWTH',
      cycle: 'YEARLY',
      currency: 'NGN',
      acceptedTerms: true,
      ...overrides,
    };
    const res = await api().post('/api/public/signup').send(body);
    if (res.status === 201 && res.body?.data?.organisation?.id) createdOrgIds.push(res.body.data.organisation.id);
    if (res.status === 201 && res.body?.data?.user?.id) createdUserIds.push(res.body.data.user.id);
    return res;
  };

  /** Remove an organisation created by this suite, children first (FKs are restrict). */
  const cleanupOrg = async (id: string) => {
    await prisma.platformAuditLog.deleteMany({ where: { targetId: id } }).catch(() => undefined);
    await prisma.platformAuditLog.deleteMany({ where: { targetId: { in: [] } } }).catch(() => undefined);
    const users = await prisma.user.findMany({ where: { organisationId: id }, select: { id: true } }).catch(() => []);
    for (const u of users) {
      await prisma.platformAuditLog.deleteMany({ where: { targetId: u.id } }).catch(() => undefined);
      await prisma.session.deleteMany({ where: { userId: u.id } }).catch(() => undefined);
      await prisma.user.delete({ where: { id: u.id } }).catch(() => undefined);
    }
    await prisma.activityLog.deleteMany({ where: { organisationId: id } }).catch(() => undefined);
    await prisma.subscriptionPayment.deleteMany({ where: { organisationId: id } }).catch(() => undefined);
    await prisma.subscription.deleteMany({ where: { organisationId: id } }).catch(() => undefined);
    await prisma.organisation.delete({ where: { id } }).catch(() => undefined);
  };

  const makePlatformUser = async (role: 'PLATFORM_OWNER' | 'PLATFORM_SUPPORT', label: string) => {
    const user = await prisma.user.create({
      data: {
        email: `platform.${label.toLowerCase()}.${runId}@emr.test`,
        password: await bcrypt.hash(password, 10),
        firstName: 'Platform',
        lastName: label,
        role,
        organisationId: 'org_platform',
        status: 'ACTIVE',
      },
    });
    createdUserIds.push(user.id);
    const res = await api().post('/api/auth/login').send({ email: user.email, password });
    expect(res.status).toBe(200);
    let token = res.body.data.token as string;
    if (role === 'PLATFORM_OWNER') {
      // Platform owners must enrol MFA before the console admits them.
      expect(res.body.data.user.mfaEnabled).toBe(false);
      const setup = await api().post('/api/auth/mfa/setup').set(auth(token));
      expect(setup.status).toBe(200);
      const secret = setup.body.data.secret as string;
      const enable = await api().post('/api/auth/mfa/enable').set(auth(token)).send({ code: generateTotp(secret) });
      expect(enable.status).toBe(200);
      const challenged = await api().post('/api/auth/login').send({ email: user.email, password });
      expect(challenged.body.data.mfaRequired).toBe(true);
      const verified = await api().post('/api/auth/login').send({
        email: user.email,
        password,
        mfaCode: generateTotp(secret),
        challengeToken: challenged.body.data.challengeToken,
      });
      expect(verified.status).toBe(200);
      token = verified.body.data.token;
    }
    return token;
  };

  beforeAll(async () => {
    process.env.SIGNUP_MAX_PER_HOUR = '200';
    // The hourly sign-up allowance is now persisted per IP; clear loopback attempts left by earlier runs.
    await prisma.signupAttempt.deleteMany({
      where: { OR: [{ ipAddress: { contains: '127.0.0.1' } }, { ipAddress: { contains: '::1' } }] },
    });
    ownerToken = await makePlatformUser('PLATFORM_OWNER', 'Owner');
    supportToken = await makePlatformUser('PLATFORM_SUPPORT', 'Support');
  });

  afterAll(async () => {
    if (savedSecret === undefined) delete process.env.PAYSTACK_SECRET_KEY;
    else process.env.PAYSTACK_SECRET_KEY = savedSecret;
    if (savedSignupMax === undefined) delete process.env.SIGNUP_MAX_PER_HOUR;
    else process.env.SIGNUP_MAX_PER_HOUR = savedSignupMax;
    // Platform audit rows written by these tests reference the test staff; remove them first.
    for (const id of createdOrgIds) await cleanupOrg(id);
    await prisma.platformAuditLog.deleteMany({ where: { actorEmail: { contains: `.${runId}@emr.test` } } }).catch(() => undefined);
    for (const id of createdUserIds) await prisma.user.delete({ where: { id } }).catch(() => undefined);
  });

  describe('public pricing & branding', () => {
    it('lists public plans with Naira and dollar prices and the 30-day trial', async () => {
      const res = await api().get('/api/public/plans');
      expect(res.status).toBe(200);
      const { plans, trialDays } = res.body.data;
      expect(trialDays).toBe(30);
      expect(plans.length).toBeGreaterThanOrEqual(3);
      const growth = plans.find((p: any) => p.code === 'GROWTH');
      expect(growth.price.NGN.monthly).toBe(7500000);
      expect(growth.price.USD.monthly).toBe(5500);
      expect(growth.price.NGN.yearly).toBeGreaterThan(growth.price.NGN.monthly);
      expect(growth.features).toContain('pharmacy');
      expect(growth).not.toHaveProperty('paystackPlanNgn');
      for (const key of ['code', 'name', 'price', 'limits', 'features']) expect(growth).toHaveProperty(key);
    });

    it('serves clinic branding for the sign-in page and null for unknown slugs', async () => {
      const def = await api().get('/api/public/branding');
      expect(def.status).toBe(200);
      expect(def.body.data.clinic).not.toBeNull();
      expect(def.body.data).toHaveProperty('platformName');

      const unknown = await api().get('/api/public/branding?slug=no-such-clinic-xyz');
      expect(unknown.status).toBe(200);
      expect(unknown.body.data.clinic).toBeNull();

      const platform = await api().get('/api/public/branding?slug=platform');
      expect(platform.body.data.clinic).toBeNull();

      const defaults = await api().get('/api/public/platform');
      expect(defaults.status).toBe(200);
      expect(defaults.body.data.trialDays).toBe(30);
    });
  });

  describe('self-serve signup', () => {
    // Runs first while this IP's sign-up window is still empty.
    it('throttles sign-up attempts per IP once the hourly allowance is spent', async () => {
      process.env.SIGNUP_MAX_PER_HOUR = '1';
      try {
        const first = await signup({ email: `clinic.rl1.${runId}@emr.test`, slug: `rl-one-${runId}`, clinicName: `Lemon Rate ${runId}` });
        expect(first.status).toBe(201);
        const second = await signup({ email: `clinic.rl2.${runId}@emr.test`, slug: `rl-two-${runId}`, clinicName: `Lemon Rate Two ${runId}` });
        expect(second.status).toBe(429);
        expect(second.body.success).not.toBe(true);
      } finally {
        process.env.SIGNUP_MAX_PER_HOUR = '200';
      }
      // The signup that got through was created; the throttled one was not.
      expect(await prisma.organisation.count({ where: { slug: `rl-one-${runId}` } })).toBe(1);
      expect(await prisma.organisation.count({ where: { slug: `rl-two-${runId}` } })).toBe(0);
      const rateOrg = await prisma.organisation.findUnique({ where: { slug: `rl-one-${runId}` } });
      if (rateOrg) await cleanupOrg(rateOrg.id);
    });

    it('creates a clinic on a 30-day trial with an admin, a subscription and a working session', async () => {
      const before = Date.now();
      const res = await signup({ clinicName: `Lemon Clinic ${runId}` });
      expect(res.status).toBe(201);
      const { token, organisation, user } = res.body.data;
      clinicAId = organisation.id;
      clinicAToken = token;
      clinicAEmail = user.email;

      expect(organisation.status).toBe('TRIALING');
      expect(organisation.plan).toBe('GROWTH');
      expect(organisation.slug).toBe(`lemon-clinic-${runId}`);
      expect(user.role).toBe('ADMIN');
      const trial = new Date(organisation.trialEndsAt).getTime();
      expect(trial).toBeGreaterThanOrEqual(before + 30 * DAY - 60_000);
      expect(trial).toBeLessThanOrEqual(Date.now() + 30 * DAY + 60_000);

      const org = await prisma.organisation.findUnique({ where: { id: organisation.id } });
      expect(org?.dataRetentionDays).toBe(90);
      expect(org?.currency).toBe('NGN');
      const subscription = await prisma.subscription.findFirst({ where: { organisationId: organisation.id } });
      expect(subscription?.status).toBe('TRIALING');
      expect(subscription?.amount).toBe(75000000);

      const me = await api().get('/api/auth/me').set(auth(token));
      expect(me.status).toBe(200);
    });

    it('rejects duplicate email, taken slug, reserved slug, weak password and missing terms', async () => {
      const dupEmail = await signup({ email: clinicAEmail, clinicName: `Other ${runId}`, slug: `other-${runId}` });
      expect(dupEmail.status).toBe(409);

      const dupSlug = await signup({ email: `clinic.slug.${runId}@emr.test`, slug: `lemon-clinic-${runId}` });
      expect(dupSlug.status).toBe(409);

      const reserved = await signup({ email: `clinic.res.${runId}@emr.test`, slug: 'platform' });
      expect(reserved.status).toBe(400);

      const weak = await signup({ email: `clinic.weak.${runId}@emr.test`, password: 'short', slug: `weak-${runId}` });
      expect(weak.status).toBe(400);

      const noTerms = await signup({ email: `clinic.terms.${runId}@emr.test`, slug: `terms-${runId}`, acceptedTerms: false });
      expect(noTerms.status).toBe(400);

      const badPlan = await signup({ email: `clinic.plan.${runId}@emr.test`, slug: `plan-${runId}`, planCode: 'FREEBIE' });
      expect(badPlan.status).toBe(400);

      const created = await prisma.organisation.count({ where: { slug: { in: [`other-${runId}`, `weak-${runId}`, `terms-${runId}`, `plan-${runId}`] } } });
      expect(created).toBe(0);
    });

    it('rejects malformed bodies without crashing', async () => {
      const res = await api().post('/api/public/signup').send({});
      expect(res.status).toBe(400);
      expect(res.body.success).not.toBe(true);
      expect(typeof res.body.message).toBe('string');
    });

  });

  describe('clinic billing (admin)', () => {
    it('returns the clinic overview with plan, usage, features and no provider secrets', async () => {
      const res = await api().get('/api/subscription').set(auth(clinicAToken));
      expect(res.status).toBe(200);
      const d = res.body.data;
      expect(d.organisation.id).toBe(clinicAId);
      expect(d.currentPlan.code).toBe('GROWTH');
      expect(d.features).toEqual(expect.arrayContaining(['core', 'lab', 'pharmacy', 'hmoClaims']));
      expect(d.usage.doctors).toEqual({ used: 0, limit: 10 });
      expect(d.retentionOptions).toEqual([30, 60, 90]);
      expect(JSON.stringify(d)).not.toContain('Bearer');
      expect(d.subscription.status).toBe('TRIALING');
    });

    it('only lets an admin of a clinic use it; other staff and anonymous callers are refused', async () => {
      expect((await api().get('/api/subscription')).status).toBe(401);
      const docEmail = `clinic.a.doc.${runId}@emr.test`;
      const doctor = await prisma.user.create({
        data: { email: docEmail, password: await bcrypt.hash(password, 10), firstName: 'Doc', lastName: 'One', role: 'DOCTOR', organisationId: clinicAId, doctorProfile: { create: {} } },
      });
      createdUserIds.push(doctor.id);
      const docLogin = await api().post('/api/auth/login').send({ email: docEmail, password });
      expect(docLogin.status).toBe(200);
      const docToken = docLogin.body.data.token;
      expect((await api().get('/api/subscription').set(auth(docToken))).status).toBe(403);
      expect((await api().get('/api/subscription').set(auth(ownerToken))).status).toBe(403);
    });

    it('lets the clinic choose retention within 30–90 days only', async () => {
      const ok = await api().patch('/api/subscription/retention').set(auth(clinicAToken)).send({ dataRetentionDays: 60 });
      expect(ok.status).toBe(200);
      expect(ok.body.data.organisation.dataRetentionDays).toBe(60);
      expect((await prisma.organisation.findUnique({ where: { id: clinicAId } }))?.dataRetentionDays).toBe(60);

      for (const bad of [45, 120, 'sixty', null]) {
        const res = await api().patch('/api/subscription/retention').set(auth(clinicAToken)).send({ dataRetentionDays: bad });
        expect(res.status).toBe(400);
      }
      expect((await prisma.organisation.findUnique({ where: { id: clinicAId } }))?.dataRetentionDays).toBe(60);
    });

    it('refuses card checkout when Paystack is not configured and never creates a pending payment', async () => {
      delete process.env.PAYSTACK_SECRET_KEY;
      const res = await api().post('/api/subscription/checkout').set(auth(clinicAToken)).send({ planCode: 'GROWTH', cycle: 'MONTHLY', currency: 'NGN' });
      expect(res.status).toBe(503);
      // The attempt is kept as an audit row, but it is never left pending or successful.
      const live = await prisma.subscriptionPayment.count({ where: { organisationId: clinicAId, status: { in: ['PENDING', 'SUCCESS'] } } });
      expect(live).toBe(0);
    });

    it('cancelling during a trial ends access immediately, including for existing sessions', async () => {
      // Clinic B is created for this destructive step so clinic A stays usable below.
      const b = await signup({ clinicName: `Lemon Clinic B ${runId}`, email: `clinic.b.${runId}@emr.test`, slug: `lemon-clinic-b-${runId}`, planCode: 'STARTER' });
      expect(b.status).toBe(201);
      clinicBId = b.body.data.organisation.id;
      clinicBToken = b.body.data.token;

      const cancel = await api().post('/api/subscription/cancel').set(auth(clinicBToken)).send({});
      expect(cancel.status).toBe(200);
      expect(cancel.body.data.organisation.status).toBe('CANCELLED');

      expect((await api().get('/api/auth/me').set(auth(clinicBToken))).status).toBe(403);
      const login = await api().post('/api/auth/login').send({ email: `clinic.b.${runId}@emr.test`, password });
      expect(login.status).toBe(403);
      expect(login.body.details?.code).toBe('ORG_BLOCKED');
    });
  });

  describe('plan feature gates', () => {
    it('locks lab modules on Starter and unlocks them on Growth without changing the app', async () => {
      const c = await signup({ clinicName: `Lemon Clinic C ${runId}`, email: `clinic.c.${runId}@emr.test`, slug: `lemon-clinic-c-${runId}`, planCode: 'STARTER' });
      expect(c.status).toBe(201);
      const orgId = c.body.data.organisation.id;
      const token = c.body.data.token;
      // Move off trial so the plan's feature list applies (trials unlock everything).
      await prisma.organisation.update({ where: { id: orgId }, data: { status: 'ACTIVE' } });

      const lockedLab = await api().get('/api/lab-orders').set(auth(token));
      expect(lockedLab.status).toBe(403);
      const lockedPharm = await api().get('/api/pharmacy/queue').set(auth(token));
      expect(lockedPharm.status).toBe(403);

      await prisma.organisation.update({ where: { id: orgId }, data: { plan: 'GROWTH' } });
      const openPharm = await api().get('/api/pharmacy/queue').set(auth(token));
      expect([200, 403]).toContain(openPharm.status);
      if (openPharm.status === 403) expect(openPharm.body.details?.code).not.toBe('PLAN_FEATURE');
    });
  });

  describe('platform console access control', () => {
    it('admits only platform staff', async () => {
      expect((await api().get('/api/platform/overview')).status).toBe(401);
      expect((await api().get('/api/platform/overview').set(auth(clinicAToken))).status).toBe(403);
      expect((await api().get('/api/platform/overview').set(auth(ownerToken))).status).toBe(200);
      expect((await api().get('/api/platform/overview').set(auth(supportToken))).status).toBe(200);
    });

    it('gives support read access but blocks owner-only actions', async () => {
      expect((await api().get('/api/platform/clinics').set(auth(supportToken))).status).toBe(200);
      expect((await api().put('/api/platform/settings').set(auth(supportToken)).send({ usdRateNgn: 1700 })).status).toBe(403);
      const chg = await api().post(`/api/platform/clinics/${clinicAId}/change-plan`).set(auth(supportToken)).send({ planCode: 'PRO', cycle: 'MONTHLY', currency: 'NGN' });
      expect(chg.status).toBe(403);
    });
  });

  describe('platform owner console', () => {
    it('overview aggregates clinics, revenue and subscriptions', async () => {
      const res = await api().get('/api/platform/overview').set(auth(ownerToken));
      expect(res.status).toBe(200);
      const d = res.body.data;
      expect(d.clinics.total).toBeGreaterThanOrEqual(1);
      expect(d.clinics.byStatus).toHaveProperty('TRIALING');
      expect(d).toHaveProperty('recentClinics');
      expect(d).toHaveProperty('recentPayments');
      expect(d).toHaveProperty('revenue');
      expect(Array.isArray(d.revenue.series)).toBe(true);
      expect(d).toHaveProperty('usage');
      expect(d).toHaveProperty('generatedAt');
    });

    it('lists and searches clinics without leaking the platform tenant as a clinic', async () => {
      const res = await api().get('/api/platform/clinics').set(auth(ownerToken)).query({ search: `Lemon Clinic ${runId}` });
      expect(res.status).toBe(200);
      const rows = res.body.data.rows;
      expect(rows.some((r: any) => r.id === clinicAId)).toBe(true);
      expect(rows.some((r: any) => r.id === 'org_platform')).toBe(false);
      expect(rows.some((r: any) => r.id === 'org_default')).toBe(false);
    });

    it('shows a clinic detail, extends trials and enforces limits on the inputs', async () => {
      const detail = await api().get(`/api/platform/clinics/${clinicAId}`).set(auth(ownerToken));
      expect(detail.status).toBe(200);
      expect(JSON.stringify(detail.body.data)).not.toContain(password);
      expect((await api().get('/api/platform/clinics/org_platform').set(auth(ownerToken))).status).toBe(404);

      const before = (await prisma.organisation.findUnique({ where: { id: clinicAId } }))!;
      const ext = await api().post(`/api/platform/clinics/${clinicAId}/extend-trial`).set(auth(ownerToken)).send({ days: 7 });
      expect(ext.status).toBe(200);
      const after = (await prisma.organisation.findUnique({ where: { id: clinicAId } }))!;
      expect(after.trialEndsAt!.getTime() - before.trialEndsAt!.getTime()).toBe(7 * DAY);

      for (const bad of [0, 91, 1.5, 'ten']) {
        expect((await api().post(`/api/platform/clinics/${clinicAId}/extend-trial`).set(auth(ownerToken)).send({ days: bad })).status).toBe(400);
      }

      const retention = await api().patch(`/api/platform/clinics/${clinicAId}/retention`).set(auth(ownerToken)).send({ days: 45 });
      expect(retention.status).toBe(400);
      expect((await api().patch(`/api/platform/clinics/${clinicAId}/retention`).set(auth(ownerToken)).send({ days: 30 })).status).toBe(200);
    });

    it('suspends and reactivates a clinic, cutting off its sessions immediately', async () => {
      const suspend = await api().post(`/api/platform/clinics/${clinicAId}/suspend`).set(auth(ownerToken)).send({ reason: 'Test suspension' });
      expect(suspend.status).toBe(200);
      expect((await prisma.organisation.findUnique({ where: { id: clinicAId } }))?.status).toBe('SUSPENDED');

      const blocked = await api().get('/api/auth/me').set(auth(clinicAToken));
      expect(blocked.status).toBe(403);
      expect((await api().post('/api/auth/login').send({ email: clinicAEmail, password })).status).toBe(403);

      const reactivate = await api().post(`/api/platform/clinics/${clinicAId}/reactivate`).set(auth(ownerToken)).send({});
      expect(reactivate.status).toBe(200);
      expect((await api().get('/api/auth/me').set(auth(clinicAToken))).status).toBe(200);
      expect((await api().post(`/api/platform/clinics/${clinicAId}/suspend`).set(auth(ownerToken)).send({})).status).toBe(200);
      expect((await api().post(`/api/platform/clinics/${clinicAId}/reactivate`).set(auth(ownerToken)).send({})).status).toBe(200);
    });

    it('changes a clinic plan and puts it on an active paid period', async () => {
      const res = await api().post(`/api/platform/clinics/${clinicAId}/change-plan`).set(auth(ownerToken)).send({ planCode: 'PRO', cycle: 'MONTHLY', currency: 'USD' });
      expect(res.status).toBe(200);
      expect(res.body.data.plan).toBe('PRO');
      const org = await prisma.organisation.findUnique({ where: { id: clinicAId } });
      expect(org?.status).toBe('ACTIVE');
      expect(org?.plan).toBe('PRO');
      const sub = await prisma.subscription.findFirst({ where: { organisationId: clinicAId }, orderBy: { createdAt: 'desc' } });
      expect(sub?.status).toBe('ACTIVE');
      expect(sub?.amount).toBe(12000);
      expect(sub?.currency).toBe('USD');
      expect(sub?.periodEnd.getTime()).toBeGreaterThan(Date.now());
    });

    it('lists plans with subscriber counts', async () => {
      const res = await api().get('/api/platform/plans').set(auth(ownerToken));
      expect(res.status).toBe(200);
      const rows = res.body.data.plans || res.body.data;
      const pro = rows.find((p: any) => p.code === 'PRO');
      expect(pro).toBeDefined();
      expect(pro.subscriberCount ?? pro.subscribers ?? pro.count).toBeGreaterThanOrEqual(1);
    });

    it('returns a billing summary and payment history', async () => {
      const summary = await api().get('/api/platform/billing/summary').set(auth(ownerToken));
      expect(summary.status).toBe(200);
      expect(summary.body.data).toHaveProperty('mrr');
      const payments = await api().get('/api/platform/payments').set(auth(ownerToken));
      expect(payments.status).toBe(200);
      expect(payments.body.data).toHaveProperty('rows');
      const subs = await api().get('/api/platform/subscriptions').set(auth(ownerToken));
      expect(subs.status).toBe(200);
      expect(Array.isArray(subs.body.data.rows)).toBe(true);
      const webhooks = await api().get('/api/platform/webhooks').set(auth(ownerToken));
      expect(webhooks.status).toBe(200);
    });

    it('updates platform settings with validation and reflects them publicly', async () => {
      const before = (await api().get('/api/platform/settings').set(auth(ownerToken))).body.data.settings;
      expect(before.usdRateNgn).toBeGreaterThan(0);
      expect(before.trialDays).toBe(30);

      expect((await api().put('/api/platform/settings').set(auth(ownerToken)).send({ usdRateNgn: -5 })).status).toBe(400);
      expect((await api().put('/api/platform/settings').set(auth(ownerToken)).send({ notASetting: 'x' })).status).toBe(400);
      expect((await api().put('/api/platform/settings').set(auth(ownerToken)).send({ retirement: 30 })).status).toBe(400);

      const put = await api().put('/api/platform/settings').set(auth(ownerToken)).send({ usdRateNgn: 1650 });
      expect(put.status).toBe(200);
      expect(put.body.data.settings.usdRateNgn).toBe(1650);
      const pub = await api().get('/api/public/platform');
      expect(pub.body.data.usdRateNgn).toBe(1650);

      const restore = await api().put('/api/platform/settings').set(auth(ownerToken)).send({ usdRateNgn: before.usdRateNgn });
      expect(restore.status).toBe(200);
    });

    it('manages support staff: owner creates, support cannot, self-protection holds', async () => {
      const email = `platform.staff.${runId}@emr.test`;
      const createBySupport = await api().post('/api/platform/staff').set(auth(supportToken)).send({ email, firstName: 'New', lastName: 'Support', password, role: 'PLATFORM_SUPPORT' });
      expect(createBySupport.status).toBe(403);

      const create = await api().post('/api/platform/staff').set(auth(ownerToken)).send({ email, firstName: 'New', lastName: 'Support', password, role: 'PLATFORM_SUPPORT' });
      expect(create.status).toBe(201);
      const staffId = create.body.data.id ?? create.body.data.user?.id;
      if (staffId) createdUserIds.push(staffId);

      const list = await api().get('/api/platform/staff').set(auth(ownerToken));
      expect(list.status).toBe(200);
      const staffRows = list.body.data.rows || list.body.data;
      expect(staffRows.some((s: any) => s.email === email)).toBe(true);

      const supportLogin = await api().post('/api/auth/login').send({ email, password });
      expect(supportLogin.status).toBe(200);
      const staffToken = supportLogin.body.data.token;
      expect((await api().get('/api/platform/overview').set(auth(staffToken))).status).toBe(200);

      const promote = await api().patch(`/api/platform/staff/${staffId}`).set(auth(ownerToken)).send({ role: 'PLATFORM_OWNER' });
      expect(promote.status).toBe(200);
      const deactivate = await api().patch(`/api/platform/staff/${staffId}`).set(auth(ownerToken)).send({ status: 'INACTIVE' });
      expect(deactivate.status).toBe(200);
      expect((await api().get('/api/platform/overview').set(auth(staffToken))).status).toBe(401);

      const owner = await prisma.user.findFirst({ where: { email: `platform.owner.${runId}@emr.test` } });
      const selfDemote = await api().patch(`/api/platform/staff/${owner!.id}`).set(auth(ownerToken)).send({ role: 'PLATFORM_SUPPORT' });
      expect(selfDemote.status).toBe(400);
    });

    it('writes an audit trail for platform actions', async () => {
      const res = await api().get('/api/platform/audit').set(auth(ownerToken)).query({ search: runId, limit: 100 });
      expect(res.status).toBe(200);
      const actions = res.body.data.rows.map((r: any) => r.action);
      expect(actions).toEqual(expect.arrayContaining(['CLINIC_SUSPENDED', 'CLINIC_REACTIVATED', 'CLINIC_PLAN_CHANGED', 'PLATFORM_SETTINGS_UPDATED']));
      expect(res.body.data.rows.every((r: any) => r.actorEmail.includes(`.${runId}@emr.test`))).toBe(true);
      expect(JSON.stringify(res.body.data.rows)).not.toContain(password);
    });
  });

  describe('platform account security', () => {
    it('locks a platform owner without MFA out of the console until enrolment, then keeps MFA on', async () => {
      const user = await prisma.user.create({
        data: {
          email: `platform.unenrolled.${runId}@emr.test`,
          password: await bcrypt.hash(password, 10),
          firstName: 'Unenrolled',
          lastName: 'Owner',
          role: 'PLATFORM_OWNER',
          organisationId: 'org_platform',
          status: 'ACTIVE',
        },
      });
      createdUserIds.push(user.id);
      const loginRes = await api().post('/api/auth/login').send({ email: user.email, password });
      expect(loginRes.status).toBe(200);
      expect(loginRes.body.data.user.mfaEnabled).toBe(false);
      const token = loginRes.body.data.token as string;

      const blocked = await api().get('/api/platform/overview').set(auth(token));
      expect(blocked.status).toBe(403);
      expect(blocked.body.details?.code).toBe('MFA_SETUP_REQUIRED');
      // Auth endpoints stay reachable so the owner can sign out or complete enrolment.
      expect((await api().get('/api/auth/mfa/status').set(auth(token))).status).toBe(200);

      const setup = await api().post('/api/auth/mfa/setup').set(auth(token));
      expect(setup.status).toBe(200);
      const secret = setup.body.data.secret as string;
      const enable = await api().post('/api/auth/mfa/enable').set(auth(token)).send({ code: generateTotp(secret) });
      expect(enable.status).toBe(200);
      expect(enable.body.data.recoveryCodes).toHaveLength(10);
      expect((await api().get('/api/platform/overview').set(auth(token))).status).toBe(200);

      const disable = await api().post('/api/auth/mfa/disable').set(auth(token)).send({ password, code: generateTotp(secret) });
      expect(disable.status).toBe(400);
      expect(disable.body.message).toMatch(/required for platform owners/i);

      const selfReset = await api().post(`/api/platform/staff/${user.id}/reset-mfa`).set(auth(token));
      expect(selfReset.status).toBe(400);
      expect(selfReset.body.message).toMatch(/cannot reset your own/i);
    });

    it('lets only an owner reset another staff member MFA, clearing codes and revoking sessions', async () => {
      const email = `platform.reset.${runId}@emr.test`;
      const create = await api().post('/api/platform/staff').set(auth(ownerToken)).send({ email, firstName: 'Reset', lastName: 'Target', password, role: 'PLATFORM_SUPPORT' });
      expect(create.status).toBe(201);
      const staffId = create.body.data.id ?? create.body.data.user?.id;
      expect(staffId).toBeTruthy();
      createdUserIds.push(staffId);

      const firstLogin = await api().post('/api/auth/login').send({ email, password });
      expect(firstLogin.status).toBe(200);
      const staffToken = firstLogin.body.data.token as string;
      const setup = await api().post('/api/auth/mfa/setup').set(auth(staffToken));
      expect(setup.status).toBe(200);
      const secret = setup.body.data.secret as string;
      const enable = await api().post('/api/auth/mfa/enable').set(auth(staffToken)).send({ code: generateTotp(secret) });
      expect(enable.status).toBe(200);

      const challenged = await api().post('/api/auth/login').send({ email, password });
      expect(challenged.body.data.mfaRequired).toBe(true);
      const secondLogin = await api().post('/api/auth/login').send({
        email,
        password,
        mfaCode: generateTotp(secret),
        challengeToken: challenged.body.data.challengeToken,
      });
      expect(secondLogin.status).toBe(200);
      const secondToken = secondLogin.body.data.token as string;
      expect((await api().get('/api/auth/me').set(auth(staffToken))).status).toBe(200);
      expect((await api().get('/api/auth/me').set(auth(secondToken))).status).toBe(200);

      expect((await api().post(`/api/platform/staff/${staffId}/reset-mfa`).set(auth(staffToken))).status).toBe(403);
      expect((await api().post(`/api/platform/staff/${staffId}/reset-mfa`).set(auth(supportToken))).status).toBe(403);

      const reset = await api().post(`/api/platform/staff/${staffId}/reset-mfa`).set(auth(ownerToken));
      expect(reset.status).toBe(200);
      expect(reset.body.data.message).toMatch(/reset for Reset Target/i);

      expect((await api().get('/api/auth/me').set(auth(staffToken))).status).toBe(401);
      expect((await api().get('/api/auth/me').set(auth(secondToken))).status).toBe(401);
      const row = await prisma.user.findUniqueOrThrow({ where: { id: staffId }, select: { mfaEnabled: true, mfaSecret: true, mfaPendingSecret: true, _count: { select: { recoveryCodes: true, sessions: true } } } });
      expect(row.mfaEnabled).toBe(false);
      expect(row.mfaSecret).toBeNull();
      expect(row.mfaPendingSecret).toBeNull();
      expect(row._count.recoveryCodes).toBe(0);
      expect(row._count.sessions).toBe(0);

      const audit = await prisma.platformAuditLog.findFirst({ where: { action: 'PLATFORM_STAFF_MFA_RESET', targetId: staffId } });
      expect(audit?.actorId).toBe((await prisma.user.findFirstOrThrow({ where: { email: `platform.owner.${runId}@emr.test` } })).id);

      const again = await api().post(`/api/platform/staff/${staffId}/reset-mfa`).set(auth(ownerToken));
      expect(again.status).toBe(400);
      expect(again.body.message).toMatch(/not enabled/i);
    });
  });
});
