import crypto from 'crypto';
import { BillingCycle, Plan } from '@prisma/client';
import { Request } from 'express';
import prisma from '../lib/prisma';

/** A subscription payment's intent (plan + cycle + currency chosen at checkout) is kept in notes. */
export interface CheckoutIntent {
  planCode: string;
  cycle: BillingCycle;
  currency: 'NGN' | 'USD';
  renewal?: boolean;
}

export const parseIntent = (notes: string | null): CheckoutIntent | null => {
  if (!notes) return null;
  try {
    const parsed = JSON.parse(notes);
    if (typeof parsed?.planCode === 'string' && (parsed.cycle === 'MONTHLY' || parsed.cycle === 'YEARLY') && (parsed.currency === 'NGN' || parsed.currency === 'USD')) {
      return { planCode: parsed.planCode, cycle: parsed.cycle, currency: parsed.currency, ...(parsed.renewal === true ? { renewal: true } : {}) };
    }
  } catch {
    // not a checkout intent
  }
  return null;
};

export const addCycle = (from: Date, cycle: BillingCycle): Date => {
  const d = new Date(from);
  if (cycle === 'YEARLY') d.setUTCFullYear(d.getUTCFullYear() + 1);
  else d.setUTCMonth(d.getUTCMonth() + 1);
  return d;
};

export const planPrice = (plan: Pick<Plan, 'monthlyPriceNgn' | 'yearlyPriceNgn' | 'monthlyPriceUsd' | 'yearlyPriceUsd'>, cycle: BillingCycle, currency: string): number => {
  if (currency === 'USD') return cycle === 'YEARLY' ? plan.yearlyPriceUsd : plan.monthlyPriceUsd;
  return cycle === 'YEARLY' ? plan.yearlyPriceNgn : plan.monthlyPriceNgn;
};

/** Monthly-equivalent value of a subscription in its own currency (minor units). */
export const monthlyEquivalent = (amount: number, cycle: BillingCycle): number =>
  cycle === 'YEARLY' ? Math.round(amount / 12) : amount;

export const newReceiptNumber = (): string =>
  `RCP-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

export const subscriptionReference = (organisationId: string): string =>
  `sub-${organisationId.slice(-8)}-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;

/** Best-effort platform audit trail; never fails the caller's request. */
export const logPlatformAudit = async (
  req: Request,
  action: string,
  targetType: string,
  targetId?: string | null,
  metadata?: Record<string, unknown>
): Promise<void> => {
  try {
    await prisma.platformAuditLog.create({
      data: {
        actorId: req.user!.userId,
        actorEmail: req.user!.email,
        actorRole: req.user!.role,
        action,
        targetType,
        targetId: targetId ?? null,
        metadata: (metadata ?? undefined) as any,
        ip: req.ip,
      },
    });
  } catch (error) {
    console.error('Platform audit log failed:', error);
  }
};

export interface ApplyResult {
  applied: boolean;
  reason?: string;
}

/**
 * Mark a checkout payment as SUCCESS and activate the plan it paid for. Idempotent: a
 * reference that is already SUCCESS is left untouched, so webhook retries and the browser's
 * verify call can race without double-extending a period.
 */
export const applySubscriptionPayment = async (
  reference: string,
  provider: { amount?: number; currency?: string; channel?: string; authorizationCode?: string | null; email?: string | null; extendFrom?: Date } = {}
): Promise<ApplyResult> => {
  const payment = await prisma.subscriptionPayment.findUnique({ where: { reference } });
  if (!payment) return { applied: false, reason: 'unknown reference' };
  if (payment.status === 'SUCCESS') return { applied: false, reason: 'already processed' };
  if (provider.amount !== undefined && provider.amount !== payment.amount) return { applied: false, reason: 'amount mismatch' };
  if (provider.currency && provider.currency !== payment.currency) return { applied: false, reason: 'currency mismatch' };

  const intent = parseIntent(payment.notes);
  const now = new Date();

  const result = await prisma.$transaction(async (tx) => {
    // Conditional flip makes the race safe even across processes.
    const flipped = await tx.subscriptionPayment.updateMany({
      where: { id: payment.id, status: { not: 'SUCCESS' } },
      data: {
        status: 'SUCCESS',
        paidAt: now,
        channel: provider.channel || payment.channel || 'card',
        receiptNumber: payment.receiptNumber ?? newReceiptNumber(),
        ...(provider.authorizationCode ? { authorizationCode: provider.authorizationCode } : {}),
        ...(provider.email ? { paidEmail: provider.email } : {}),
      },
    });
    if (flipped.count === 0) return { applied: false, reason: 'already processed' };

    if (intent) {
      const existing = await tx.subscription.findFirst({
        where: { organisationId: payment.organisationId },
        orderBy: { createdAt: 'desc' },
      });
      // A renewal continues from the paid period's end so early charges never lose days;
      // a fresh checkout starts today.
      const extendFrom = provider.extendFrom ?? (intent.renewal && existing ? existing.periodEnd : undefined);
      const periodStart = extendFrom && extendFrom.getTime() > now.getTime() ? extendFrom : now;
      const periodEnd = addCycle(periodStart, intent.cycle);
      const sub = existing
        ? await tx.subscription.update({
            where: { id: existing.id },
            data: {
              planCode: intent.planCode,
              cycle: intent.cycle,
              currency: intent.currency,
              amount: payment.amount,
              status: 'ACTIVE',
              periodStart,
              periodEnd,
              trialEndsAt: null,
              cancelAtPeriodEnd: false,
              cancelledAt: null,
              ...(provider.authorizationCode ? { paystackEmailToken: provider.authorizationCode } : {}),
            },
          })
        : await tx.subscription.create({
            data: {
              organisationId: payment.organisationId,
              planCode: intent.planCode,
              cycle: intent.cycle,
              currency: intent.currency,
              amount: payment.amount,
              status: 'ACTIVE',
              periodStart,
              periodEnd,
            },
          });
      await tx.subscriptionPayment.update({ where: { id: payment.id }, data: { subscriptionId: sub.id, periodStart, periodEnd } });
      await tx.organisation.update({
        where: { id: payment.organisationId },
        data: { plan: intent.planCode, status: 'ACTIVE', isActive: true, graceEndsAt: null },
      });
    } else {
      await tx.organisation.update({
        where: { id: payment.organisationId },
        data: { status: 'ACTIVE', isActive: true, graceEndsAt: null },
      });
    }
    return { applied: true };
  });

  return result;
};

/** A renewal failed: give the clinic `graceDays` of access, then the auth guard blocks it. */
export const markOrganisationPastDue = async (organisationId: string, graceDays: number): Promise<void> => {
  const graceEndsAt = new Date(Date.now() + graceDays * 24 * 60 * 60 * 1000);
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    const active = await tx.subscription.findFirst({
      where: { organisationId, status: { in: ['ACTIVE', 'PAST_DUE'] }, periodEnd: { lt: now } },
      orderBy: { createdAt: 'desc' },
    });
    if (!active) return;
    await tx.subscription.update({ where: { id: active.id }, data: { status: 'PAST_DUE' } });
    await tx.organisation.update({
      where: { id: organisationId },
      data: { status: 'PAST_DUE', graceEndsAt },
    });
  });
};
