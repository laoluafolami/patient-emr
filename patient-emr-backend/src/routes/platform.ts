import { Router, Request, Response, NextFunction } from 'express';
import bcrypt from 'bcrypt';
import { BillingCycle, OrganisationStatus, Prisma, SubscriptionStatus, UserRole } from '@prisma/client';
import prisma from '../lib/prisma';
import { runUnscoped } from '../lib/tenant';
import { authenticate, authorize, requirePlatformMfa } from '../middleware/auth';
import { ApiError } from '../middleware/errorHandler';
import { validateEmail, validateName, validatePassword, sanitizeString } from '../utils/validation';
import {
  ALL_FEATURES,
  PLATFORM_ORGANISATION_ID,
  PlatformSettings,
  loadPlatformSettings,
  parseRetentionOptions,
  validatePlatformSetting,
  PLATFORM_SETTING_KEYS,
} from '../utils/subscription';
import {
  addCycle,
  applySubscriptionPayment,
  logPlatformAudit,
  monthlyEquivalent,
  newReceiptNumber,
  parseIntent,
  planPrice,
} from '../utils/platformBilling';
import { collectObservability } from '../observability/monitor';
import { sendTestNotification } from '../observability/alerts';

/**
 * Platform owner console API. Every handler runs inside runUnscoped(), and every query
 * names its organisation explicitly — this is the only place in the app that reads across
 * tenants, and it is walled behind PLATFORM_OWNER / PLATFORM_SUPPORT sessions.
 */
const router = Router();
router.use(authenticate);
router.use(authorize(UserRole.PLATFORM_OWNER, UserRole.PLATFORM_SUPPORT));
router.use(requirePlatformMfa);

type Handler = (req: Request, res: Response) => Promise<void>;
const unscoped = (fn: Handler) => (req: Request, res: Response, next: NextFunction) => {
  runUnscoped(() => fn(req, res).catch(next));
};
const ownerOnly = authorize(UserRole.PLATFORM_OWNER);

const paging = (req: Request, defaultLimit = 12) => {
  const page = Math.max(1, parseInt(String(req.query.page ?? '1'), 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit ?? String(defaultLimit)), 10) || defaultLimit));
  return { page, limit, skip: (page - 1) * limit };
};

const ok = (res: Response, data: unknown) => res.json({ success: true, data });

const DAY = 24 * 60 * 60 * 1000;
const startOfMonth = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));

// ---------------------------------------------------------------- overview

