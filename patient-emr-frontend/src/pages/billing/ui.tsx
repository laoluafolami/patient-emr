import React from 'react';
import { motion } from '../../components/motion';
import { ClaimStatus, formatNaira, InvoiceStatus, PaymentMethod } from '../../services/emrService';

export const INVOICE_STATUS: Record<InvoiceStatus, { label: string; tone: string; dot: string }> = {
  DRAFT: { label: 'Draft', tone: 'bg-neutral-100 text-neutral-600 border-neutral-200 dark:bg-neutral-800 dark:text-neutral-300 dark:border-neutral-700', dot: 'bg-neutral-400' },
  ISSUED: { label: 'Unpaid', tone: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/60', dot: 'bg-amber-500' },
  PARTIALLY_PAID: { label: 'Part-paid', tone: 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800/60', dot: 'bg-sky-500' },
  PAID: { label: 'Paid', tone: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60', dot: 'bg-emerald-500' },
  VOID: { label: 'Void', tone: 'bg-rose-50 text-rose-600 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800/60', dot: 'bg-rose-400' },
};

export const CLAIM_STATUS: Record<ClaimStatus, { label: string; tone: string; icon: string }> = {
  NONE: { label: 'Not a claim', tone: 'bg-neutral-100 text-neutral-500 border-neutral-200 dark:bg-neutral-800 dark:text-neutral-400 dark:border-neutral-700', icon: '—' },
  PENDING: { label: 'Pending', tone: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/60', icon: '⏳' },
  SUBMITTED: { label: 'Submitted', tone: 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-800/60', icon: '📤' },
  APPROVED: { label: 'Approved', tone: 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800/60', icon: '✅' },
  REJECTED: { label: 'Rejected', tone: 'bg-rose-50 text-rose-600 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800/60', icon: '✕' },
  SETTLED: { label: 'Settled', tone: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60', icon: '💰' },
};

export const METHOD_META: Record<PaymentMethod, { label: string; icon: string; gradient: string }> = {
  CASH: { label: 'Cash', icon: '💵', gradient: 'from-emerald-400 to-teal-400' },
  TRANSFER: { label: 'Bank transfer', icon: '🏦', gradient: 'from-sky-400 to-blue-400' },
  CARD: { label: 'Card', icon: '💳', gradient: 'from-violet-400 to-purple-400' },
  PAYSTACK: { label: 'Paystack', icon: '⚡', gradient: 'from-cyan-400 to-sky-500' },
  HMO: { label: 'HMO', icon: '🛡️', gradient: 'from-amber-400 to-orange-400' },
};

export const InvoiceBadge: React.FC<{ status: InvoiceStatus; pulse?: boolean }> = ({ status, pulse }) => {
  const meta = INVOICE_STATUS[status] || INVOICE_STATUS.ISSUED;
  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${meta.tone}`}>
      <span className="relative flex w-1.5 h-1.5">
        {pulse && <motion.span className={`absolute inset-0 rounded-full ${meta.dot}`} animate={{ scale: [1, 2.4], opacity: [0.6, 0] }} transition={{ duration: 1.6, repeat: Infinity }} />}
        <span className={`relative w-1.5 h-1.5 rounded-full ${meta.dot}`} />
      </span>
      {meta.label}
    </span>
  );
};

export const ClaimBadge: React.FC<{ status: ClaimStatus }> = ({ status }) => {
  const meta = CLAIM_STATUS[status] || CLAIM_STATUS.NONE;
  return (
    <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${meta.tone}`}>
      <span aria-hidden="true">{meta.icon}</span>
      {meta.label}
    </span>
  );
};

export const Money: React.FC<{ kobo: number; className?: string; muted?: boolean }> = ({ kobo, className = '', muted }) =>
  <span className={`${muted ? 'text-neutral-400 dark:text-neutral-500' : ''} tabular-nums ${className}`}>{formatNaira(kobo)}</span>;

/** Animated horizontal bar showing how much of an invoice has been collected. */
export const PaidMeter: React.FC<{ paid: number; total: number; className?: string }> = ({ paid, total, className = '' }) => {
  const pct = total > 0 ? Math.min(100, Math.round((paid / total) * 100)) : 0;
  const tone = pct >= 100 ? 'from-emerald-400 to-teal-400' : pct > 0 ? 'from-sky-400 to-indigo-400' : 'from-neutral-300 to-neutral-300 dark:from-neutral-700 dark:to-neutral-700';
  return (
    <div className={`h-1.5 w-full rounded-full bg-neutral-100 dark:bg-neutral-800 overflow-hidden ${className}`} role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
      <motion.div
        className={`h-full rounded-full bg-gradient-to-r ${tone}`}
        initial={{ width: 0 }}
        animate={{ width: `${pct}%` }}
        transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
      />
    </div>
  );
};

/** Vertical payment/claim history timeline. */
export const Timeline: React.FC<{ items: Array<{ id: string; icon: string; gradient: string; title: React.ReactNode; meta?: React.ReactNode }> }> = ({ items }) => (
  <ol className="relative space-y-4">
    {items.map((it, i) => (
      <motion.li
        key={it.id}
        initial={{ opacity: 0, x: -12 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ delay: i * 0.06, duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
        className="relative flex gap-3"
      >
        <div className="flex flex-col items-center">
          <div className={`w-8 h-8 rounded-xl bg-gradient-to-br ${it.gradient} text-white flex items-center justify-center text-sm shadow-elevation-1 flex-shrink-0`}>
            {it.icon}
          </div>
          {i < items.length - 1 && <div className="flex-1 w-px bg-gradient-to-b from-neutral-200 to-transparent dark:from-neutral-700 mt-1" />}
        </div>
        <div className="pb-1 min-w-0">
          <div className="text-sm font-semibold text-neutral-800 dark:text-neutral-100">{it.title}</div>
          {it.meta && <div className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">{it.meta}</div>}
        </div>
      </motion.li>
    ))}
  </ol>
);

/** Animated HMO claim lifecycle: Pending → Submitted → Approved → Settled (rejected is a side-branch). */
export const ClaimPipeline: React.FC<{ status: ClaimStatus }> = ({ status }) => {
  const steps: Array<{ key: ClaimStatus; label: string; icon: string }> = [
    { key: 'PENDING', label: 'Pending', icon: '⏳' },
    { key: 'SUBMITTED', label: 'Submitted', icon: '📤' },
    { key: 'APPROVED', label: 'Approved', icon: '✅' },
    { key: 'SETTLED', label: 'Settled', icon: '💰' },
  ];
  const rejected = status === 'REJECTED';
  const current = rejected ? 0 : Math.max(0, steps.findIndex((s) => s.key === status));
  const pct = current / (steps.length - 1);
  return (
    <div>
      <div className="relative">
        <div className="absolute left-[12%] right-[12%] top-4 h-0.5 rounded-full bg-neutral-200 dark:bg-neutral-700" />
        <motion.div
          className={`absolute left-[12%] top-4 h-0.5 rounded-full origin-left ${rejected ? 'bg-gradient-to-r from-rose-400 to-rose-500' : 'bg-gradient-to-r from-indigo-400 via-sky-400 to-emerald-400'}`}
          initial={{ width: 0 }}
          animate={{ width: `${pct * 0.76}%` }}
          transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
        />
        <div className="relative grid grid-cols-4 gap-1">
          {steps.map((st, i) => {
            const done = i < current;
            const active = i === current;
            const tone = rejected && active ? 'from-rose-400 to-rose-500' : 'from-indigo-400 to-violet-400';
            return (
              <div key={st.key} className="flex flex-col items-center text-center">
                <div className="relative">
                  {active && (
                    <motion.span className={`absolute inset-0 rounded-xl bg-gradient-to-br ${tone}`} animate={{ scale: [1, 1.5, 1], opacity: [0.45, 0, 0.45] }} transition={{ duration: 1.8, repeat: Infinity }} />
                  )}
                  <div className={`relative w-8 h-8 rounded-xl flex items-center justify-center text-sm border transition-colors ${i <= current && !(rejected && active) ? `bg-gradient-to-br ${tone} text-white border-transparent shadow-elevation-1` : rejected && active ? 'bg-gradient-to-br from-rose-400 to-rose-500 text-white border-transparent' : 'bg-white dark:bg-neutral-900 border-neutral-200 dark:border-neutral-700 opacity-50 grayscale'}`}>
                    {done ? '✓' : rejected && active ? '✕' : st.icon}
                  </div>
                </div>
                <span className={`mt-1.5 text-[10px] font-semibold ${i <= current ? 'text-neutral-700 dark:text-neutral-200' : 'text-neutral-400'}`}>{st.label}</span>
              </div>
            );
          })}
        </div>
      </div>
      {rejected && <p className="mt-2 text-xs text-rose-600 dark:text-rose-400 text-center font-medium">Claim was rejected by the HMO — fix the issue and resubmit.</p>}
    </div>
  );
};
