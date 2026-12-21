import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from '../../components/motion';
import { ToastContainer, useToast } from '../../components/Toast';
import { inputCls } from '../clinical/ui';
import {
  apiMessage,
  billingService,
  formatDateTime,
  formatNaira,
  Invoice,
  koboFromNaira,
  PaymentMethod,
  relativeTime,
} from '../../services/emrService';
import { ClaimBadge, ClaimPipeline, InvoiceBadge, METHOD_META, Money, PaidMeter, Timeline } from './ui';
import { ClaimControls } from './ClaimControls';
import { ConfirmActionModal } from '../../components/ConfirmActionModal';

const MANUAL_METHODS: PaymentMethod[] = ['CASH', 'TRANSFER', 'CARD', 'HMO'];
const REFERENCE_NEEDED: PaymentMethod[] = ['TRANSFER', 'CARD', 'PAYSTACK'];

interface Props {
  invoiceId: string | null;
  onClose: () => void;
  onChanged: (invoice?: Invoice) => void;
  canVoid?: boolean;
  canManageClaim?: boolean;
  canSettleClaim?: boolean;
  canRequestLink?: boolean;
}

export const InvoiceFlyout: React.FC<Props> = ({ invoiceId, onClose, onChanged, canVoid, canManageClaim, canSettleClaim, canRequestLink }) => {
  const { toasts, success, error: toastError, removeToast } = useToast();
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [voidOpen, setVoidOpen] = useState(false);
  const [paidNow, setPaidNow] = useState(false);

  // Payment form
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('CASH');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const idempotencyKey = useRef<string | null>(null);

  const load = useCallback(async (id: string) => {
    setLoading(true);
    try {
      const fresh = await billingService.get(id);
      setInvoice(fresh);
    } catch (err) {
      toastError(apiMessage(err, 'Could not load this invoice.'));
    } finally {
      setLoading(false);
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setInvoice(null);
    setPaidNow(false);
    setMethod('CASH');
    setReference('');
    setNote('');
    idempotencyKey.current = null;
    if (invoiceId) load(invoiceId);
  }, [invoiceId, load]);

  useEffect(() => {
    setAmount(invoice && invoice.balanceKobo > 0 ? (invoice.balanceKobo / 100).toFixed(2) : '');
  }, [invoice?.id, invoice?.balanceKobo]); // eslint-disable-line react-hooks/exhaustive-deps

  const patch = (updated: Invoice) => {
    setInvoice(updated);
    onChanged(updated);
  };

  const submitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invoice) return;
    const kobo = koboFromNaira(amount);
    if (kobo === null || kobo <= 0) return toastError('Enter a valid amount in Naira, e.g. 5000 or 5000.50.');
    if (kobo > invoice.balanceKobo) return toastError(`The amount cannot exceed the outstanding balance of ${formatNaira(invoice.balanceKobo)}.`);
    if (REFERENCE_NEEDED.includes(method) && !reference.trim()) return toastError(`A payment reference is required for ${METHOD_META[method].label.toLowerCase()}.`);
    // One key per intended payment: a retry after a network error reuses it so the server never double-records.
    let key = idempotencyKey.current;
    if (!key) {
      const generated: unknown = (window.crypto as any)?.randomUUID?.();
      key = typeof generated === 'string' && generated ? generated : `pay-${invoice.id}-${Date.now()}`;
      idempotencyKey.current = key;
    }
    setBusy('pay');
    try {
      const res = await billingService.recordPayment(
        invoice.id,
        { amountKobo: kobo, method, reference: reference.trim() || undefined, notes: note.trim() || undefined },
        key
      );
      const wasPaid = res.data.invoice.status === 'PAID';
      const isPharmacyCharge = !!invoice.pharmacyVisitId;
      patch(res.data.invoice);
      setPaidNow(wasPaid);
      setReference('');
      setNote('');
      idempotencyKey.current = null;
      success(
        res.data.duplicate
          ? 'This payment was already recorded — no duplicate was created.'
          : wasPaid
            ? isPharmacyCharge
              ? 'Payment recorded. Medication is paid — send the patient to the pharmacy to collect it.'
              : 'Payment recorded. Invoice fully paid.'
            : 'Payment recorded.'
      );
    } catch (err) {
      toastError(apiMessage(err, 'Could not record the payment.'));
    } finally {
      setBusy(null);
    }
  };

  const requestLink = async () => {
    if (!invoice) return;
    setBusy('link');
    try {
      // Opened before the await so the browser treats it as part of the user's click.
      const tab = window.open('', '_blank');
      const link = await billingService.paystackLink(invoice.id);
      if (tab) tab.location.href = link.authorizationUrl;
      success('Secure Paystack checkout opened. The invoice updates automatically once payment is confirmed.');
    } catch (err) {
      toastError(apiMessage(err, 'Could not start an online payment.'));
    } finally {
      setBusy(null);
    }
  };

  const voidInvoice = async (reason: string) => {
    if (!invoice) return;
    const updated = await billingService.voidInvoice(invoice.id, reason);
    patch(updated);
    setVoidOpen(false);
    success('Invoice voided.');
  };

  const payable = !!invoice && invoice.status !== 'VOID' && invoice.balanceKobo > 0;

  return (
    <>
      <AnimatePresence>
        {invoiceId && (
          <motion.div className="fixed inset-0 z-50 flex justify-end" initial="hidden" animate="show" exit="hidden">
            <motion.div
              className="absolute inset-0 bg-neutral-950/40 backdrop-blur-[2px]"
              variants={{ hidden: { opacity: 0 }, show: { opacity: 1 } }}
              transition={{ duration: 0.25 }}
              onClick={onClose}
            />
            <motion.aside
              role="dialog"
              aria-modal="true"
              aria-label="Invoice details"
              className="relative h-full w-full max-w-xl bg-neutral-50 dark:bg-neutral-950 shadow-2xl border-l border-neutral-100 dark:border-neutral-800 flex flex-col"
              variants={{ hidden: { x: '100%' }, show: { x: 0 } }}
              transition={{ type: 'spring', stiffness: 320, damping: 34 }}
            >
              {/* Header */}
              <div className="relative overflow-hidden px-6 py-5 bg-gradient-to-br from-indigo-600 via-violet-600 to-fuchsia-600 text-white">
                <div className="absolute -top-10 -right-10 w-44 h-44 rounded-full bg-white/10 blur-2xl" />
                <div className="absolute -bottom-16 left-1/3 w-36 h-36 rounded-full bg-white/10 blur-2xl" />
                <div className="relative flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-[11px] uppercase tracking-widest font-bold text-white/70">Invoice {invoice?.invoiceNumber || '…'}</p>
                    <h2 className="text-xl font-bold font-headline truncate mt-0.5">{invoice?.patient.name || 'Loading…'}</h2>
                    {invoice && (
                      <p className="text-xs text-white/80 mt-0.5">
                        {invoice.patient.patientId ? `${invoice.patient.patientId} · ` : ''}
                        {invoice.patient.email}
                      </p>
                    )}
                    {invoice && (
                      <div className="flex items-center gap-2 mt-3 flex-wrap">
                        <InvoiceBadge status={invoice.status} pulse={payable} />
                        {invoice.isHmo && <ClaimBadge status={invoice.claimStatus} />}
                      </div>
                    )}
                  </div>
                  <button onClick={onClose} aria-label="Close panel" className="p-2 rounded-xl bg-white/10 hover:bg-white/20 transition-colors">
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
                {loading && !invoice ? (
                  <div className="flex items-center gap-3 text-sm text-neutral-500">
                    <span className="w-4 h-4 rounded-full border-2 border-orange-500 border-t-transparent animate-spin" />
                    Loading invoice…
                  </div>
                ) : invoice ? (
                  <>
                    {invoice.pharmacyVisitId && (() => {
                      const approved = invoice.claimStatus === 'APPROVED' || invoice.claimStatus === 'SETTLED';
                      const rejected = invoice.claimStatus === 'REJECTED';
                      let tone = 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/30 dark:text-amber-200 dark:border-amber-800/50';
                      let icon = '💊';
                      let title = 'Medication charge — pay before dispensing';
                      let body = 'The pharmacy cannot hand over these drugs until this invoice is paid. Record the payment here, then send the patient to the pharmacy to collect.';
                      if (invoice.status === 'PAID') {
                        tone = 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-200 dark:border-emerald-800/50';
                        icon = '✅';
                        title = 'Paid — ready for collection at the pharmacy';
                        body = 'This medication charge is settled. The patient can collect their drugs from the pharmacy.';
                      } else if (invoice.isHmo && approved) {
                        tone = 'bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/30 dark:text-sky-200 dark:border-sky-800/50';
                        icon = '🏥';
                        title = 'HMO approved — no pocket payment';
                        body = `${invoice.hmoProvider || invoice.patient.hmoProvider || 'The HMO'} has approved this claim. The patient collects the drugs at the pharmacy without paying anything.`;
                      } else if (invoice.isHmo && rejected) {
                        tone = 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/30 dark:text-rose-200 dark:border-rose-800/50';
                        icon = '⛔';
                        title = 'HMO claim rejected — dispensing is on hold';
                        body = 'The HMO declined this claim. Either resubmit the claim and get it approved, or the patient pays the medication charge in full before the pharmacy can dispense.';
                      } else if (invoice.isHmo) {
                        tone = 'bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/30 dark:text-sky-200 dark:border-sky-800/50';
                        icon = '🏥';
                        title = 'HMO-covered medication — no pocket payment';
                        body = 'Do not collect cash from this patient. Submit the claim and wait for HMO approval; once approved, the pharmacy releases the drugs.';
                      } else if (invoice.status === 'VOID') {
                        tone = 'bg-neutral-100 text-neutral-600 border-neutral-200 dark:bg-neutral-800 dark:text-neutral-300 dark:border-neutral-700';
                        icon = '🚫';
                        title = 'Invoice voided';
                        body = 'This medication charge was voided — the pharmacy cannot dispense against it.';
                      }
                      return (
                        <motion.div
                          initial={{ opacity: 0, y: -8 }}
                          animate={{ opacity: 1, y: 0 }}
                          className={`rounded-2xl border px-4 py-3.5 flex items-start gap-3 ${tone}`}
                        >
                          <span className="text-lg flex-shrink-0">{icon}</span>
                          <div className="min-w-0">
                            <p className="text-sm font-bold">{title}</p>
                            <p className="text-xs opacity-90 mt-0.5">{body}</p>
                          </div>
                        </motion.div>
                      );
                    })()}

                    {/* Paper */}
                    <motion.div
                      initial={{ opacity: 0, y: 14 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
                      className="relative bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 shadow-elevation-1 p-5 overflow-hidden"
                    >
                      {paidNow && (
                        <motion.div
                          initial={{ scale: 2.4, rotate: -12, opacity: 0 }}
                          animate={{ scale: 1, rotate: -10, opacity: 1 }}
                          transition={{ type: 'spring', stiffness: 260, damping: 14 }}
                          className="absolute right-4 top-4 px-3 py-1 rounded-lg border-2 border-emerald-500 text-emerald-600 text-xs font-extrabold tracking-widest"
                        >
                          PAID
                        </motion.div>
                      )}
                      <div className="space-y-2.5">
                        {invoice.items.map((it, i) => (
                          <motion.div
                            key={it.id}
                            initial={{ opacity: 0, x: -8 }}
                            animate={{ opacity: 1, x: 0 }}
                            transition={{ delay: 0.04 * i }}
                            className="flex items-start justify-between gap-3 text-sm"
                          >
                            <div className="min-w-0">
                              <p className="font-medium text-neutral-800 dark:text-neutral-100">{it.description}</p>
                              <p className="text-[11px] text-neutral-400 dark:text-neutral-500 uppercase tracking-wide">
                                {it.category.toLowerCase()} · {it.quantity} × <Money kobo={it.unitPriceKobo} />
                              </p>
                            </div>
                            <Money kobo={it.totalKobo} className="font-semibold text-neutral-900 dark:text-white" />
                          </motion.div>
                        ))}
                      </div>
                      <div className="my-4 border-t border-dashed border-neutral-200 dark:border-neutral-700" />
                      <div className="space-y-1 text-sm">
                        <div className="flex justify-between text-neutral-500 dark:text-neutral-400">
                          <span>Subtotal</span>
                          <Money kobo={invoice.subtotalKobo} />
                        </div>
                        {invoice.discountKobo > 0 && (
                          <div className="flex justify-between text-emerald-600 dark:text-emerald-400">
                            <span>Discount</span>
                            <span>
                              −<Money kobo={invoice.discountKobo} />
                            </span>
                          </div>
                        )}
                        <div className="flex justify-between text-base font-bold text-neutral-900 dark:text-white pt-1">
                          <span>Total</span>
                          <Money kobo={invoice.totalKobo} />
                        </div>
                        <div className="flex justify-between text-neutral-500 dark:text-neutral-400">
                          <span>Paid</span>
                          <Money kobo={invoice.amountPaidKobo} />
                        </div>
                        <div className={`flex justify-between font-bold ${invoice.balanceKobo > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                          <span>Balance due</span>
                          <Money kobo={invoice.balanceKobo} />
                        </div>
                      </div>
                      <PaidMeter paid={invoice.amountPaidKobo} total={invoice.totalKobo} className="mt-3" />
                      {invoice.voidedAt && (
                        <p className="mt-3 text-xs text-rose-600 dark:text-rose-400">
                          Voided {relativeTime(invoice.voidedAt)} — {invoice.voidReason}
                        </p>
                      )}
                      {invoice.notes && <p className="mt-3 text-xs text-neutral-500 dark:text-neutral-400 italic">“{invoice.notes}”</p>}
                      <p className="mt-3 text-[11px] text-neutral-400 dark:text-neutral-500">{`Issued ${formatDateTime(invoice.issuedAt).date}${
                        formatDateTime(invoice.issuedAt).time ? ` at ${formatDateTime(invoice.issuedAt).time}` : ''
                      }${invoice.issuedBy ? ` by ${invoice.issuedBy.firstName} ${invoice.issuedBy.lastName}` : ''}`}</p>
                    </motion.div>

                    {/* Payment history */}
                    {invoice.payments.length > 0 && (
                      <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-5">
                        <h3 className="text-sm font-bold text-neutral-900 dark:text-white mb-3">Payments</h3>
                        <Timeline
                          items={invoice.payments.map((p) => ({
                            id: p.id,
                            icon: METHOD_META[p.method]?.icon || '💳',
                            gradient: METHOD_META[p.method]?.gradient || 'from-sky-400 to-indigo-400',
                            title: (
                              <span className="flex items-center gap-2 flex-wrap">
                                <Money kobo={p.amountKobo} />
                                <span className="text-xs font-medium text-neutral-500">{METHOD_META[p.method]?.label || p.method}</span>
                              </span>
                            ),
                            meta: (
                              <>
                                {formatDateTime(p.receivedAt).date} {formatDateTime(p.receivedAt).time} · {p.receivedBy}
                                {p.reference ? ` · ref ${p.reference}` : ''}
                                {p.notes ? ` · ${p.notes}` : ''}
                              </>
                            ),
                          }))}
                        />
                      </div>
                    )}

                    {/* HMO claim */}
                    {invoice.isHmo && (
                      <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-5">
                        <div className="flex items-center justify-between mb-3">
                          <h3 className="text-sm font-bold text-neutral-900 dark:text-white">HMO claim</h3>
                          <ClaimBadge status={invoice.claimStatus} />
                        </div>
                        <p className="text-xs text-neutral-500 dark:text-neutral-400 mb-4">
                          {invoice.hmoProvider || invoice.patient.hmoProvider || 'HMO'}
                          {invoice.hmoMemberId ? ` · member ${invoice.hmoMemberId}` : ''}
                          {invoice.claimNumber ? ` · claim ${invoice.claimNumber}` : ''}
                        </p>
                        <ClaimPipeline status={invoice.claimStatus} />
                        {invoice.claimNote && <p className="mt-3 text-xs text-neutral-500 dark:text-neutral-400 italic">Note: {invoice.claimNote}</p>}
                        {invoice.claimApprovedAmountKobo !== null && invoice.claimApprovedAmountKobo > 0 && (
                          <p className="mt-1 text-xs text-neutral-600 dark:text-neutral-300">
                            Approved amount: <Money kobo={invoice.claimApprovedAmountKobo} className="font-semibold" />
                          </p>
                        )}
                        {canManageClaim && (
                          <ClaimControls
                            invoice={invoice}
                            busy={busy}
                            setBusy={setBusy}
                            onUpdated={patch}
                            onError={toastError}
                            onSuccess={success}
                            canSettle={canSettleClaim}
                          />
                        )}
                      </div>
                    )}

                    {/* Record payment */}
                    {payable && (
                      <motion.form
                        onSubmit={submitPayment}
                        layout
                        className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-5 space-y-4"
                      >
                        <h3 className="text-sm font-bold text-neutral-900 dark:text-white">Record a payment</h3>
                        <label className="block">
                          <span className="block text-xs font-semibold text-neutral-600 dark:text-neutral-300 mb-1.5">Amount (₦)</span>
                          <div className="relative">
                            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400 font-semibold">₦</span>
                            <input
                              className={`${inputCls} pl-7`}
                              inputMode="decimal"
                              value={amount}
                              onChange={(e) => {
                                setAmount(e.target.value);
                                idempotencyKey.current = null;
                              }}
                              placeholder="0.00"
                            />
                          </div>
                        </label>
                        <div>
                          <span className="block text-xs font-semibold text-neutral-600 dark:text-neutral-300 mb-1.5">Method</span>
                          <div className="flex flex-wrap gap-2">
                            {MANUAL_METHODS.map((m) => (
                              <button
                                type="button"
                                key={m}
                                onClick={() => {
                                  setMethod(m);
                                  idempotencyKey.current = null;
                                }}
                                className={`relative px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${
                                  method === m
                                    ? 'border-transparent text-white'
                                    : 'border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-800'
                                }`}
                              >
                                {method === m && (
                                  <motion.span
                                    layoutId="pay-method-pill"
                                    className={`absolute inset-0 rounded-xl bg-gradient-to-r ${METHOD_META[m].gradient}`}
                                    transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                                  />
                                )}
                                <span className="relative">
                                  {METHOD_META[m].icon} {METHOD_META[m].label}
                                </span>
                              </button>
                            ))}
                          </div>
                        </div>
                        {REFERENCE_NEEDED.includes(method) && (
                          <label className="block">
                            <span className="block text-xs font-semibold text-neutral-600 dark:text-neutral-300 mb-1.5">
                              Payment reference <span className="text-rose-500">*</span>
                            </span>
                            <input
                              className={inputCls}
                              value={reference}
                              onChange={(e) => {
                                setReference(e.target.value);
                                idempotencyKey.current = null;
                              }}
                              placeholder="Bank / POS / transfer reference"
                            />
                          </label>
                        )}
                        <label className="block">
                          <span className="block text-xs font-semibold text-neutral-600 dark:text-neutral-300 mb-1.5">Note (optional)</span>
                          <input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Anything the patient should know" maxLength={200} />
                        </label>
                        <div className="flex items-center gap-2 flex-wrap">
                          <motion.button
                            whileTap={{ scale: 0.97 }}
                            type="submit"
                            disabled={busy === 'pay'}
                            className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 text-white text-sm font-semibold shadow-elevation-2 disabled:opacity-60"
                          >
                            {busy === 'pay' ? 'Recording…' : 'Record payment'}
                          </motion.button>
                          {canRequestLink && (
                            <button
                              type="button"
                              onClick={requestLink}
                              disabled={busy === 'link'}
                              className="px-4 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 text-sm font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 disabled:opacity-60"
                            >
                              {busy === 'link' ? 'Opening…' : '⚡ Pay online (Paystack)'}
                            </button>
                          )}
                        </div>
                      </motion.form>
                    )}

                    {canVoid && invoice.status !== 'VOID' && invoice.amountPaidKobo === 0 && (
                      <button
                        onClick={() => setVoidOpen(true)}
                        className="w-full px-4 py-2.5 rounded-xl border border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 text-sm font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/30 disabled:opacity-60"
                      >
                        Void this invoice
                      </button>
                    )}
                  </>
                ) : null}
              </div>
            </motion.aside>
          </motion.div>
        )}
      </AnimatePresence>
      <ConfirmActionModal
        open={voidOpen && !!invoice}
        title="Void this invoice?"
        subject={invoice ? `${invoice.invoiceNumber} · ${formatNaira(invoice.totalKobo)}` : undefined}
        description="Voiding cancels this invoice for good. It remains on record marked as void, and cannot be reopened, edited, paid or claimed."
        consequences={[
          'The outstanding balance is cleared and the invoice can no longer be paid.',
          'The reason you give is saved and shown on the voided invoice.',
          'This cannot be undone — raise a new invoice if payment is still owed.',
        ]}
        requireText={{
          label: `Type the invoice number to confirm (${invoice?.invoiceNumber ? `e.g. ${invoice.invoiceNumber}` : ''})`,
          expected: invoice?.invoiceNumber ?? '',
          placeholder: invoice?.invoiceNumber,
        }}
        reason={{ label: 'Reason for voiding', placeholder: 'e.g. Raised against the wrong patient', required: true, minLength: 3, maxLength: 200 }}
        confirmLabel="Void invoice"
        busyLabel="Voiding…"
        cancelLabel="Keep invoice"
        errorFallback="Could not void the invoice."
        onClose={() => setVoidOpen(false)}
        onConfirm={voidInvoice}
      />
      <ToastContainer toasts={toasts} onClose={removeToast} />
    </>
  );
};