router.get(
  '/overview',
  unscoped(async (_req, res) => {
    const settings = await loadPlatformSettings();
    const [orgs, subscriptions, payments, audit, latestPayments] = await Promise.all([
      prisma.organisation.findMany({ where: { id: { not: PLATFORM_ORGANISATION_ID } } }),
      prisma.subscription.findMany({ orderBy: { createdAt: 'desc' } }),
      prisma.subscriptionPayment.findMany({
        where: { status: 'SUCCESS' },
        select: { amount: true, currency: true, paidAt: true, createdAt: true, provider: true },
      }),
      prisma.platformAuditLog.findMany({ orderBy: { createdAt: 'desc' }, take: 8 }),
      prisma.subscriptionPayment.findMany({ orderBy: { createdAt: 'desc' }, take: 6, include: { organisation: { select: { name: true, displayName: true } } } }),
    ]);

    // Latest subscription per clinic (rows are newest first).
    const latestSub = new Map<string, (typeof subscriptions)[number]>();
    for (const sub of subscriptions) if (!latestSub.has(sub.organisationId)) latestSub.set(sub.organisationId, sub);

    const now = new Date();
    const monthStart = startOfMonth(now);
    const inSevenDays = new Date(now.getTime() + 7 * DAY);

    const byStatus: Record<string, number> = { TRIALING: 0, ACTIVE: 0, PAST_DUE: 0, SUSPENDED: 0, CANCELLED: 0 };
    let newThisMonth = 0;
    let trialEndingSoon = 0;
    for (const org of orgs) {
      byStatus[org.status] = (byStatus[org.status] ?? 0) + 1;
      if (org.createdAt >= monthStart) newThisMonth += 1;
      if (org.status === 'TRIALING' && org.trialEndsAt && org.trialEndsAt > now && org.trialEndsAt <= inSevenDays) trialEndingSoon += 1;
    }

    let mrrNgn = 0;
    let mrrUsd = 0;
    for (const sub of latestSub.values()) {
      if (sub.status !== 'ACTIVE') continue;
      const m = monthlyEquivalent(sub.amount, sub.cycle);
      if (sub.currency === 'USD') mrrUsd += m;
      else mrrNgn += m;
    }
    const mrrCombinedNgn = mrrNgn + mrrUsd * settings.usdRateNgn;

    // Revenue series for the last 12 months (UTC months).
    const months: { key: string; label: string; ngn: number; usd: number }[] = [];
    for (let i = 11; i >= 0; i -= 1) {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
      months.push({ key: d.toISOString().slice(0, 7), label: d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' }), ngn: 0, usd: 0 });
    }
    const monthIndex = new Map(months.map((m, i) => [m.key, i]));
    let totalNgn = 0;
    let totalUsd = 0;
    let monthNgn = 0;
    let monthUsd = 0;
    for (const p of payments) {
      const when = p.paidAt ?? p.createdAt;
      const key = when.toISOString().slice(0, 7);
      const idx = monthIndex.get(key);
      if (p.currency === 'USD') {
        totalUsd += p.amount;
        if (idx !== undefined) months[idx].usd += p.amount;
        if (when >= monthStart) monthUsd += p.amount;
      } else {
        totalNgn += p.amount;
        if (idx !== undefined) months[idx].ngn += p.amount;
        if (when >= monthStart) monthNgn += p.amount;
      }
    }

    const planDistribution = new Map<string, number>();
    for (const org of orgs) planDistribution.set(org.plan, (planDistribution.get(org.plan) ?? 0) + 1);

    const [patients, users, visits, consultations, invoices, plans] = await Promise.all([
      prisma.patientProfile.count(),
      prisma.user.count({ where: { organisationId: { not: PLATFORM_ORGANISATION_ID } } }),
      prisma.visit.count(),
      prisma.consultation.count(),
      prisma.invoice.count(),
      prisma.plan.findMany({ orderBy: { sortOrder: 'asc' } }),
    ]);

    const recentClinics = await Promise.all(
      [...orgs]
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(0, 6)
        .map(async (org) => {
          const owner = await prisma.user.findFirst({
            where: { organisationId: org.id, role: 'ADMIN' },
            orderBy: { createdAt: 'asc' },
            select: { firstName: true, lastName: true, email: true },
          });
          const sub = latestSub.get(org.id) ?? null;
          return { id: org.id, name: org.displayName || org.name, slug: org.slug, plan: org.plan, status: org.status, createdAt: org.createdAt, trialEndsAt: org.trialEndsAt, owner, subscription: sub, primaryColor: org.primaryColor };
        })
    );

    ok(res, {
      generatedAt: now.toISOString(),
      settings: { platformName: settings.platformName, usdRateNgn: settings.usdRateNgn, defaultCurrency: settings.defaultCurrency },
      clinics: { total: orgs.length, byStatus, newThisMonth, trialEndingSoon },
      revenue: {
        mrrNgn,
        mrrUsd,
        mrrCombinedNgn,
        arrCombinedNgn: mrrCombinedNgn * 12,
        totalNgn,
        totalUsd,
        thisMonthNgn: monthNgn,
        thisMonthUsd: monthUsd,
        series: months,
      },
      usage: { patients, users, visits, consultations, invoices },
      planDistribution: [...planDistribution.entries()].map(([code, count]) => ({ code, name: plans.find((p) => p.code === code)?.name ?? code, count })),
      recentClinics,
      recentPayments: latestPayments,
      recentAudit: audit,
    });
  })
);

// ---------------------------------------------------------------- clinics

router.get(
  '/clinics',
  unscoped(async (req, res) => {
    const { page, limit, skip } = paging(req);
    const search = String(req.query.search ?? '').trim();
    const status = String(req.query.status ?? '').trim().toUpperCase();
    const plan = String(req.query.plan ?? '').trim().toUpperCase();

    const where: Prisma.OrganisationWhereInput = { id: { not: PLATFORM_ORGANISATION_ID } };
    if (search) {
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { displayName: { contains: search, mode: 'insensitive' } },
        { slug: { contains: search, mode: 'insensitive' } },
        { billingEmail: { contains: search, mode: 'insensitive' } },
      ];
    }
    if (status && status in OrganisationStatus) where.status = status as OrganisationStatus;
    if (plan) where.plan = plan;

    const [total, orgs] = await Promise.all([
      prisma.organisation.count({ where }),
      prisma.organisation.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take: limit }),
    ]);
    const ids = orgs.map((o) => o.id);
    const [subs, roleCounts, admins] = await Promise.all([
      prisma.subscription.findMany({ where: { organisationId: { in: ids } }, orderBy: { createdAt: 'desc' } }),
      prisma.user.groupBy({ by: ['organisationId', 'role'], where: { organisationId: { in: ids } }, _count: { _all: true } }),
      prisma.user.findMany({ where: { organisationId: { in: ids }, role: 'ADMIN' }, orderBy: { createdAt: 'asc' }, select: { organisationId: true, email: true, firstName: true, lastName: true } }),
    ]);
    const latestSub = new Map<string, (typeof subs)[number]>();
    for (const s of subs) if (!latestSub.has(s.organisationId)) latestSub.set(s.organisationId, s);
    const planCodes = [...new Set(orgs.map((o) => o.plan))];
    const plans = await prisma.plan.findMany({ where: { code: { in: planCodes } } });

    const rows = orgs.map((org) => {
      const counts = { total: 0, doctors: 0, staff: 0, patients: 0 };
      for (const rc of roleCounts) {
        if (rc.organisationId !== org.id) continue;
        counts.total += rc._count._all;
        if (rc.role === 'DOCTOR') counts.doctors += rc._count._all;
        else if (rc.role === 'PATIENT') counts.patients += rc._count._all;
        else counts.staff += rc._count._all;
      }
      const sub = latestSub.get(org.id) ?? null;
      const planRow = plans.find((p) => p.code === org.plan);
      return {
        id: org.id,
        name: org.name,
        displayName: org.displayName,
        slug: org.slug,
        primaryColor: org.primaryColor,
        logoUrl: org.logoUrl,
        currency: org.currency,
        plan: org.plan,
        planName: planRow?.name ?? org.plan,
        status: org.status,
        trialEndsAt: org.trialEndsAt,
        graceEndsAt: org.graceEndsAt,
        dataRetentionDays: org.dataRetentionDays,
        isActive: org.isActive,
        createdAt: org.createdAt,
        owner: admins.find((a) => a.organisationId === org.id) ?? null,
        counts,
        subscription: sub ? { status: sub.status, cycle: sub.cycle, currency: sub.currency, amount: sub.amount, periodEnd: sub.periodEnd, cancelAtPeriodEnd: sub.cancelAtPeriodEnd } : null,
      };
    });

    ok(res, { rows, pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) } });
  })
);

const findClinic = async (id: string) => {
  const org = await prisma.organisation.findUnique({ where: { id } });
  if (!org || org.id === PLATFORM_ORGANISATION_ID) throw new ApiError(404, 'Clinic not found.');
  return org;
};

