import { Router, Request, Response, NextFunction } from 'express';
import { BillingCycle, UserRole } from '@prisma/client';
import prisma from '../lib/prisma';
import { authenticate, authorize } from '../middleware/auth';
import { ApiError } from '../middleware/errorHandler';
import { logActivity } from '../middleware/activityLogger';
import {
  featuresForOrganisation,
  loadPlatformSettings,
  organisationAccessError,
  parseRetentionOptions,
} from '../utils/subscription';
import {
  applySubscriptionPayment,
  newReceiptNumber,
  planPrice,
  subscriptionReference,
} from '../utils/platformBilling';
import { publicPlanShape } from './public';

/**
 * Clinic-facing billing & subscription: what plan am I on, usage against limits, upgrade /
 * renew by card through Paystack, cancel, and data-retention choice. Admin only.
 */
const router = Router();
router.use(authenticate);
router.use(authorize(UserRole.ADMIN));

const naira = (minor: number) => `₦${(minor / 100).toLocaleString('en-NG', { minimumFractionDigits: 0 })}`;
const usd = (minor: number) => `$${(minor / 100).toLocaleString('en-US', { minimumFractionDigits: 0 })}`;

/** Admin must belong to a real clinic (platform staff have no subscription of their own). */
const clinicId = (req: Request): string => {
  const id = req.user!.organisationId;
  if (!id || id === 'org_platform') throw new ApiError(403, 'Platform staff do not have a clinic subscription.');
  return id;
};

const paystackFetch = async (path: string, init: RequestInit = {}): Promise<any> => {
  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret) throw new ApiError(503, 'Card payments are not configured yet. Please contact support.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(`https://api.paystack.co${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${secret}`,
        'Content-Type': 'application/json',
        ...(init.headers ?? {}),
      },
    });
    const body: any = await response.json().catch(() => ({}));
    if (!response.ok || body?.status === false) {
      throw new ApiError(502, body?.message || 'The payment provider did not accept the request. Please try again.');
    }
    return body;
  } catch (error: any) {
    if (error instanceof ApiError) throw error;
    if (error?.name === 'AbortError') throw new ApiError(504, 'The payment provider took too long to respond. Please try again.');
    throw new ApiError(502, 'Could not reach the payment provider. Please try again.');
  } finally {
    clearTimeout(timer);
  }
};

const latestSubscription = (organisationId: string) =>
  prisma.subscription.findFirst({ where: { organisationId }, orderBy: { createdAt: 'desc' } });

const buildOverview = async (organisationId: string) => {
  const [org, subscription, plans, payments, settings, doctorCount, staffCount, patientCount] = await Promise.all([
    prisma.organisation.findUnique({ where: { id: organisationId } }),
    latestSubscription(organisationId),
    prisma.plan.findMany({ where: { isActive: true }, orderBy: { sortOrder: 'asc' } }),
    prisma.subscriptionPayment.findMany({ where: { organisationId }, orderBy: { createdAt: 'desc' }, take: 24 }),
    loadPlatformSettings(),
    prisma.user.count({ where: { organisationId, role: 'DOCTOR', status: 'ACTIVE' } }),
    prisma.user.count({ where: { organisationId, role: { not: 'PATIENT' }, status: 'ACTIVE' } }),
    prisma.patientProfile.count({ where: { organisationId } }),
  ]);
  if (!org) throw new ApiError(404, 'Clinic account not found.');
  const plan = plans.find((p) => p.code === org.plan) ?? (await prisma.plan.findUnique({ where: { code: org.plan } }));
  const features = [...(await featuresForOrganisation(org))];
  const publicPlans = plans.filter((p) => p.isPublic);
  const retentionOptions = parseRetentionOptions(settings);
  return {
    organisation: {
      id: org.id, name: org.name, displayName: org.displayName || org.name, slug: org.slug,
      plan: org.plan, status: org.status, isActive: org.isActive, currency: org.currency,
      trialEndsAt: org.trialEndsAt, graceEndsAt: org.graceEndsAt, dataRetentionDays: org.dataRetentionDays,
      billingEmail: org.billingEmail,
    },
    accessError: organisationAccessError({ ...org, subscriptionEndsAt: subscription?.periodEnd ?? null }),
    subscription: subscription
      ? {
          id: subscription.id, planCode: subscription.planCode, cycle: subscription.cycle, currency: subscription.currency,
          amount: subscription.amount, status: subscription.status, periodStart: subscription.periodStart, periodEnd: subscription.periodEnd,
          trialEndsAt: subscription.trialEndsAt, cancelAtPeriodEnd: subscription.cancelAtPeriodEnd, cancelledAt: subscription.cancelledAt,
        }
      : null,
    currentPlan: plan ? publicPlanShape(plan) : null,
    plans: publicPlans.map(publicPlanShape),
    usage: {
      doctors: { used: doctorCount, limit: plan?.maxDoctors ?? null },
      staff: { used: staffCount, limit: plan?.maxStaff ?? null },
      patients: { used: patientCount, limit: plan?.maxPatients ?? null },
    },
    features,
    payments: payments.map((p) => ({
      id: p.id, reference: p.reference, amount: p.amount, currency: p.currency, status: p.status,
      channel: p.channel, paidAt: p.paidAt, createdAt: p.createdAt, receiptNumber: p.receiptNumber, notes: p.notes,
    })),
    trialDays: settings.trialDays,
    graceDays: settings.graceDays,
    retentionOptions,
    checkoutEnabled: Boolean(process.env.PAYSTACK_SECRET_KEY),
    supportEmail: settings.supportEmail,
    platformName: settings.platformName,
  };
};

