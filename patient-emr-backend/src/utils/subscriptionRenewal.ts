import crypto from 'crypto';
import prisma from '../lib/prisma';
import { runUnscoped } from '../lib/tenant';
import { loadPlatformSettings } from './subscription';
import { applySubscriptionPayment, markOrganisationPastDue, newReceiptNumber } from './platformBilling';
import { sendEmail, escapeHtml } from './email';
import { recordBusinessEvent } from '../observability/store';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Returns the reminder stage for a trial ending within 7 days, or null when none is due. */
const trialReminderStage = (trialEndsAt: Date, now: Date): '7D' | '3D' | '1D' | 'EXPIRED' | null => {
  const msLeft = trialEndsAt.getTime() - now.getTime();
  // Only email about an expiry once, shortly after it happens; ancient lapsed trials stay silent.
  if (msLeft <= 0) return msLeft >= -14 * DAY_MS ? 'EXPIRED' : null;
  const daysLeft = Math.ceil(msLeft / DAY_MS);
  if (daysLeft <= 1) return '1D';
  if (daysLeft <= 3) return '3D';
  if (daysLeft <= 7) return '7D';
  return null;
};

const sendTrialReminder = async (org: {
  id: string; name: string; displayName: string | null; billingEmail: string | null; trialEndsAt: Date | null;
}, now: Date): Promise<boolean> => {
  if (!org.trialEndsAt) return false;
  const stage = trialReminderStage(org.trialEndsAt, now);
  if (!stage) return false;
  const action = `TRIAL_REMINDER_${stage}`;
  const alreadySent = await runUnscoped(() =>
    prisma.activityLog.findFirst({ where: { organisationId: org.id, action, resourceId: org.id }, select: { id: true } })
  );
  if (alreadySent) return false;

  let recipient = org.billingEmail;
  if (!recipient) {
    const admin = await runUnscoped(() =>
      prisma.user.findFirst({ where: { organisationId: org.id, role: 'ADMIN', status: 'ACTIVE' }, select: { email: true }, orderBy: { createdAt: 'asc' } })
    );
    recipient = admin?.email ?? null;
  }
  if (!recipient) return false;

  const clinicName = org.displayName || org.name;
  const dateText = org.trialEndsAt.toUTCString().slice(0, 16);
  const subject = stage === 'EXPIRED'
    ? `Your ${clinicName} free trial has ended`
    : `Your ${clinicName} free trial ends in ${stage.replace('D', stage === '1D' ? ' day' : ' days')}`;
  const body = stage === 'EXPIRED'
    ? `<p>Hi,</p><p>The free trial for <strong>${escapeHtml(clinicName)}</strong> ended on ${escapeHtml(dateText)}. Choose a plan to restore access for your team and patients.</p>`
    : `<p>Hi,</p><p>The free trial for <strong>${escapeHtml(clinicName)}</strong> ends on <strong>${escapeHtml(dateText)}</strong>. Choose a plan before then to keep your clinic running without interruption.</p>`;

  await sendEmail({
    to: recipient,
    subject,
    html: `<div style="font-family:Segoe UI,Arial,sans-serif;color:#0f172a;line-height:1.6"><h2 style="margin:0 0 12px">MediCore EMR</h2>${body}<p>Sign in and open <strong>Subscription</strong> to pick a plan.</p><p style="color:#64748b;font-size:12px">You are receiving this service email because you are the billing contact for this clinic.</p></div>`,
    text: stage === 'EXPIRED'
      ? `The free trial for ${clinicName} ended on ${dateText}. Sign in and open Subscription to choose a plan.`
      : `The free trial for ${clinicName} ends on ${dateText}. Sign in and open Subscription to choose a plan before then.`,
  });

  await runUnscoped(() =>
    prisma.activityLog.create({
      data: {
        organisationId: org.id,
        action,
        resource: 'organisation',
        resourceId: org.id,
        details: JSON.stringify({ stage, trialEndsAt: org.trialEndsAt, recipient }),
      },
    })
  );
  return true;
};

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

export const runSubscriptionRenewals = async (now: Date = new Date()): Promise<{ renewed: number; pastDue: number; cancelled: number; suspended: number; reminders: number }> => {
  const summary = { renewed: 0, pastDue: 0, cancelled: 0, suspended: 0, reminders: 0 };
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

    if (sub.status === 'TRIALING') {
      try {
        if (await sendTrialReminder(org, now)) summary.reminders += 1;
      } catch (error) {
        console.error(`Trial reminder failed for organisation ${org.id}:`, error);
      }
      continue;
    }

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