router.get(
  '/clinics/:id',
  unscoped(async (req, res) => {
    const org = await findClinic(req.params.id);
    const [plan, subs, payments, roleCounts, visits, consultations, invoices, audit, paystackRecent] = await Promise.all([
      prisma.plan.findUnique({ where: { code: org.plan } }),
      prisma.subscription.findMany({ where: { organisationId: org.id }, orderBy: { createdAt: 'desc' }, take: 10 }),
      prisma.subscriptionPayment.findMany({ where: { organisationId: org.id }, orderBy: { createdAt: 'desc' }, take: 10 }),
      prisma.user.groupBy({ by: ['role'], where: { organisationId: org.id }, _count: { _all: true } }),
      prisma.visit.count({ where: { organisationId: org.id } }),
      prisma.visit.findMany({ where: { organisationId: org.id }, select: { id: true } }),
      prisma.invoice.aggregate({ where: { organisationId: org.id, status: { not: 'VOID' } }, _count: { _all: true }, _sum: { totalKobo: true, amountPaidKobo: true } }),
      prisma.platformAuditLog.findMany({ where: { targetId: org.id }, orderBy: { createdAt: 'desc' }, take: 12 }),
      prisma.platformWebhookEvent.count({ where: { status: 'PROCESSED' } }),
    ]);
    const staff = await prisma.user.findMany({ where: { organisationId: org.id }, orderBy: { createdAt: 'asc' }, select: { id: true, email: true, firstName: true, lastName: true, role: true, status: true, createdAt: true } });
    // Consultations are counted through visits of this clinic (consultation has no organisationId of its own).
    const consultationCount = consultations.length
      ? await prisma.consultation.count({ where: { visitId: { in: consultations.map((v) => v.id) } } })
      : 0;

    const roleCount = (role: string) => roleCounts.find((r) => r.role === role)?._count._all ?? 0;
    ok(res, {
      clinic: {
        ...org,
        planName: plan?.name ?? org.plan,
      },
      plan,
      subscriptions: subs,
      payments,
      staff,
      stats: {
        users: roleCounts.reduce((sum, r) => sum + r._count._all, 0),
        doctors: roleCount('DOCTOR'),
        patientAccounts: roleCount('PATIENT'),
        staffAccounts: roleCounts.filter((r) => r.role !== 'PATIENT' && r.role !== 'DOCTOR').reduce((sum, r) => sum + r._count._all, 0),
        visits,
        consultations: consultationCount,
        invoices: invoices._count._all,
        invoicedKobo: invoices._sum.totalKobo ?? 0,
        collectedKobo: invoices._sum.amountPaidKobo ?? 0,
      },
      audit,
      processedSubscriptionWebhooks: paystackRecent,
    });
  })
);

router.post(
  '/clinics/:id/extend-trial',
  unscoped(async (req, res) => {
    const org = await findClinic(req.params.id);
    const days = Number(req.body?.days);
    if (!Number.isInteger(days) || days < 1 || days > 90) throw new ApiError(400, 'Days must be a whole number between 1 and 90.');
    if (org.status !== 'TRIALING') throw new ApiError(409, 'Only a clinic on a trial can have its trial extended.');
    const now = Date.now();
    const base = Math.max(now, org.trialEndsAt ? org.trialEndsAt.getTime() : now);
    const trialEndsAt = new Date(base + days * DAY);
    await prisma.$transaction(async (tx) => {
      await tx.organisation.update({ where: { id: org.id }, data: { trialEndsAt } });
      await tx.subscription.updateMany({ where: { organisationId: org.id, status: 'TRIALING' }, data: { periodEnd: trialEndsAt, trialEndsAt } });
    });
    await logPlatformAudit(req, 'CLINIC_TRIAL_EXTENDED', 'organisation', org.id, { days, trialEndsAt, previous: org.trialEndsAt });
    ok(res, { trialEndsAt });
  })
);

router.post(
  '/clinics/:id/suspend',
  unscoped(async (req, res) => {
    const org = await findClinic(req.params.id);
    const reason = sanitizeString(String(req.body?.reason ?? '')).slice(0, 300) || 'Suspended by platform administrator';
    if (org.status === 'SUSPENDED') throw new ApiError(409, 'This clinic is already suspended.');
    await prisma.organisation.update({ where: { id: org.id }, data: { status: 'SUSPENDED', isActive: false } });
    await logPlatformAudit(req, 'CLINIC_SUSPENDED', 'organisation', org.id, { reason, previousStatus: org.status });
    ok(res, { status: 'SUSPENDED' });
  })
);

router.post(
  '/clinics/:id/reactivate',
  unscoped(async (req, res) => {
    const org = await findClinic(req.params.id);
    if (org.status !== 'SUSPENDED') throw new ApiError(409, 'Only a suspended clinic can be reactivated.');
    const now = new Date();
    const latest = await prisma.subscription.findFirst({ where: { organisationId: org.id }, orderBy: { createdAt: 'desc' } });
    let status: OrganisationStatus = 'ACTIVE';
    if (latest && latest.status === 'ACTIVE' && latest.periodEnd > now) status = 'ACTIVE';
    else if (org.trialEndsAt && org.trialEndsAt > now) status = 'TRIALING';
    await prisma.organisation.update({ where: { id: org.id }, data: { status, isActive: true } });
    if (latest && status === 'TRIALING' && latest.status === 'TRIALING') {
      await prisma.subscription.update({ where: { id: latest.id }, data: { status: 'TRIALING' } });
    }
    await logPlatformAudit(req, 'CLINIC_REACTIVATED', 'organisation', org.id, { status });
    ok(res, { status });
  })
);

router.patch(
  '/clinics/:id/retention',
  unscoped(async (req, res) => {
    const org = await findClinic(req.params.id);
    const settings = await loadPlatformSettings();
    const allowed = parseRetentionOptions(settings);
    const days = Number(req.body?.days);
    if (!allowed.includes(days)) throw new ApiError(400, `Retention must be one of: ${allowed.join(', ')} days.`);
    await prisma.organisation.update({ where: { id: org.id }, data: { dataRetentionDays: days } });
    await logPlatformAudit(req, 'CLINIC_RETENTION_CHANGED', 'organisation', org.id, { days, previous: org.dataRetentionDays });
    ok(res, { dataRetentionDays: days });
  })
);

