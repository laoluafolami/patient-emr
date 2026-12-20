import React, { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from '../../components/motion';
import { StatCard } from '../../components/dashboard/StatCard';
import { ToastContainer, useToast } from '../../components/Toast';
import { PatientAvatar } from '../clinical/ui';
import {
  apiMessage,
  billingService,
  BillingSummary,
  ClaimStatus,
  formatNaira,
  Invoice,
} from '../../services/emrService';
import { ClaimBadge, ClaimPipeline, InvoiceBadge, Money } from '../billing/ui';
import { InvoiceFlyout } from '../billing/InvoiceFlyout';

const TABS: Array<{ value: ClaimStatus; label: string }> = [
  { value: 'PENDING', label: 'Pending' },
  { value: 'SUBMITTED', label: 'Submitted' },
  { value: 'APPROVED', label: 'Approved' },
  { value: 'REJECTED', label: 'Rejected' },
  { value: 'SETTLED', label: 'Settled' },
];

const ShieldIcon = (
  <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" className="w-5 h-5">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
  </svg>
);

export const AdminClaimsPage: React.FC = () => {
  const { toasts, error: toastError, removeToast } = useToast();
  const [summary, setSummary] = useState<BillingSummary | null>(null);
  const [status, setStatus] = useState<ClaimStatus>('SUBMITTED');
  const [claims, setClaims] = useState<Invoice[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [activeId, setActiveId] = useState<string | null>(null);

  const loadSummary = useCallback(async () => {
    try {
      setSummary(await billingService.summary());
    } catch {
      /* supporting info only */
    }
  }, []);

  const loadClaims = useCallback(async (s: ClaimStatus) => {
    setLoading(true);
    try {
      const res = await billingService.claims({ status: s, limit: 100, offset: 0 });
      setClaims(res.claims);
      setTotal(res.total);
    } catch (err) {
      setClaims([]);
      setTotal(0);
      toastError(apiMessage(err, 'Could not load HMO claims.'));
    } finally {
      setLoading(false);
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    loadClaims(status);
  }, [status, loadClaims]);

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  const onInvoiceChanged = useCallback(
    (updated?: Invoice) => {
      if (!updated) return;
      if (updated.claimStatus === status) {
        setClaims((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      } else {
        // The claim moved to another stage — drop it from this tab.
        setClaims((prev) => prev.filter((c) => c.id !== updated.id));
        setTotal((t) => Math.max(t - 1, 0));
      }
      loadSummary();
    },
    [status, loadSummary]
  );

  return (
    <div className="space-y-6">
      <motion.div initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }}>
        <h1 className="text-2xl font-bold font-headline text-neutral-900 dark:text-white">HMO Claims</h1>
        <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-1">
          Track each HMO claim from pending to settled. Approved claims are settled here once the HMO pays.
        </p>
      </motion.div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {[
          { title: 'Awaiting submission', value: summary ? `${summary.hmoClaimsPending}` : '—', subtitle: 'Pending HMO invoices', gradient: 'from-amber-400 to-orange-500' },
          { title: 'Approved, to settle', value: summary ? `${summary.hmoApprovedPendingSettlement}` : '—', subtitle: 'HMO has approved payment', gradient: 'from-sky-400 to-indigo-500' },
          { title: 'Approved amount', value: formatNaira(summary?.hmoApprovedAmountKobo), subtitle: 'Awaiting settlement', gradient: 'from-emerald-400 to-teal-500' },
        ].map((s, i) => (
          <motion.div key={s.title} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.07 * i, duration: 0.4 }}>
            <StatCard title={s.title} value={s.value} subtitle={s.subtitle} gradient={s.gradient} icon={ShieldIcon} />
          </motion.div>
        ))}
      </div>

      <div className="flex items-center gap-1.5 flex-wrap">
        {TABS.map((t) => {
          const active = t.value === status;
          return (
            <button
              key={t.value}
              onClick={() => setStatus(t.value)}
              className={`relative px-4 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                active ? 'text-white' : 'text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="claim-status-pill"
                  className="absolute inset-0 rounded-full bg-gradient-to-r from-amber-500 to-orange-500 shadow"
                  transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                />
              )}
              <span className="relative">
                {t.label}s{active && !loading ? ` · ${total}` : ''}
              </span>
            </button>
          );
        })}
      </div>

      <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 shadow-elevation-1 overflow-hidden">
        {loading ? (
          <div className="p-5 space-y-4">
            {[0, 1, 2].map((i) => (
              <div key={i} className="animate-pulse flex items-center gap-4">
                <div className="w-10 h-10 rounded-xl bg-neutral-100 dark:bg-neutral-800" />
                <div className="flex-1 space-y-2">
                  <div className="h-3 w-1/3 rounded bg-neutral-100 dark:bg-neutral-800" />
                  <div className="h-2.5 w-1/2 rounded bg-neutral-100 dark:bg-neutral-800" />
                </div>
              </div>
            ))}
          </div>
        ) : claims.length === 0 ? (
          <motion.div initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} className="px-6 py-14 text-center">
            <div className="mx-auto w-16 h-16 rounded-2xl bg-gradient-to-br from-amber-400 to-orange-500 flex items-center justify-center text-white shadow-elevation-2 mb-4">
              <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
              </svg>
            </div>
            <h3 className="text-base font-bold text-neutral-900 dark:text-white">No {TABS.find((t) => t.value === status)?.label.toLowerCase()} claims</h3>
            <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-1">
              HMO invoices created at the front desk appear here for submission and settlement.
            </p>
          </motion.div>
        ) : (
          <ul className="divide-y divide-neutral-50 dark:divide-neutral-800">
            <AnimatePresence initial={false}>
              {claims.map((c, idx) => (
                <motion.li
                  key={c.id}
                  layout
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, x: 28, height: 0 }}
                  transition={{ delay: Math.min(idx * 0.03, 0.25), duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
                  className="overflow-hidden"
                >
                  <button onClick={() => setActiveId(c.id)} className="w-full text-left px-5 py-4 hover:bg-amber-50/40 dark:hover:bg-amber-950/10 transition-colors">
                    <div className="flex items-start gap-3 flex-wrap">
                      <PatientAvatar first={c.patient.name.split(' ')[0]} last={c.patient.name.split(' ').slice(1).join(' ')} size="md" tone="from-amber-400 to-orange-400" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-semibold text-neutral-900 dark:text-white">{c.patient.name}</span>
                          <span className="text-xs text-neutral-500 dark:text-neutral-400">{c.invoiceNumber}</span>
                          <InvoiceBadge status={c.status} />
                          <ClaimBadge status={c.claimStatus} />
                        </div>
                        <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                          {c.hmoProvider || c.patient.hmoProvider || 'HMO'}
                          {c.claimNumber ? ` · claim ${c.claimNumber}` : ''}
                          {c.hmoMemberId ? ` · member ${c.hmoMemberId}` : ''}
                        </p>
                        <div className="mt-3 max-w-md">
                          <ClaimPipeline status={c.claimStatus} />
                        </div>
                      </div>
                      <div className="text-right flex-shrink-0">
                        <Money kobo={c.totalKobo} className="block text-sm font-bold text-neutral-900 dark:text-white" />
                        {c.claimApprovedAmountKobo !== null && (
                          <span className="block text-[11px] text-neutral-500 dark:text-neutral-400">
                            approved <Money kobo={c.claimApprovedAmountKobo} />
                          </span>
                        )}
                        <span className="block text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 mt-1">Review →</span>
                      </div>
                    </div>
                  </button>
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
        )}
        {!loading && claims.length > 0 && total > claims.length && (
          <p className="px-5 py-3 text-xs text-neutral-500 dark:text-neutral-400 border-t border-neutral-100 dark:border-neutral-800">
            Showing the newest {claims.length} of {total}. Filter by stage to narrow the list.
          </p>
        )}
      </div>

      <InvoiceFlyout
        invoiceId={activeId}
        onClose={() => setActiveId(null)}
        onChanged={onInvoiceChanged}
        canVoid
        canManageClaim
        canSettleClaim
      />
      <ToastContainer toasts={toasts} onClose={removeToast} />
    </div>
  );
};