router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    res.json({ success: true, data: await buildOverview(clinicId(req)) });
  } catch (error) {
    next(error);
  }
});

/** Start a card checkout for a plan (new subscription, upgrade or renewal). */
router.post('/checkout', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const organisationId = clinicId(req);
    const planCode = String(req.body?.planCode ?? '').trim().toUpperCase();
    const cycle: BillingCycle = req.body?.cycle === 'YEARLY' ? 'YEARLY' : 'MONTHLY';
    const currency = req.body?.currency === 'USD' ? 'USD' : 'NGN';

    const org = await prisma.organisation.findUnique({ where: { id: organisationId } });
    if (!org) throw new ApiError(404, 'Clinic account not found.');
    if (org.status === 'SUSPENDED' || !org.isActive) throw new ApiError(403, 'This clinic account is suspended. Please contact support to reactivate it.');

    const plan = await prisma.plan.findUnique({ where: { code: planCode } });
    if (!plan || !plan.isActive) throw new ApiError(400, 'Please choose a valid plan.');
    const amount = planPrice(plan, cycle, currency);
    if (amount <= 0) throw new ApiError(400, 'This plan is arranged directly with our team. Please contact support.');
    if (currency === 'USD' && amount < 100) throw new ApiError(400, 'This plan is not available in US dollars yet.');

    const reference = subscriptionReference(organisationId);
    // Paystack plan codes are optional (monthly only); without one the card is charged once and
    // renewed by the renewal worker using the stored card token.
    const paystackPlan = cycle === 'MONTHLY' ? (currency === 'USD' ? plan.paystackPlanUsd : plan.paystackPlanNgn) : null;

    const existingSub = await latestSubscription(organisationId);
    const payment = await prisma.subscriptionPayment.create({
      data: {
        organisationId,
        subscriptionId: existingSub?.id ?? null,
        reference,
        amount,
        currency,
        provider: 'PAYSTACK',
        status: 'PENDING',
        receiptNumber: newReceiptNumber(),
        notes: JSON.stringify({ planCode: plan.code, cycle, currency }),
      },
    });

    const origin = (process.env.FRONTEND_URL || process.env.APP_URL || `${req.protocol}://${req.get('host') || 'localhost:3000'}`).replace(/\/$/, '');
    let initialized: any;
    try {
      initialized = await paystackFetch('/transaction/initialize', {
        method: 'POST',
        body: JSON.stringify({
          email: req.user!.email,
          amount,
          currency,
          reference,
          channels: ['card'],
          callback_url: `${origin}/admin/settings?tab=billing&reference=${encodeURIComponent(reference)}`,
          metadata: {
            kind: 'platform_subscription',
            organisationId,
            clinicName: org.name,
            planCode: plan.code,
            cycle,
            currency,
            paymentId: payment.id,
          },
          ...(paystackPlan ? { plan: paystackPlan } : {}),
        }),
      });
    } catch (error) {
      await prisma.subscriptionPayment.update({ where: { id: payment.id }, data: { status: 'FAILED', notes: null } }).catch(() => undefined);
      throw error;
    }

    const authorizationUrl = initialized?.data?.authorization_url;
    if (!authorizationUrl) {
      await prisma.subscriptionPayment.update({ where: { id: payment.id }, data: { status: 'FAILED' } }).catch(() => undefined);
      throw new ApiError(502, 'The payment provider did not return a checkout link.');
    }

    await logActivity(req.user!.userId, 'SUBSCRIPTION_CHECKOUT_STARTED', 'subscription', organisationId, { message: `Started checkout for ${plan.name} (${cycle}): ${currency === 'NGN' ? naira(amount) : usd(amount)}` }, req);
    res.json({ success: true, data: { authorizationUrl, reference, accessCode: initialized?.data?.access_code ?? null, amount, currency } });
  } catch (error) {
    next(error);
  }
});

