import React, { useState } from 'react';
import { inputCls } from '../clinical/ui';
import { apiMessage, billingService, Invoice, koboFromNaira, relativeTime } from '../../services/emrService';

interface Props {
  invoice: Invoice;
  busy: string | null;
  setBusy: (v: string | null) => void;
  onUpdated: (invoice: Invoice) => void;
  onError: (msg: string) => void;
  onSuccess: (msg: string) => void;
  canSettle?: boolean;
}

/** Action buttons that move an HMO claim through its lifecycle. */
export const ClaimControls: React.FC<Props> = ({ invoice, busy, setBusy, onUpdated, onError, onSuccess, canSettle }) => {
  const [claimNumber, setClaimNumber] = useState('');
  const [approved, setApproved] = useState(
    ((invoice.claimApprovedAmountKobo ?? invoice.totalKobo) / 100).toFixed(2)
  );
  const [reason, setReason] = useState('');
  const [rejecting, setRejecting] = useState(false);

  const run = async (key: string, fn: () => Promise<Invoice>, done: string) => {
    setBusy(key);
    try {
      const updated = await fn();
      onUpdated(updated);
      onSuccess(done);
      setRejecting(false);
      setReason('');
    } catch (err) {
      onError(apiMessage(err, 'The claim could not be updated.'));
    } finally {
      setBusy(null);
    }
  };

  const submit = () => run('claim-submit', () => billingService.claimAction(invoice.id, { action: 'submit', claimNumber: claimNumber.trim() || undefined }), 'Claim marked as submitted to the HMO.');

  const approve = () => {
    const kobo = koboFromNaira(approved);
    if (kobo === null || kobo < 0) return onError('Enter the amount the HMO approved, in Naira.');
    return run('claim-approve', () => billingService.claimAction(invoice.id, { action: 'approve', approvedAmountKobo: kobo, claimNote: reason.trim() || undefined }), 'Claim approved.');
  };

  const reject = () => {
    if (reason.trim().length < 3) return onError('Give a reason for rejecting the claim.');
    return run('claim-reject', () => billingService.claimAction(invoice.id, { action: 'reject', claimNote: reason.trim() }), 'Claim marked as rejected. It can be resubmitted.');
  };

  const settle = () => run('claim-settle', () => billingService.settleClaim(invoice.id), 'HMO settlement recorded — invoice marked paid.');

  const btn = 'px-4 py-2 rounded-xl text-sm font-semibold transition-colors disabled:opacity-60';

  if (invoice.claimStatus === 'PENDING' || invoice.claimStatus === 'REJECTED') {
    return (
      <div className="mt-4 space-y-3">
        <label className="block">
          <span className="block text-xs font-semibold text-neutral-600 dark:text-neutral-300 mb-1.5">HMO claim / authorization number (optional)</span>
          <input className={inputCls} value={claimNumber} onChange={(e) => setClaimNumber(e.target.value)} placeholder={invoice.claimNumber || `e.g. CLM-${invoice.invoiceNumber}`} maxLength={60} />
        </label>
        <button onClick={submit} disabled={busy === 'claim-submit'} className={`${btn} bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-elevation-1`}>
          {busy === 'claim-submit' ? 'Submitting…' : '📤 Mark as submitted to HMO'}
        </button>
      </div>
    );
  }

  if (invoice.claimStatus === 'SUBMITTED') {
    return (
      <div className="mt-4 space-y-3">
        {!rejecting ? (
          <>
            <label className="block">
              <span className="block text-xs font-semibold text-neutral-600 dark:text-neutral-300 mb-1.5">Amount approved by HMO (₦)</span>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400 font-semibold">₦</span>
                <input className={`${inputCls} pl-7`} inputMode="decimal" value={approved} onChange={(e) => setApproved(e.target.value)} />
              </div>
              <span className="block text-[11px] text-neutral-400 mt-1">Invoiced total: ₦{(invoice.totalKobo / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })}</span>
            </label>
            <label className="block">
              <span className="block text-xs font-semibold text-neutral-600 dark:text-neutral-300 mb-1.5">Note (optional)</span>
              <input className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Authorization code, co-pay deducted, etc." maxLength={300} />
            </label>
            <div className="flex gap-2 flex-wrap">
              <button onClick={approve} disabled={busy === 'claim-approve'} className={`${btn} bg-gradient-to-r from-emerald-500 to-teal-500 text-white shadow-elevation-1`}>
                {busy === 'claim-approve' ? 'Saving…' : '✅ Approve claim'}
              </button>
              <button onClick={() => setRejecting(true)} className={`${btn} border border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30`}>
                Reject…
              </button>
            </div>
          </>
        ) : (
          <>
            <label className="block">
              <span className="block text-xs font-semibold text-neutral-600 dark:text-neutral-300 mb-1.5">Reason for rejection <span className="text-rose-500">*</span></span>
              <input className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Member ID does not match the plan" maxLength={300} autoFocus />
            </label>
            <div className="flex gap-2 flex-wrap">
              <button onClick={reject} disabled={busy === 'claim-reject'} className={`${btn} bg-gradient-to-r from-rose-500 to-red-500 text-white`}>
                {busy === 'claim-reject' ? 'Saving…' : 'Confirm rejection'}
              </button>
              <button onClick={() => { setRejecting(false); setReason(''); }} className={`${btn} border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300`}>Cancel</button>
            </div>
          </>
        )}
      </div>
    );
  }

  if (invoice.claimStatus === 'APPROVED') {
    if (!canSettle) {
      return <p className="mt-4 text-xs text-neutral-500 dark:text-neutral-400">Approved by the HMO — an administrator records the settlement when the funds arrive.</p>;
    }
    return (
      <div className="mt-4 space-y-2">
        <p className="text-xs text-neutral-500 dark:text-neutral-400">
          Recorded approved amount: ₦{((invoice.claimApprovedAmountKobo ?? 0) / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })}. Record settlement once the HMO has paid the clinic.
        </p>
        <button onClick={settle} disabled={busy === 'claim-settle'} className={`${btn} bg-gradient-to-r from-emerald-500 to-teal-500 text-white shadow-elevation-1`}>
          {busy === 'claim-settle' ? 'Recording…' : '💰 Record HMO settlement'}
        </button>
      </div>
    );
  }

  if (invoice.claimStatus === 'SETTLED') {
    return <p className="mt-4 text-xs text-emerald-600 dark:text-emerald-400 font-semibold">Settled by the HMO{invoice.payments[0] ? ` · ${relativeTime(invoice.payments[0].receivedAt)}` : ''}.</p>;
  }

  return null;
};
