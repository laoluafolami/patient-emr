import crypto from 'crypto';
import prisma from '../lib/prisma';
import { runUnscoped } from '../lib/tenant';
import { applySubscriptionPayment, markOrganisationPastDue } from './platformBilling';
import { loadPlatformSettings } from './subscription';
import { sendEmail } from './email';

/**
 * Platform-level Paystack events (subscription charges, failed renewals). Called from the single
 * Paystack webhook endpoint after the signature has already been verified. Every event is
 * recorded in PlatformWebhookEvent first so Paystack retries are no-ops.
 */
const eventKey = (event: any): string => {
  const d = event?.data ?? {};
  const base = event?.event ?? 'unknown';
  if (d.id !== undefined) return `${base}:${d.id}`;
  if (d.reference) return `${base}:${d.reference}`;
  if (d.subscription_code) return `${base}:${d.subscription_code}:${d.invoice_code ?? ''}`;
  return `${base}:${crypto.createHash('sha256').update(JSON.stringify(event ?? {})).digest('hex').slice(0, 24)}`;
};

export const handlePlatformWebhook = async (event: any): Promise<{ handled: boolean; reason?: string }> => {
  const eventType = String(event?.event ?? '');
  const data = event?.data ?? {};
  const kind = data?.metadata?.kind;
  const reference = typeof data?.reference === 'string' ? data.reference : '';

  const platformEvent = Boolean(kind === 'platform_subscription' || kind === 'platform_renewal' || reference.startsWith('sub-') || reference.startsWith('ren-') || eventType.startsWith('subscription.') || eventType === 'invoice.payment_failed');
  if (!platformEvent) return { handled: false, reason: 'not a platform event' };

  const id = eventKey(event);
  try {
    await prisma.platformWebhookEvent.create({ data: { eventId: id, eventType, status: 'RECEIVED' } });
  } catch (error: any) {
    if (error?.code === 'P2002') return { handled: true, reason: 'duplicate' };
    throw error;
  }

  try {
    if (eventType === 'charge.success') {
      if (reference.startsWith('sub-') || reference.startsWith('ren-') || kind === 'platform_subscription' || kind === 'platform_renewal') {
        const result = await runUnscoped(() =>
          applySubscriptionPayment(reference, {
            amount: typeof data.amount === 'number' ? data.amount : undefined,
            currency: typeof data.currency === 'string' ? data.currency : undefined,
            channel: typeof data.channel === 'string' ? data.channel : undefined,
            authorizationCode: data.authorization?.authorization_code ?? null,
            email: data.customer?.email ?? null,
          })
        );
        await prisma.platformWebhookEvent.update({ where: { eventId: id }, data: { status: 'PROCESSED', processedAt: new Date() } });
        return { handled: true, reason: result.applied ? 'activated' : result.reason };
      }
    }

    if (eventType === 'invoice.payment_failed') {
      const settings = await loadPlatformSettings();
      const orgId = typeof data?.metadata?.organisationId === 'string' ? data.metadata.organisationId : '';
      const org = orgId
        ? await prisma.organisation.findUnique({ where: { id: orgId }, select: { id: true, name: true, billingEmail: true } })
        : data?.subscription?.subscription_code
          ? await runUnscoped(() => prisma.subscription.findFirst({ where: { paystackSubscriptionCode: data.subscription.subscription_code }, include: { organisation: true } })).then((s) => s?.organisation ?? null)
          : null;
      if (org) {
        await runUnscoped(() => markOrganisationPastDue(org.id, settings.graceDays));
        if (org.billingEmail) {
          sendEmail({
            to: org.billingEmail,
            subject: `Action needed: payment for ${org.name} failed`,
            html: `<p>We could not charge the card on file for <strong>${org.name}</strong>. Your clinic keeps working for ${settings.graceDays} more days — update your card in Billing before then to avoid interruption.</p>`,
          }).catch(() => undefined);
        }
      }
      await prisma.platformWebhookEvent.update({ where: { eventId: id }, data: { status: 'PROCESSED', processedAt: new Date() } });
      return { handled: true, reason: 'past due' };
    }

    if (eventType === 'subscription.not_renew' || eventType === 'subscription.disable') {
      const code = data?.subscription_code;
      if (code) {
        await runUnscoped(() => prisma.subscription.updateMany({ where: { paystackSubscriptionCode: code }, data: { cancelAtPeriodEnd: true, cancelledAt: new Date() } }));
      }
      await prisma.platformWebhookEvent.update({ where: { eventId: id }, data: { status: 'PROCESSED', processedAt: new Date() } });
      return { handled: true };
    }

    await prisma.platformWebhookEvent.update({ where: { eventId: id }, data: { status: 'IGNORED', processedAt: new Date() } });
    return { handled: true, reason: 'ignored event type' };
  } catch (error: any) {
    // Drop the receipt so Paystack's retry is processed again instead of being treated as a duplicate.
    await prisma.platformWebhookEvent.deleteMany({ where: { eventId: id, status: { not: 'PROCESSED' } } }).catch(() => undefined);
    throw error;
  }
};
