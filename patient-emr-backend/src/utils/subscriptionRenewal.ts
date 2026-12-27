import crypto from 'crypto';
import prisma from '../lib/prisma';
import { runUnscoped } from '../lib/tenant';
import { loadPlatformSettings } from './subscription';
import { applySubscriptionPayment, markOrganisationPastDue, newReceiptNumber } from './platformBilling';
import { sendEmail } from './email';
import { recordBusinessEvent } from '../observability/store';

/**
 * Periodic billing housekeeping for platform subscriptions, run inside the API process:
 *  - cancels subscriptions whose paid period has ended with cancelAtPeriodEnd set;
 *  - charges the card on file (Paystack authorization token) to renew lapsed subscriptions;
 *  - slides a clinic into PAST_DUE with a grace window when a renewal fails, and suspends it
 *    when the grace window runs out.
 * Safe to run repeatedly: every charge has its own reference and activation is idempotent.
 */
const RENEWAL_ATTEMPT_COOLDOWN_MS = 6 * 60 * 60 * 1000;

const paystack = async (path: string, body?: unknown): Promise<any> => {
  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret) throw new Error('Paystack is not configured');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(`https://api.paystack.co${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const json: any = await response.json().catch(() => ({}));
    return { ok: response.ok && json?.status !== false, data: json?.data, message: json?.message };
  } finally {
    clearTimeout(timer);
  }
};

export const runSubscriptionRenewals = async (now: Date = new Date()): Promise<{ renewed: number; pastDue: number; cancelled: number; suspended: number }> => {
  const summary = { renewed: 0, pastDue: 0, cancelled: 0, suspended: 0 };
  const settings = await loadPlatformSettings();

  // 1. Suspended once the grace period after a failed renewal has passed.
  const graceExpired = await prisma.organisation.updateMany({
    where: { status: 'PAST_DUE', graceEndsAt: { lt: now } },
    data: { status: 'SUSPENDED' },
  });
  summary.suspended += graceExpired.count;

  // 2. Latest subscription of every clinic that is live or in grace.
  const subscriptions = await runUnscoped(() =>
    prisma.subscription.findMany({
      where: { status: { in: ['TRIALING', 'ACTIVE', 'PAST_DUE'] } },
      orderBy: { createdAt: 'desc' },
      include: { organisation: true },
    })
  );
  const seen = new Set<string>();
  for (const sub of subscriptions) {
    if (seen.has(sub.organisationId)) continue;
    seen.add(sub.organisationId);
    const org = sub.organisation;
    if (org.id === 'org_platform' || org.id === 'org_default') continue;

    if (sub.status === 'TRIALING') continue; // the trial gate in the auth guard handles expiry

    if (sub.periodEnd.getTime() > now.getTime()) continue;

    if (sub.cancelAtPeriodEnd) {
      await runUnscoped(() =>
        prisma.$transaction([
          prisma.subscription.update({ where: { id: sub.id }, data: { status: 'CANCELLED', cancelledAt: sub.cancelledAt ?? now } }),
          prisma.organisation.update({ where: { id: org.id }, data: { status: 'CANCELLED', isActive: false } }),
        ])
      );
      summary.cancelled += 1;
      continue;
    }

    const lastPayment = await runUnscoped(() =>
      prisma.subscriptionPayment.findFirst({
        where: { organisationId: org.id, status: 'SUCCESS', authorizationCode: { not: null } },
        orderBy: { paidAt: 'desc' },
      })
    );
    // Don't hammer a failing card: one renewal attempt per cooldown window.
    const recentAttempt = await runUnscoped(() =>
      prisma.subscriptionPayment.findFirst({
        where: { organisationId: org.id, reference: { startsWith: 'ren-' }, createdAt: { gt: new Date(now.getTime() - RENEWAL_ATTEMPT_COOLDOWN_MS) } },
        select: { id: true },
      })
    );
    if (recentAttempt) continue;

    if (!lastPayment?.authorizationCode || !lastPayment.paidEmail) {
      await runUnscoped(() => markOrganisationPastDue(org.id, settings.graceDays));
      summary.pastDue += 1;
      continue;
    }

    const reference = `ren-${org.id.slice(-8)}-${now.getTime().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
    const payment = await runUnscoped(() =>
      prisma.subscriptionPayment.create({
        data: {
          organisationId: org.id,
          subscriptionId: sub.id,
          reference,
          amount: sub.amount,
          currency: sub.currency,
          provider: 'PAYSTACK',
          status: 'PENDING',
          receiptNumber: newReceiptNumber(),
          authorizationCode: lastPayment.authorizationCode,
          paidEmail: lastPayment.paidEmail,
          notes: JSON.stringify({ planCode: sub.planCode, cycle: sub.cycle, currency: sub.currency, renewal: true }),
        },
      })
    );

    let charged = false;
    try {
      const result = await paystack('/transaction/charge_authorization', {
        authorization_code: lastPayment.authorizationCode,
        email: lastPayment.paidEmail,
        amount: sub.amount,
        currency: sub.currency,
        reference,
        metadata: { kind: 'platform_renewal', organisationId: org.id, planCode: sub.planCode, cycle: sub.cycle, currency: sub.currency, paymentId: payment.id },
      });
      charged = result.ok && result.data?.status === 'success';
    } catch (error: any) {
      console.error(`Renewal charge for ${org.id} failed:`, error?.message);
    }

    if (charged) {
      // The webhook may already have activated this reference; applySubscriptionPayment is idempotent.
      await runUnscoped(() =>
        applySubscriptionPayment(reference, {
          amount: sub.amount,
          currency: sub.currency,
          channel: 'card',
          authorizationCode: lastPayment.authorizationCode,
          email: lastPayment.paidEmail,
          extendFrom: sub.periodEnd,
        })
      );
      summary.renewed += 1;
    } else {
      await runUnscoped(() =>
        prisma.subscriptionPayment.update({ where: { id: payment.id }, data: { status: 'FAILED' } }).catch(() => undefined)
      );
      await runUnscoped(() => markOrganisationPastDue(org.id, settings.graceDays));
      const billingEmail = org.billingEmail || lastPayment.paidEmail;
      if (billingEmail) {
        sendEmail({
          to: billingEmail,
          subject: `Action needed: payment for ${org.name} failed`,
          html: `<p>We could not renew the subscription for <strong>${org.name}</strong> using the card on file. Your clinic stays available for ${settings.graceDays} more days — pay or update your card in Billing before then to avoid interruption.</p>`,
        }).catch(() => undefined);
      }
      summary.pastDue += 1;
    }
  }
  return summary;
};

/** Start the in-process renewal sweep. Returns a stop function. */
export const startSubscriptionRenewals = (intervalMs = 10 * 60 * 1000): (() => void) => {
  const tick = () => {
    const started = process.hrtime.bigint();
    runSubscriptionRenewals()
      .then((summary) => {
        recordBusinessEvent('background_job', true, { durationMs: Number(process.hrtime.bigint() - started) / 1_000_000 });
        if (summary.renewed || summary.pastDue || summary.cancelled || summary.suspended) console.log('Subscription renewals:', summary);
      })
      .catch((error) => {
        const code = String(error?.code || 'renewal_failed').replace(/[^A-Za-z0-9_]/g, '').slice(0, 32);
        recordBusinessEvent('background_job', false, { durationMs: Number(process.hrtime.bigint() - started) / 1_000_000, code: `renewal_${code}` });
        console.error('Subscription renewal sweep failed:', error?.message);
      });
  };
  const first = setTimeout(tick, 20_000);
  const timer = setInterval(tick, intervalMs);
  first.unref?.();
  timer.unref?.();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
};