router.patch(
  '/clinics/:id',
  unscoped(async (req, res) => {
    const org = await findClinic(req.params.id);
    const data: Prisma.OrganisationUpdateInput = {};
    const b = req.body ?? {};
    if (typeof b.name === 'string' && b.name.trim()) data.name = sanitizeString(b.name).slice(0, 120);
    if (typeof b.displayName === 'string') data.displayName = sanitizeString(b.displayName).slice(0, 120) || null;
    if (typeof b.logoUrl === 'string') {
      const v = b.logoUrl.trim();
      if (v && !/^https?:\/\/.+/i.test(v)) throw new ApiError(400, 'Logo URL must start with http:// or https://.');
      data.logoUrl = v || null;
    }
    if (typeof b.primaryColor === 'string') {
      if (!/^#[0-9a-fA-F]{6}$/.test(b.primaryColor)) throw new ApiError(400, 'Primary colour must be a hex colour like #3A7BC8.');
      data.primaryColor = b.primaryColor;
    }
    if (typeof b.supportEmail === 'string') data.supportEmail = b.supportEmail.trim() || null;
    if (typeof b.billingEmail === 'string') {
      if (b.billingEmail.trim() && !validateEmail(b.billingEmail).valid) throw new ApiError(400, 'Billing email is not valid.');
      data.billingEmail = b.billingEmail.trim().toLowerCase() || null;
    }
    if (typeof b.customDomain === 'string') {
      const v = b.customDomain.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, '');
      if (v && !/^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/.test(v)) throw new ApiError(400, 'Custom domain must look like clinic.example.com.');
      data.customDomain = v || null;
    }
    if (Object.keys(data).length === 0) throw new ApiError(400, 'Nothing to update.');
    try {
      const updated = await prisma.organisation.update({ where: { id: org.id }, data });
      await logPlatformAudit(req, 'CLINIC_UPDATED', 'organisation', org.id, { fields: Object.keys(data) });
      ok(res, updated);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ApiError(409, 'That custom domain is already in use by another clinic.');
      throw error;
    }
  })
);

/** Put a clinic on a plan without a card payment (bank transfer, signed contract, comp). */
router.post(
  '/clinics/:id/change-plan',
  ownerOnly,
  unscoped(async (req, res) => {
    const org = await findClinic(req.params.id);
    const planCode = String(req.body?.planCode ?? '').trim().toUpperCase();
    const cycle: BillingCycle = req.body?.cycle === 'YEARLY' ? 'YEARLY' : 'MONTHLY';
    const currency = req.body?.currency === 'USD' ? 'USD' : 'NGN';
    const plan = await prisma.plan.findUnique({ where: { code: planCode } });
    if (!plan) throw new ApiError(404, 'Plan not found.');
    const amount = planPrice(plan, cycle, currency);
    const now = new Date();
    const periodEnd = planCode === 'ENTERPRISE' && amount === 0 ? addCycle(now, 'YEARLY') : addCycle(now, cycle);
    const existing = await prisma.subscription.findFirst({ where: { organisationId: org.id }, orderBy: { createdAt: 'desc' } });
    await prisma.$transaction(async (tx) => {
      if (existing) {
        await tx.subscription.update({ where: { id: existing.id }, data: { planCode, cycle, currency, amount, status: 'ACTIVE', periodStart: now, periodEnd, cancelAtPeriodEnd: false, cancelledAt: null, trialEndsAt: null } });
      } else {
        await tx.subscription.create({ data: { organisationId: org.id, planCode, cycle, currency, amount, status: 'ACTIVE', periodStart: now, periodEnd } });
      }
      await tx.organisation.update({ where: { id: org.id }, data: { plan: planCode, status: 'ACTIVE', isActive: true, graceEndsAt: null } });
    });
    await logPlatformAudit(req, 'CLINIC_PLAN_CHANGED', 'organisation', org.id, { planCode, cycle, currency, amount });
    ok(res, { plan: planCode, status: 'ACTIVE', periodEnd });
  })
);

// ---------------------------------------------------------------- plans

router.get(
  '/plans',
  unscoped(async (_req, res) => {
    const [plans, orgs] = await Promise.all([
      prisma.plan.findMany({ orderBy: { sortOrder: 'asc' } }),
      prisma.organisation.findMany({ where: { id: { not: PLATFORM_ORGANISATION_ID } }, select: { plan: true } }),
    ]);
    const counts = new Map<string, number>();
    for (const o of orgs) counts.set(o.plan, (counts.get(o.plan) ?? 0) + 1);
    ok(res, plans.map((p) => ({ ...p, subscribers: counts.get(p.code) ?? 0 })));
  })
);

const cleanPlanPrices = (body: Record<string, unknown>) => {
  const out: Record<string, number> = {};
  for (const key of ['monthlyPriceNgn', 'yearlyPriceNgn', 'monthlyPriceUsd', 'yearlyPriceUsd'] as const) {
    if (body[key] === undefined) continue;
    const n = Number(body[key]);
    if (!Number.isInteger(n) || n < 0) throw new ApiError(400, `${key} must be a whole number in minor units (kobo/cents), 0 or more.`);
    out[key] = n;
  }
  return out;
};
const cleanPlanLimits = (body: Record<string, unknown>) => {
  const out: Record<string, number | null> = {};
  for (const key of ['maxDoctors', 'maxStaff', 'maxPatients'] as const) {
    if (body[key] === undefined) continue;
    if (body[key] === null || body[key] === '') { out[key] = null; continue; }
    const n = Number(body[key]);
    if (!Number.isInteger(n) || n < 0) throw new ApiError(400, `${key} must be a whole number or empty for unlimited.`);
    out[key] = n;
  }
  return out;
};

router.post(
  '/plans',
  ownerOnly,
  unscoped(async (req, res) => {
    const b = req.body ?? {};
    const code = String(b.code ?? '').trim().toUpperCase();
    const name = sanitizeString(String(b.name ?? '')).trim();
    if (!/^[A-Z][A-Z0-9_]{1,23}$/.test(code)) throw new ApiError(400, 'Code must be 2–24 characters: letters, digits, underscore (e.g. GROWTH).');
    if (!name) throw new ApiError(400, 'Plan name is required.');
    const existing = await prisma.plan.findUnique({ where: { code } });
    if (existing) throw new ApiError(409, 'A plan with that code already exists.');
    const created = await prisma.plan.create({
      data: {
        code,
        name: name.slice(0, 60),
        tagline: b.tagline ? sanitizeString(String(b.tagline)).slice(0, 120) : null,
        description: b.description ? sanitizeString(String(b.description)).slice(0, 600) : null,
        ...cleanPlanPrices(b),
        ...cleanPlanLimits(b),
        sortOrder: Number.isInteger(Number(b.sortOrder)) ? Number(b.sortOrder) : 50,
      },
    });
    await logPlatformAudit(req, 'PLAN_CREATED', 'plan', created.id, { code, name });
    ok(res, created);
  })
);