/** Called by the browser when Paystack redirects back. Confirms with Paystack, then activates. */
router.post('/verify', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const organisationId = clinicId(req);
    const reference = String(req.body?.reference ?? '').trim();
    if (!reference) throw new ApiError(400, 'Reference is required.');
    const payment = await prisma.subscriptionPayment.findFirst({ where: { reference, organisationId } });
    if (!payment) throw new ApiError(404, 'Payment not found.');
    if (payment.status === 'SUCCESS') {
      res.json({ success: true, data: { status: 'SUCCESS', overview: await buildOverview(organisationId) } });
      return;
    }
    if (payment.status === 'FAILED') {
      res.json({ success: true, data: { status: 'FAILED', overview: await buildOverview(organisationId) } });
      return;
    }
    const verified = await paystackFetch(`/transaction/verify/${encodeURIComponent(reference)}`);
    const d = verified?.data ?? {};
    if (d.status === 'success') {
      if (d.amount !== payment.amount || (d.currency && d.currency !== payment.currency)) {
        throw new ApiError(409, 'The payment amount does not match this checkout. Please contact support.');
      }
      const result = await applySubscriptionPayment(reference, {
        amount: d.amount,
        currency: d.currency,
        channel: d.channel,
        authorizationCode: d.authorization?.authorization_code ?? null,
        email: d.customer?.email ?? req.user!.email,
      });
      await logActivity(req.user!.userId, 'SUBSCRIPTION_ACTIVATED', 'subscription', organisationId, { message: `Card payment ${reference} confirmed (${result.applied ? 'activated' : result.reason})` }, req);
      res.json({ success: true, data: { status: 'SUCCESS', overview: await buildOverview(organisationId) } });
      return;
    }
    if (d.status === 'failed' || d.status === 'abandoned' || d.status === 'reversed') {
      await prisma.subscriptionPayment.update({ where: { id: payment.id }, data: { status: 'FAILED', notes: payment.notes } });
      res.json({ success: true, data: { status: 'FAILED', overview: await buildOverview(organisationId) } });
      return;
    }
    res.json({ success: true, data: { status: 'PENDING', overview: await buildOverview(organisationId) } });
  } catch (error) {
    next(error);
  }
});

/** Cancel renewal. During a trial this ends the trial; on a paid plan access runs to periodEnd. */
router.post('/cancel', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const organisationId = clinicId(req);
    const [org, subscription] = await Promise.all([
      prisma.organisation.findUnique({ where: { id: organisationId } }),
      latestSubscription(organisationId),
    ]);
    if (!org) throw new ApiError(404, 'Clinic account not found.');
    if (!subscription || ['CANCELLED', 'SUSPENDED'].includes(subscription.status)) {
      throw new ApiError(409, 'There is no active subscription to cancel.');
    }
    const now = new Date();
    if (org.status === 'TRIALING' || subscription.status === 'TRIALING') {
      await prisma.subscription.update({ where: { id: subscription.id }, data: { status: 'CANCELLED', cancelledAt: now, cancelAtPeriodEnd: false } });
      await prisma.organisation.update({ where: { id: organisationId }, data: { status: 'CANCELLED', isActive: false } });
      await logActivity(req.user!.userId, 'SUBSCRIPTION_CANCELLED', 'subscription', organisationId, { message: 'Free trial cancelled during trial' }, req);
    } else {
      await prisma.subscription.update({ where: { id: subscription.id }, data: { cancelAtPeriodEnd: true, cancelledAt: now } });
      await logActivity(req.user!.userId, 'SUBSCRIPTION_CANCELLED', 'subscription', organisationId, { message: `Renewal cancelled; access continues until ${subscription.periodEnd.toDateString()}` }, req);
    }
    res.json({ success: true, message: 'Subscription updated.', data: await buildOverview(organisationId) });
  } catch (error) {
    next(error);
  }
});

/** Choose how long clinic data is kept after cancellation (platform allows 30–90 days). */
router.patch('/retention', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const organisationId = clinicId(req);
    const days = Number(req.body?.dataRetentionDays);
    const settings = await loadPlatformSettings();
    const allowed = parseRetentionOptions(settings);
    if (!allowed.includes(days)) throw new ApiError(400, `Data retention must be one of: ${allowed.join(', ')} days.`);
    await prisma.organisation.update({ where: { id: organisationId }, data: { dataRetentionDays: days } });
    await logActivity(req.user!.userId, 'RETENTION_UPDATED', 'organisation', organisationId, { message: `Data retention set to ${days} days` }, req);
    res.json({ success: true, message: 'Data retention updated.', data: await buildOverview(organisationId) });
  } catch (error) {
    next(error);
  }
});

export default router;
