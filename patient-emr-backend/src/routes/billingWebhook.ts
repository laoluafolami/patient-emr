import { Router, Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { runWithTenant } from '../lib/tenant';
import { ApiError } from '../middleware/errorHandler';
import { logActivity } from '../middleware/activityLogger';
import { recordPayment } from './billing';
import { handlePlatformWebhook } from '../utils/platformWebhook';
import { businessOutcome } from '../observability/middleware';

/**
 * Paystack webhook. Mounted before the authenticated billing router.
 * Signature: x-paystack-signature = HMAC-SHA512(raw request body, PAYSTACK_SECRET_KEY).
 * Recording goes through the same locked, idempotent payment path as the front desk,
 * and Paystack's transaction reference is the idempotency key, so redelivered
 * events never double-credit an invoice.
 */
const router = Router();

router.post('/webhook', businessOutcome('paystack_webhook', { onlyServerErrors: true }), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const secret = process.env.PAYSTACK_SECRET_KEY;
    if (!secret) throw new ApiError(503, 'Paystack is not configured on this server.');

    const signature = req.header('x-paystack-signature') || '';
    const rawBody: Buffer | undefined = (req as any).rawBody;
    if (!rawBody) throw new ApiError(400, 'Missing raw request body.');
    const expected = crypto.createHmac('sha512', secret).update(rawBody).digest('hex');
    const valid =
      signature.length === expected.length &&
      crypto.timingSafeEqual(Buffer.from(signature, 'utf8'), Buffer.from(expected, 'utf8'));
    if (!valid) throw new ApiError(401, 'Invalid webhook signature.');

    const event = req.body ?? {};
    // One Paystack account carries every event, so platform subscription charges are routed
    // here first and acknowledged the same way.
    const platform = await handlePlatformWebhook(event);
    if (platform.handled) {
      res.json({ success: true, platform });
      return;
    }
    // Always acknowledge valid events we do not act on, so Paystack stops retrying.
    if (event.event !== 'charge.success') {
      res.json({ success: true, ignored: true });
      return;
    }

    const data = event.data ?? {};
    const reference = typeof data.reference === 'string' ? data.reference.trim() : '';
    const organisationId = typeof data.metadata?.organisationId === 'string' ? data.metadata.organisationId : '';
    const invoiceId = typeof data.metadata?.invoiceId === 'string' ? data.metadata.invoiceId : '';
    const amountKobo = data.amount;
    if (!reference || !organisationId || !invoiceId || !Number.isInteger(amountKobo) || amountKobo <= 0) {
      res.json({ success: true, ignored: true, reason: 'missing metadata' });
      return;
    }
    if (data.status !== 'success' || data.currency !== 'NGN') {
      res.json({ success: true, ignored: true, reason: 'not a successful NGN charge' });
      return;
    }

    await runWithTenant(organisationId, async () => {
      try {
        const result = await recordPayment(invoiceId, {
          amountKobo,
          method: 'PAYSTACK',
          reference,
          notes: 'Paystack card/bank payment',
          idempotencyKey: reference,
          receivedById: null,
        }, { organisationId, receivedById: null });
        if (!result.duplicate) {
          await logActivity(undefined, 'PAYMENT_RECORDED', 'invoices', invoiceId, {
            invoiceNumber: result.invoice.invoiceNumber,
            amountKobo,
            method: 'PAYSTACK',
            reference,
            source: 'paystack-webhook',
          }, req);
        }
      } catch (error: any) {
        // Overpayment, voided invoice, or a charge whose metadata points at another clinic:
        // acknowledge so Paystack does not retry forever; the payment is left for manual reconciliation.
        if (error instanceof ApiError) {
          const code = error.statusCode === 404 ? 'invoice-not-found' : 'rejected';
          res.json({ success: true, ignored: true, reason: code });
          return;
        }
        throw error;
      }
    });

    if (!res.headersSent) res.json({ success: true });
  } catch (error) {
    next(error);
  }
});

export default router;