router.patch(
  '/plans/:id',
  ownerOnly,
  unscoped(async (req, res) => {
    const plan = await prisma.plan.findUnique({ where: { id: req.params.id } });
    if (!plan) throw new ApiError(404, 'Plan not found.');
    const b = req.body ?? {};
    const data: Prisma.PlanUpdateInput = { ...cleanPlanPrices(b), ...cleanPlanLimits(b) };
    if (typeof b.name === 'string' && b.name.trim()) data.name = sanitizeString(b.name).trim().slice(0, 60);
    if (typeof b.tagline === 'string') data.tagline = sanitizeString(b.tagline).slice(0, 120) || null;
    if (typeof b.description === 'string') data.description = sanitizeString(b.description).slice(0, 600) || null;
    if (typeof b.isActive === 'boolean') data.isActive = b.isActive;
    if (typeof b.isPublic === 'boolean') data.isPublic = b.isPublic;
    if (Number.isInteger(Number(b.sortOrder))) data.sortOrder = Number(b.sortOrder);
    if (typeof b.paystackPlanNgn === 'string') data.paystackPlanNgn = b.paystackPlanNgn.trim() || null;
    if (typeof b.paystackPlanUsd === 'string') data.paystackPlanUsd = b.paystackPlanUsd.trim() || null;
    if (Array.isArray(b.features)) {
      data.features = b.features.filter((f: unknown): f is string => typeof f === 'string' && (ALL_FEATURES as readonly string[]).includes(f));
    }
    const updated = await prisma.plan.update({ where: { id: plan.id }, data });
    await logPlatformAudit(req, 'PLAN_UPDATED', 'plan', plan.id, { code: plan.code, fields: Object.keys(data) });
    ok(res, updated);
  })
);

// ---------------------------------------------------------------- billing & payments

router.get(
  '/billing/summary',
  unscoped(async (_req, res) => {
    const settings = await loadPlatformSettings();
    const [payments, subs, orgs] = await Promise.all([
      prisma.subscriptionPayment.findMany({ select: { amount: true, currency: true, status: true, paidAt: true, createdAt: true, provider: true } }),
      prisma.subscription.findMany({ orderBy: { createdAt: 'desc' } }),
      prisma.organisation.findMany({ where: { id: { not: PLATFORM_ORGANISATION_ID } }, select: { id: true, name: true, displayName: true, plan: true, status: true, trialEndsAt: true, billingEmail: true } }),
    ]);
    const latestSub = new Map<string, (typeof subs)[number]>();
    for (const s of subs) if (!latestSub.has(s.organisationId)) latestSub.set(s.organisationId, s);
    const now = new Date();
    const monthStart = startOfMonth(now);
    const inFourteen = new Date(now.getTime() + 14 * DAY);

    let collectedNgn = 0, collectedUsd = 0, thisMonthNgn = 0, thisMonthUsd = 0, failedCount = 0, pendingCount = 0;
    for (const p of payments) {
      if (p.status === 'FAILED') failedCount += 1;
      if (p.status === 'PENDING') pendingCount += 1;
      if (p.status !== 'SUCCESS') continue;
      const when = p.paidAt ?? p.createdAt;
      if (p.currency === 'USD') { collectedUsd += p.amount; if (when >= monthStart) thisMonthUsd += p.amount; }
      else { collectedNgn += p.amount; if (when >= monthStart) thisMonthNgn += p.amount; }
    }
    let mrrNgn = 0, mrrUsd = 0, activeCount = 0;
    const upcoming: { organisationId: string; name: string; planCode: string; cycle: BillingCycle; currency: string; amount: number; periodEnd: Date }[] = [];
    for (const sub of latestSub.values()) {
      if (sub.status === 'ACTIVE') {
        activeCount += 1;
        const m = monthlyEquivalent(sub.amount, sub.cycle);
        if (sub.currency === 'USD') mrrUsd += m; else mrrNgn += m;
        if (sub.periodEnd <= inFourteen && !sub.cancelAtPeriodEnd) {
          const org = orgs.find((o) => o.id === sub.organisationId);
          upcoming.push({ organisationId: sub.organisationId, name: org?.displayName || org?.name || 'Clinic', planCode: sub.planCode, cycle: sub.cycle, currency: sub.currency, amount: sub.amount, periodEnd: sub.periodEnd });
        }
      }
    }
    upcoming.sort((a, b) => a.periodEnd.getTime() - b.periodEnd.getTime());
    const mrrCombinedNgn = mrrNgn + mrrUsd * settings.usdRateNgn;
    ok(res, {
      usdRateNgn: settings.usdRateNgn,
      collected: { ngn: collectedNgn, usd: collectedUsd, thisMonthNgn, thisMonthUsd },
      mrr: { ngn: mrrNgn, usd: mrrUsd, combinedNgn: mrrCombinedNgn, arrCombinedNgn: mrrCombinedNgn * 12 },
      activeSubscriptions: activeCount,
      failedPayments: failedCount,
      pendingPayments: pendingCount,
      upcomingRenewals: upcoming.slice(0, 12),
    });
  })
);

router.get(
  '/subscriptions',
  unscoped(async (req, res) => {
    const { page, limit, skip } = paging(req);
    const status = String(req.query.status ?? '').trim().toUpperCase();
    // Only the latest subscription per clinic is a current billing relationship; older rows are history.
    const all = await prisma.subscription.findMany({
      orderBy: { createdAt: 'desc' },
      include: { organisation: { select: { id: true, name: true, displayName: true, status: true } } },
    });
    const seen = new Set<string>();
    const latest = all.filter((s) => (seen.has(s.organisationId) ? false : (seen.add(s.organisationId), true)));
    const filtered = status && status in SubscriptionStatus ? latest.filter((s) => s.status === status) : latest;
    ok(res, { rows: filtered.slice(skip, skip + limit), pagination: { page, limit, total: filtered.length, pages: Math.max(1, Math.ceil(filtered.length / limit)) } });
  })
);

