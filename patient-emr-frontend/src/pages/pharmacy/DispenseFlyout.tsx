import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import {
  apiMessage,
  DISPENSE_STATUS_LABEL,
  formatDate,
  formatNaira,
  PharmacyDispense,
  pharmacyService,
} from '../../services/emrService';
import { Flyout, Skeleton, fadeUp, staggerContainer } from '../../components/motion';
import { Confetti, Field, PatientAvatar, StatusPill, inputCls, whenTime } from '../clinical/ui';

interface Props {
  dispenseId: string | null;
  onClose: () => void;
  onChanged: () => void;
  onToast: (kind: 'success' | 'error', message: string) => void;
}

/** Flyout for one prescription: payment/HMO gate, partial (FEFO) dispensing and handout history. */
export const DispenseFlyout: React.FC<Props> = ({ dispenseId, onClose, onChanged, onToast }) => {
  const [dispense, setDispense] = useState<PharmacyDispense | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [qty, setQty] = useState('1');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [justCompleted, setJustCompleted] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (!dispenseId) {
      setDispense(null);
      setLoadError('');
      setJustCompleted(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setLoadError('');
    pharmacyService
      .getDispense(dispenseId)
      .then((d) => {
        if (cancelled) return;
        setDispense(d);
        const suggested = Math.max(1, Math.min(d.remaining || 1, d.stockOnHand ?? d.remaining));
        setQty(String(suggested));
        setNotes('');
      })
      .catch((err) => {
        if (!cancelled) setLoadError(apiMessage(err, 'Could not load this prescription.'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [dispenseId, reloadKey]);

  const remaining = dispense?.remaining ?? 0;
  const stock = dispense?.stockOnHand;
  const actionable = !!dispense && (dispense.status === 'PENDING' || dispense.status === 'PARTIAL');
  const payment = dispense?.payment;
  const qtyNum = Number(qty);
  const qtyValid =
    Number.isInteger(qtyNum) && qtyNum >= 1 && qtyNum <= remaining && (stock == null || qtyNum <= stock);
  const outOfStock = stock != null && stock <= 0;
  const handedOut = dispense?.items || [];
  const handedOutUnits = handedOut.reduce((sum, i) => sum + i.quantity, 0);

  const handleDispense = async () => {
    if (!dispense || !qtyValid || busy) return;
    setBusy(true);
    try {
      const res = await pharmacyService.dispenseNow(dispense.id, { quantity: qtyNum, notes: notes.trim() || undefined });
      const updated = res.data.dispense;
      setDispense(updated);
      setNotes('');
      const suggested = Math.max(1, Math.min(updated.remaining || 1, updated.stockOnHand ?? updated.remaining));
      setQty(String(suggested));
      if (updated.status === 'DISPENSED' || res.data.visitCompleted) setJustCompleted(true);
      onToast('success', res.message || 'Medication dispensed.');
      onChanged();
    } catch (err) {
      onToast('error', apiMessage(err, 'Could not dispense this medication.'));
      setReloadKey((k) => k + 1);
      onChanged();
    } finally {
      setBusy(false);
    }
  };

  const patient = dispense?.patient;

  return (
    <Flyout
      open={!!dispenseId}
      onClose={onClose}
      title="Dispense medication"
      subtitle={dispense ? `${dispense.medication.name} · ${dispense.medication.dosage || 'As directed'}` : undefined}
      widthClass="max-w-lg"
    >
      {loading && !dispense ? (
        <div className="space-y-3">
          <Skeleton className="h-20 w-full rounded-2xl" />
          <Skeleton className="h-28 w-full rounded-2xl" />
          <Skeleton className="h-32 w-full rounded-2xl" />
        </div>
      ) : loadError ? (
        <div className="rounded-2xl border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/30 p-4 text-sm text-rose-700 dark:text-rose-300">
          <p>{loadError}</p>
          <button onClick={() => setReloadKey((k) => k + 1)} className="mt-2 px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold">
            Try again
          </button>
        </div>
      ) : dispense && payment ? (
        <motion.div variants={staggerContainer} initial="hidden" animate="show" className="relative space-y-4">
          {justCompleted && <Confetti seed={dispense.quantity + handedOut.length} />}

          <motion.div variants={fadeUp} className="rounded-2xl bg-gradient-to-br from-teal-500 to-emerald-500 text-white p-4 shadow-elevation-2">
            <div className="flex items-center gap-3">
              <PatientAvatar first={patient?.name?.split(' ')[0]} last={patient?.name?.split(' ').slice(1).join(' ')} tone="from-white/30 to-white/10" />
              <div className="min-w-0 flex-1">
                <p className="font-bold truncate">{patient?.name || 'Patient'}</p>
                <p className="text-xs text-white/85 truncate">
                  {[patient?.patientId, patient?.hmoProvider ? `${patient.hmoProvider} HMO` : null].filter(Boolean).join(' · ') || 'Walk-in patient'}
                </p>
              </div>
              {patient?.hmoMember && (
                <span className="px-2.5 py-1 rounded-full bg-white/20 text-[11px] font-bold uppercase tracking-wide flex-shrink-0">HMO</span>
              )}
            </div>
          </motion.div>

          <motion.div variants={fadeUp} className="rounded-2xl border border-neutral-100 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4 space-y-1.5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-bold text-neutral-900 dark:text-white">{dispense.medication.name}</p>
                <p className="text-sm text-neutral-600 dark:text-neutral-300">
                  {[dispense.medication.dosage, dispense.medication.frequency].filter(Boolean).join(' · ')}
                </p>
                {dispense.medication.instructions && (
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1 whitespace-pre-wrap">{dispense.medication.instructions}</p>
                )}
              </div>
              <StatusPill status={dispense.status} label={DISPENSE_STATUS_LABEL[dispense.status]} pulse={actionable} />
            </div>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 pt-1">
              Prescribed by Dr. {dispense.doctor || '—'} · sent {whenTime(dispense.createdAt)} ·{' '}
              {handedOutUnits} of {dispense.quantity} unit(s) handed out
            </p>
          </motion.div>

          {/* Payment gate: cash patients must pay before anything leaves the shelf; HMO approval releases the prescription. */}
          {payment.cleared ? (
            <motion.div variants={fadeUp} className="rounded-2xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50 dark:bg-emerald-950/30 p-4 text-sm text-emerald-800 dark:text-emerald-200">
              <p className="font-semibold">
                {payment.isHmo ? 'HMO approved — no pocket payment' : 'Paid — cleared for dispensing'}
              </p>
              <p className="text-xs mt-0.5 opacity-85">
                {payment.isHmo
                  ? `${patient?.hmoProvider || 'The HMO'} approved claim ${payment.claimStatus?.replace(/_/g, ' ').toLowerCase() || ''}${payment.invoiceNumber ? ` on invoice ${payment.invoiceNumber}` : ''}. You may hand over the medication.`
                  : `Invoice ${payment.invoiceNumber || ''} is settled${payment.invoiceStatus ? ` (${payment.invoiceStatus.replace(/_/g, ' ').toLowerCase()})` : ''}.`}
              </p>
            </motion.div>
          ) : (
            <motion.div variants={fadeUp} className="rounded-2xl border border-amber-300 dark:border-amber-700/60 bg-amber-50 dark:bg-amber-950/30 p-4 text-sm text-amber-900 dark:text-amber-200">
              <div className="flex items-start gap-2">
                <span className="text-lg leading-none">🔒</span>
                <div className="flex-1">
                  <p className="font-semibold">Do not dispense yet — payment required</p>
                  <p className="text-xs mt-1">{payment.reason || 'Awaiting payment or HMO approval for this prescription.'}</p>
                  {payment.invoiceNumber && (
                    <p className="text-xs mt-1 font-semibold">
                      Invoice {payment.invoiceNumber}
                      {payment.invoiceStatus ? ` · ${payment.invoiceStatus.replace(/_/g, ' ').toLowerCase()}` : ''}
                    </p>
                  )}
                  <p className="text-xs mt-1.5 opacity-80">
                    Direct the patient to Billing / Accounts to pay, or to the HMO desk for approval. This screen unlocks as soon as the payment or approval is recorded.
                  </p>
                  <button
                    type="button"
                    onClick={() => setReloadKey((k) => k + 1)}
                    className="mt-2 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold transition-colors"
                  >
                    Re-check payment status
                  </button>
                </div>
              </div>
            </motion.div>
          )}

          {actionable && (
            <motion.div variants={fadeUp} className="rounded-2xl border border-neutral-100 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="text-neutral-500 dark:text-neutral-400">
                  Remaining to dispense: <strong className="text-neutral-800 dark:text-neutral-100">{remaining}</strong>
                </span>
                <span className={outOfStock ? 'text-rose-600 dark:text-rose-400 font-semibold' : 'text-neutral-500 dark:text-neutral-400'}>
                  Stock on hand: {stock == null ? '—' : stock}
                </span>
              </div>
              {outOfStock && (
                <p className="text-xs text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 rounded-xl px-3 py-2">
                  This drug is out of in-date stock. Receive a stock batch in Inventory before dispensing.
                </p>
              )}
              {handedOutUnits > 0 && (
                <div>
                  <p className="text-[11px] uppercase tracking-wide font-semibold text-neutral-400 mb-1.5">Already handed out</p>
                  <div className="space-y-1.5">
                    {handedOut.map((it) => (
                      <div key={it.id} className="flex items-center justify-between gap-2 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 px-3 py-2 text-xs">
                        <span className="text-neutral-700 dark:text-neutral-200 truncate">
                          {it.quantity} × {it.drugName}
                          {it.batchNumber ? ` · batch ${it.batchNumber}` : ''}
                          {it.expiryDate ? ` · exp ${formatDate(it.expiryDate)}` : ''}
                        </span>
                        <span className="tabular-nums text-neutral-500 dark:text-neutral-400 flex-shrink-0">{formatNaira(it.unitPriceKobo * it.quantity)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <div className="grid grid-cols-3 gap-3">
                <Field label="Quantity" required>
                  <input
                    type="number"
                    min={1}
                    max={Math.min(remaining, stock ?? remaining)}
                    step={1}
                    value={qty}
                    onChange={(e) => setQty(e.target.value)}
                    className={inputCls}
                  />
                </Field>
                <div className="col-span-2">
                  <Field label="Note (optional)">
                    <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Counselled on dosage" className={inputCls} />
                  </Field>
                </div>
              </div>
              {qty !== '' && !qtyValid && !outOfStock && (
                <p className="text-xs text-rose-600 dark:text-rose-400">
                  Enter a whole number between 1 and {Math.min(remaining, stock ?? remaining)}.
                </p>
              )}
              <button
                type="button"
                onClick={() => void handleDispense()}
                disabled={busy || !payment.cleared || !qtyValid || outOfStock}
                title={!payment.cleared ? 'Payment or HMO approval is required before dispensing' : undefined}
                className="w-full py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-teal-500 to-emerald-500 hover:from-teal-600 hover:to-emerald-600 shadow-elevation-2 transition-all hover:scale-[1.01] disabled:opacity-45 disabled:cursor-not-allowed disabled:hover:scale-100"
              >
                {busy ? 'Dispensing…' : `Dispense ${qtyValid ? qtyNum : ''} unit${qtyNum === 1 ? '' : 's'}`}
              </button>
            </motion.div>
          )}

          {!actionable && (
            <motion.div variants={fadeUp} className="rounded-2xl border border-neutral-100 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4">
              <p className="text-[11px] uppercase tracking-wide font-semibold text-neutral-400 mb-2">Handout history</p>
              {handedOut.length === 0 ? (
                <p className="text-sm text-neutral-500 dark:text-neutral-400">
                  {dispense.status === 'CANCELLED' ? 'This prescription was cancelled — nothing was handed out.' : 'No medication was handed out.'}
                </p>
              ) : (
                <div className="space-y-1.5">
                  {handedOut.map((it) => (
                    <div key={it.id} className="flex items-center justify-between gap-2 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 px-3 py-2 text-xs">
                      <span className="text-neutral-700 dark:text-neutral-200 truncate">
                        {it.quantity} × {it.drugName}
                        {it.batchNumber ? ` · batch ${it.batchNumber}` : ''}
                        {it.expiryDate ? ` · exp ${formatDate(it.expiryDate)}` : ''}
                      </span>
                      <span className="tabular-nums text-neutral-500 dark:text-neutral-400 flex-shrink-0">{formatNaira(it.unitPriceKobo * it.quantity)}</span>
                    </div>
                  ))}
                </div>
              )}
              {dispense.dispensedAt && (
                <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-2">Completed {formatDate(dispense.dispensedAt)} · {whenTime(dispense.dispensedAt)}</p>
              )}
            </motion.div>
          )}
        </motion.div>
      ) : null}
    </Flyout>
  );
};