router.get(
  '/payments',
  unscoped(async (req, res) => {
    const { page, limit, skip } = paging(req, 15);
    const status = String(req.query.status ?? '').trim().toUpperCase();
    const search = String(req.query.search ?? '').trim();
    const where: Prisma.SubscriptionPaymentWhereInput = {};
    if (status && ['PENDING', 'SUCCESS', 'FAILED'].includes(status)) where.status = status as any;
    if (search) {
      where.OR = [
        { reference: { contains: search, mode: 'insensitive' } },
        { receiptNumber: { contains: search, mode: 'insensitive' } },
        { organisation: { name: { contains: search, mode: 'insensitive' } } },
        { organisation: { displayName: { contains: search, mode: 'insensitive' } } },
      ];
    }
    const [total, rows] = await Promise.all([
      prisma.subscriptionPayment.count({ where }),
      prisma.subscriptionPayment.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take: limit, include: { organisation: { select: { id: true, name: true, displayName: true } }, subscription: { select: { planCode: true, cycle: true } } } }),
    ]);
    ok(res, { rows, pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) } });
  })
);

/** Record a bank-transfer / offline payment and activate the plan it pays for. */
router.post(
  '/payments/manual',
  ownerOnly,
  unscoped(async (req, res) => {
    const b = req.body ?? {};
    const org = await findClinic(String(b.organisationId ?? ''));
    const planCode = String(b.planCode ?? '').trim().toUpperCase();
    const cycle: BillingCycle = b.cycle === 'YEARLY' ? 'YEARLY' : 'MONTHLY';
    const currency = b.currency === 'USD' ? 'USD' : 'NGN';
    const plan = await prisma.plan.findUnique({ where: { code: planCode } });
    if (!plan) throw new ApiError(404, 'Plan not found.');
    const amount = Number(b.amount);
    if (!Number.isInteger(amount) || amount <= 0) throw new ApiError(400, 'Amount is required in minor units (kobo/cents).');
    const notes = sanitizeString(String(b.notes ?? '')).slice(0, 300);
    const reference = `manual-${org.id.slice(-8)}-${Date.now().toString(36)}-${Math.floor(Math.random() * 1296).toString(16).padStart(2, '0')}`;
    await prisma.subscriptionPayment.create({
      data: {
        organisationId: org.id,
        reference,
        amount,
        currency,
        status: 'PENDING',
        provider: 'MANUAL',
        notes: JSON.stringify({ planCode, cycle, currency }),
      },
    });
    const result = await applySubscriptionPayment(reference, { amount, currency, channel: 'manual' });
    const payment = await prisma.subscriptionPayment.findUnique({ where: { reference } });
    if (payment && notes) await prisma.subscriptionPayment.update({ where: { id: payment.id }, data: { notes: JSON.stringify({ planCode, cycle, currency, memo: notes }) } });
    await logPlatformAudit(req, 'MANUAL_PAYMENT_RECORDED', 'organisation', org.id, { reference, planCode, cycle, currency, amount, applied: result.applied });
    ok(res, await prisma.subscriptionPayment.findUnique({ where: { reference } }));
  })
);

router.get(
  '/webhooks',
  unscoped(async (req, res) => {
    const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit ?? '40'), 10) || 40));
    const rows = await prisma.platformWebhookEvent.findMany({ orderBy: { createdAt: 'desc' }, take: limit });
    ok(res, rows);
  })
);

// ---------------------------------------------------------------- platform staff

const PLATFORM_STAFF_ROLES: UserRole[] = [UserRole.PLATFORM_OWNER, UserRole.PLATFORM_SUPPORT];

router.get(
  '/staff',
  unscoped(async (_req, res) => {
    const rows = await prisma.user.findMany({
      where: { organisationId: PLATFORM_ORGANISATION_ID, role: { in: PLATFORM_STAFF_ROLES } },
      orderBy: { createdAt: 'asc' },
      select: { id: true, email: true, firstName: true, lastName: true, role: true, status: true, mfaEnabled: true, createdAt: true, updatedAt: true },
    });
    ok(res, rows);
  })
);

router.post(
  '/staff',
  ownerOnly,
  unscoped(async (req, res) => {
    const b = req.body ?? {};
    const emailCheck = validateEmail(b.email);
    if (!emailCheck.valid) throw new ApiError(400, emailCheck.message || 'Invalid email.');
    const fn = validateName(b.firstName, 'First name');
    if (!fn.valid) throw new ApiError(400, fn.message || 'Invalid first name.');
    const ln = validateName(b.lastName, 'Last name');
    if (!ln.valid) throw new ApiError(400, ln.message || 'Invalid last name.');
    const role = String(b.role ?? '').toUpperCase() as UserRole;
    if (!PLATFORM_STAFF_ROLES.includes(role)) throw new ApiError(400, 'Role must be PLATFORM_OWNER or PLATFORM_SUPPORT.');
    const pw = validatePassword(String(b.password ?? ''));
    if (!pw.valid) throw new ApiError(400, pw.errors.join('. '));
    const email = String(b.email).trim().toLowerCase();
    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) throw new ApiError(409, 'An account with this email address already exists.');
    const user = await prisma.user.create({
      data: {
        email,
        password: await bcrypt.hash(b.password, 12),
        firstName: sanitizeString(b.firstName),
        lastName: sanitizeString(b.lastName),
        role,
        organisationId: PLATFORM_ORGANISATION_ID,
        status: 'ACTIVE',
      },
      select: { id: true, email: true, firstName: true, lastName: true, role: true, status: true, mfaEnabled: true, createdAt: true },
    });
    await logPlatformAudit(req, 'PLATFORM_STAFF_CREATED', 'user', user.id, { email, role });
    res.status(201);
    ok(res, user);
  })
);

router.patch(
  '/staff/:id',
  ownerOnly,
  unscoped(async (req, res) => {
    const target = await prisma.user.findFirst({ where: { id: req.params.id, organisationId: PLATFORM_ORGANISATION_ID, role: { in: PLATFORM_STAFF_ROLES } } });
    if (!target) throw new ApiError(404, 'Platform staff member not found.');
    const b = req.body ?? {};
    const data: Prisma.UserUpdateInput = {};
    if (typeof b.firstName === 'string' && b.firstName.trim()) data.firstName = sanitizeString(b.firstName);
    if (typeof b.lastName === 'string' && b.lastName.trim()) data.lastName = sanitizeString(b.lastName);
    if (b.role !== undefined) {
      const role = String(b.role).toUpperCase() as UserRole;
      if (!PLATFORM_STAFF_ROLES.includes(role)) throw new ApiError(400, 'Role must be PLATFORM_OWNER or PLATFORM_SUPPORT.');
      if (target.id === req.user!.userId && role !== target.role) throw new ApiError(400, 'You cannot change your own platform role.');
      data.role = role;
    }
    if (b.status !== undefined) {
      if (!['ACTIVE', 'INACTIVE'].includes(b.status)) throw new ApiError(400, 'Status must be ACTIVE or INACTIVE.');
      if (target.id === req.user!.userId && b.status === 'INACTIVE') throw new ApiError(400, 'You cannot deactivate your own account.');
      data.status = b.status;
    }
    let revokeSessions = false;
    if (b.password !== undefined && b.password !== '') {
      const pw = validatePassword(String(b.password));
      if (!pw.valid) throw new ApiError(400, pw.errors.join('. '));
      data.password = await bcrypt.hash(b.password, 12);
      revokeSessions = true;
    }
    if (Object.keys(data).length === 0) throw new ApiError(400, 'Nothing to update.');
    const updated = await prisma.user.update({
      where: { id: target.id },
      data,
      select: { id: true, email: true, firstName: true, lastName: true, role: true, status: true, mfaEnabled: true, createdAt: true },
    });
    if (revokeSessions || b.status === 'INACTIVE') await prisma.session.deleteMany({ where: { userId: target.id } });
    await logPlatformAudit(req, 'PLATFORM_STAFF_UPDATED', 'user', target.id, { email: target.email, fields: Object.keys(data).map((k) => (k === 'password' ? 'passwordReset' : k)) });
    ok(res, updated);
  })
);

router.post(
  '/staff/:id/reset-mfa',
  ownerOnly,
  unscoped(async (req, res) => {
    const target = await prisma.user.findFirst({
      where: { id: req.params.id, organisationId: PLATFORM_ORGANISATION_ID, role: { in: PLATFORM_STAFF_ROLES } },
      select: { id: true, email: true, firstName: true, lastName: true, role: true, mfaEnabled: true },
    });
    if (!target) throw new ApiError(404, 'Platform staff member not found.');
    if (target.id === req.user!.userId) {
      throw new ApiError(400, 'You cannot reset your own two-factor authentication. Ask another platform owner, or use the break-glass procedure.');
    }
    if (!target.mfaEnabled) throw new ApiError(400, 'Two-factor authentication is not enabled for this account.');

    await prisma.$transaction([
      prisma.user.update({ where: { id: target.id }, data: { mfaEnabled: false, mfaSecret: null, mfaPendingSecret: null } }),
      prisma.mfaRecoveryCode.deleteMany({ where: { userId: target.id } }),
      prisma.session.deleteMany({ where: { userId: target.id } }),
    ]);
    await logPlatformAudit(req, 'PLATFORM_STAFF_MFA_RESET', 'user', target.id, { email: target.email, role: target.role });

    ok(res, {
      message: `Two-factor authentication was reset for ${target.firstName} ${target.lastName}. All their sessions were signed out, and they can set up a new authenticator after signing in.`,
    });
  })
);

// ---------------------------------------------------------------- observability / system health

router.get(
  '/observability',
  unscoped(async (req, res) => {
    ok(res, await collectObservability(req.query.range));
  })
);

router.post(
  '/observability/test-alert',
  ownerOnly,
  unscoped(async (req, res) => {
    const rawRecipient = req.body?.recipient;
    let recipient: string | null = null;
    if (rawRecipient !== undefined && rawRecipient !== null && String(rawRecipient).trim() !== '') {
      recipient = String(rawRecipient).trim().toLowerCase();
      if (!validateEmail(recipient)) throw new ApiError(400, 'Enter a valid email address for the test alert.');
    }
    const result = await sendTestNotification(recipient);
    await logPlatformAudit(req, 'PLATFORM_OBSERVABILITY_TEST_ALERT', 'platform_setting', null, {
      webhook: result.webhook,
      email: result.email,
      recipientProvided: Boolean(recipient),
    });
    ok(res, result);
  })
);

const BACKUP_COOLDOWN_MS = 10 * 60 * 1000;

const backupConfig = () => {
  const token = (process.env.GITHUB_BACKUP_TOKEN || '').trim();
  const repo = (process.env.GITHUB_BACKUP_REPO || 'laoluafolami/patient-emr').trim();
  const workflow = (process.env.GITHUB_BACKUP_WORKFLOW || 'database-backup.yml').trim();
  const ref = (process.env.GITHUB_BACKUP_REF || 'main').trim();
  return {
    token,
    repo,
    workflow,
    ref,
    valid: /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) && /^[A-Za-z0-9_.-]+$/.test(workflow) && /^[A-Za-z0-9_./-]+$/.test(ref),
  };
};

const shapeBackupRun = (run: {
  id: string; status: string; startedAt: Date; finishedAt: Date; fileName: string | null;
  sizeBytes: number | null; checksumSha256: string | null; storageUrl: string | null; errorMessage: string | null; createdAt: Date;
}) => ({
  id: run.id,
  status: run.status,
  startedAt: run.startedAt,
  finishedAt: run.finishedAt,
  durationSeconds: Math.max(0, Math.round((run.finishedAt.getTime() - run.startedAt.getTime()) / 1000)),
  fileName: run.fileName,
  sizeBytes: run.sizeBytes,
  checksumSha256: run.checksumSha256,
  storageUrl: run.storageUrl,
  errorMessage: run.errorMessage,
});

// ---------------------------------------------------------------- backups

router.get(
  '/backups',
  ownerOnly,
  unscoped(async (_req, res) => {
    const config = backupConfig();
    const now = Date.now();
    const [runs, lastDispatch] = await Promise.all([
      prisma.backupRun.findMany({ orderBy: [{ finishedAt: 'desc' }, { createdAt: 'desc' }], take: 25 }),
      prisma.platformAuditLog.findFirst({ where: { action: 'BACKUP_MANUAL_TRIGGERED' }, orderBy: { createdAt: 'desc' } }),
    ]);
    const nextAllowedAt = lastDispatch ? new Date(lastDispatch.createdAt.getTime() + BACKUP_COOLDOWN_MS) : null;
    ok(res, {
      configured: Boolean(config.token) && config.valid,
      missingSetting: !config.token ? 'GITHUB_BACKUP_TOKEN' : !config.valid ? 'GITHUB_BACKUP_* (invalid format)' : null,
      cooldownMinutes: BACKUP_COOLDOWN_MS / 60000,
      nextAllowedAt: nextAllowedAt && nextAllowedAt.getTime() > now ? nextAllowedAt.toISOString() : null,
      ref: config.ref,
      runs: runs.map(shapeBackupRun),
    });
  })
);

router.post(
  '/backups/run',
  ownerOnly,
  unscoped(async (req, res) => {
    const config = backupConfig();
    if (!config.token) {
      throw new ApiError(503, 'Manual backups are not configured yet. Add GITHUB_BACKUP_TOKEN to the API app settings.');
    }
    if (!config.valid) {
      throw new ApiError(503, 'Backup settings GITHUB_BACKUP_REPO, GITHUB_BACKUP_WORKFLOW or GITHUB_BACKUP_REF are invalid.');
    }
    const now = new Date();
    const recent = await prisma.platformAuditLog.findFirst({
      where: { action: 'BACKUP_MANUAL_TRIGGERED', createdAt: { gt: new Date(now.getTime() - BACKUP_COOLDOWN_MS) } },
      orderBy: { createdAt: 'desc' },
    });
    if (recent) {
      const nextAllowedAt = new Date(recent.createdAt.getTime() + BACKUP_COOLDOWN_MS);
      const waitMinutes = Math.max(1, Math.ceil((nextAllowedAt.getTime() - now.getTime()) / 60000));
      throw new ApiError(429, `A manual backup was started recently. Please wait ${waitMinutes} minute${waitMinutes === 1 ? '' : 's'} before starting another.`);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    let response: globalThis.Response;
    try {
      response = await fetch(
        `https://api.github.com/repos/${config.repo}/actions/workflows/${encodeURIComponent(config.workflow)}/dispatches`,
        {
          method: 'POST',
          signal: controller.signal,
          headers: {
            Authorization: `Bearer ${config.token}`,
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            'Content-Type': 'application/json',
            'User-Agent': 'medicore-emr-api',
          },
          body: JSON.stringify({ ref: config.ref }),
        }
      );
    } catch (error: any) {
      throw new ApiError(502, error?.name === 'AbortError' ? 'GitHub took too long to accept the backup request.' : 'Could not reach GitHub to start the backup workflow.');
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      const status = response.status;
      console.error(`Backup workflow dispatch failed: GitHub ${status}`);
      if (status === 401 || status === 403) throw new ApiError(502, 'GitHub refused the backup trigger. Check that GITHUB_BACKUP_TOKEN has Actions read/write permission on the repository.');
      if (status === 404) throw new ApiError(502, 'The backup workflow could not be found on GitHub. Check GITHUB_BACKUP_REPO, GITHUB_BACKUP_WORKFLOW and GITHUB_BACKUP_REF.');
      throw new ApiError(502, 'GitHub could not start the backup workflow. Please try again shortly.');
    }

    await logPlatformAudit(req, 'BACKUP_MANUAL_TRIGGERED', 'backup', null, {
      repo: config.repo,
      workflow: config.workflow,
      ref: config.ref,
    });
    ok(res, {
      dispatched: true,
      ref: config.ref,
      workflow: config.workflow,
      actionsUrl: `https://github.com/${config.repo}/actions/workflows/${encodeURIComponent(config.workflow)}`,
      nextAllowedAt: new Date(now.getTime() + BACKUP_COOLDOWN_MS).toISOString(),
    });
  })
);

// ---------------------------------------------------------------- platform settings & audit

router.get(
  '/settings',
  unscoped(async (_req, res) => {
    const settings = await loadPlatformSettings();
    ok(res, { settings, retentionOptions: parseRetentionOptions(settings) });
  })
);

router.put(
  '/settings',
  ownerOnly,
  unscoped(async (req, res) => {
    const b = req.body ?? {};
    const updates: Record<string, string> = {};
    for (const key of Object.keys(b)) {
      if (!(PLATFORM_SETTING_KEYS as readonly string[]).includes(key)) throw new ApiError(400, `Unknown setting: ${key}.`);
      updates[key] = validatePlatformSetting(key as keyof PlatformSettings, b[key]);
    }
    if (Object.keys(updates).length === 0) throw new ApiError(400, 'No settings provided.');
    await prisma.$transaction(
      Object.entries(updates).map(([key, value]) =>
        prisma.platformSetting.upsert({
          where: { key },
          update: { value, updatedBy: req.user!.email },
          create: { key, value, updatedBy: req.user!.email },
        })
      )
    );
    await logPlatformAudit(req, 'PLATFORM_SETTINGS_UPDATED', 'platform_setting', null, { keys: Object.keys(updates), values: updates });
    ok(res, { settings: await loadPlatformSettings() });
  })
);

router.get(
  '/audit',
  unscoped(async (req, res) => {
    const { page, limit, skip } = paging(req, 25);
    const action = String(req.query.action ?? '').trim();
    const targetType = String(req.query.targetType ?? '').trim();
    const search = String(req.query.search ?? '').trim();
    const where: Prisma.PlatformAuditLogWhereInput = {};
    if (action) where.action = action;
    if (targetType) where.targetType = targetType;
    if (search) {
      where.OR = [
        { actorEmail: { contains: search, mode: 'insensitive' } },
        { targetId: { contains: search, mode: 'insensitive' } },
        { action: { contains: search, mode: 'insensitive' } },
      ];
    }
    const [total, rows] = await Promise.all([
      prisma.platformAuditLog.count({ where }),
      prisma.platformAuditLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take: limit }),
    ]);
    ok(res, { rows, pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) } });
  })
);

export default router;
