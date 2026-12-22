import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from '../../components/motion';
import { StatCard } from '../../components/dashboard/StatCard';
import { ToastContainer, useToast } from '../../components/Toast';
import { PatientAvatar } from '../clinical/ui';
import {
  apiMessage,
  billingService,
  BillingSummary,
  formatNaira,
  Invoice,
  InvoiceStatus,
  relativeTime,
} from '../../services/emrService';
import { ClaimBadge, InvoiceBadge, METHOD_META, Money, PaidMeter } from './ui';
import { InvoiceFlyout } from './InvoiceFlyout';
import { NewInvoiceFlyout } from './NewInvoiceFlyout';

interface Props {
  /** Admin and Accounts get void + claim controls; front desk can only bill and record payments. */
  variant?: 'frontdesk' | 'admin' | 'accounts';
}

const STATUS_FILTERS: Array<{ value: InvoiceStatus | 'ALL'; label: string }> = [
  { value: 'ALL', label: 'All' },
  { value: 'ISSUED', label: 'Unpaid' },
  { value: 'PARTIALLY_PAID', label: 'Part-paid' },
  { value: 'PAID', label: 'Paid' },
  { value: 'VOID', label: 'Void' },
];

const PAGE_SIZE = 25;

const NairaIcon = (
  <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" className="w-5 h-5">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 4v16m12-16v16M6 9h12M6 14h12M6 4l12 16" />
  </svg>
);

export const FrontDeskBillingPage: React.FC<Props> = ({ variant = 'frontdesk' }) => {
  const isAdmin = variant !== 'frontdesk';
  const isAccounts = variant === 'accounts';
  const { toasts, error: toastError, removeToast } = useToast();
  const [summary, setSummary] = useState<BillingSummary | null>(null);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [status, setStatus] = useState<InvoiceStatus | 'ALL'>('ALL');
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [newOpen, setNewOpen] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const seq = useRef(0);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  const loadSummary = useCallback(async () => {
    try {
      setSummary(await billingService.summary());
    } catch (err) {
      // Summary is supporting info; the list below reports real load failures.
    }
  }, []);

  // First page: re-runs when the filter or debounced search changes.
  useEffect(() => {
    const mySeq = ++seq.current;
    setLoading(true);
    (async () => {
      try {
        const res = await billingService.list({
          status: status === 'ALL' ? undefined : status,
          search: debounced || undefined,
          limit: PAGE_SIZE,
          offset: 0,
        });
        if (mySeq !== seq.current) return;
        setInvoices(res.invoices);
        setTotal(res.total);
      } catch (err) {
        if (mySeq === seq.current) {
          setInvoices([]);
          setTotal(0);
          toastError(apiMessage(err, 'Could not load invoices.'));
        }
      } finally {
        if (mySeq === seq.current) setLoading(false);
      }
    })();
  }, [status, debounced]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const [sum, res] = await Promise.all([
        billingService.summary().catch(() => null),
        billingService.list({
          status: status === 'ALL' ? undefined : status,
          search: debounced || undefined,
          limit: Math.max(PAGE_SIZE, invoices.length),
          offset: 0,
        }),
      ]);
      if (sum) setSummary(sum);
      const mySeq = ++seq.current;
      if (mySeq === seq.current) {
        setInvoices(res.invoices);
        setTotal(res.total);
      }
    } catch (err) {
      toastError(apiMessage(err, 'Could not refresh.'));
    } finally {
      setRefreshing(false);
    }
  }, [status, debounced, invoices.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadMore = async () => {
    setLoadingMore(true);
    try {
      const res = await billingService.list({
        status: status === 'ALL' ? undefined : status,
        search: debounced || undefined,
        limit: PAGE_SIZE,
        offset: invoices.length,
      });
      setInvoices((prev) => {
        const seen = new Set(prev.map((i) => i.id));
        return [...prev, ...res.invoices.filter((i) => !seen.has(i.id))];
      });
      setTotal(res.total);
    } catch (err) {
      toastError(apiMessage(err, 'Could not load more invoices.'));
    } finally {
      setLoadingMore(false);
    }
  };

  // Replace one invoice in place after a payment/claim/void, and refresh the stats.
  const onInvoiceChanged = useCallback(
    (updated?: Invoice) => {
      if (updated) {
        setInvoices((prev) => prev.map((i) => (i.id === updated.id ? updated : i)));
      }
      loadSummary();
    },
    [loadSummary]
  );

  const onCreated = (invoice: Invoice) => {
    setNewOpen(false);
    onInvoiceChanged(invoice);
    setActiveId(invoice.id);
  };

  const stats = useMemo(() => {
    const s = summary;
    return [
      {
        title: 'Outstanding',
        value: formatNaira(s?.outstandingKobo),
        subtitle: s ? `${s.openInvoiceCount} open invoice${s.openInvoiceCount === 1 ? '' : 's'}` : ' ',
        gradient: 'from-amber-400 to-orange-500',
        icon: NairaIcon,
      },
      {
        title: 'Collected today',
        value: formatNaira(s?.todayCollectedKobo),
        subtitle: s ? `${s.todayPaymentCount} payment${s.todayPaymentCount === 1 ? '' : 's'} today` : ' ',
        gradient: 'from-emerald-400 to-teal-500',
        icon: NairaIcon,
      },
      {
        title: 'Invoiced (total)',
        value: formatNaira(s?.totalInvoicedKobo),
        subtitle: s ? `${s.unpaidInvoiceCount} awaiting any payment` : ' ',
        gradient: 'from-sky-400 to-indigo-500',
        icon: NairaIcon,
      },
      {
        title: 'HMO claims',
        value: s ? `${s.hmoClaimsPending} pending` : '—',
        subtitle: s ? `${s.hmoApprovedPendingSettlement} approved · ${formatNaira(s.hmoApprovedAmountKobo)} to settle` : ' ',
        gradient: 'from-violet-400 to-fuchsia-500',
        icon: NairaIcon,
      },
    ];
  }, [summary]);

  return (
    <div className="space-y-6">
      {isAccounts && (
        <motion.div
          initial={{ opacity: 0, y: -14, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
          className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-emerald-600 via-teal-500 to-cyan-500 p-6 text-white shadow-elevation-2"
        >
          <motion.div
            aria-hidden
            className="absolute -right-10 -top-16 w-56 h-56 rounded-full bg-white/15 blur-2xl"
            animate={{ scale: [1, 1.25, 1], opacity: [0.5, 0.9, 0.5] }}
            transition={{ duration: 7, repeat: Infinity, ease: 'easeInOut' }}
          />
          <motion.div
            aria-hidden
            className="absolute right-28 -bottom-20 w-44 h-44 rounded-full bg-emerald-200/25 blur-2xl"
            animate={{ scale: [1.2, 1, 1.2], opacity: [0.6, 1, 0.6] }}
            transition={{ duration: 9, repeat: Infinity, ease: 'easeInOut' }}
          />
          <div className="relative flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-[11px] uppercase tracking-[0.22em] text-emerald-50/85 font-semibold">Accounts &amp; Finance</p>
              <h2 className="text-xl sm:text-2xl font-bold font-headline mt-1">Clinic revenue at a glance</h2>
              <p className="text-sm text-emerald-50/90 mt-1">Invoices, payments and HMO claim approvals in one place.</p>
            </div>
            <motion.div
              aria-hidden
              animate={{ y: [0, -4, 0] }}
              transition={{ duration: 3.5, repeat: Infinity, ease: 'easeInOut' }}
              className="w-14 h-14 rounded-2xl bg-white/15 backdrop-blur flex items-center justify-center ring-1 ring-white/25"
            >
              <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" className="w-7 h-7">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z" />
              </svg>
            </motion.div>
          </div>
        </motion.div>
      )}

      {/* Header */}
      <motion.div
        initial={{ opacity: 0, y: -10 }}
        animate={{ opacity: 1, y: 0 }}
        className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4"
      >
        <div>
          <h1 className="text-2xl font-bold font-headline text-neutral-900 dark:text-white">{isAccounts ? 'Accounts & Billing' : 'Billing & Payments'}</h1>
          <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-1">
            {isAccounts
              ? 'Own every invoice, payment and HMO claim across the clinic.'
              : isAdmin
                ? 'Every invoice, payment and HMO claim at a glance.'
                : 'Create invoices, take payments and track balances.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <motion.button
            whileTap={{ scale: 0.96 }}
            onClick={refresh}
            disabled={refreshing}
            className="px-4 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 text-sm font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 disabled:opacity-60 inline-flex items-center gap-2"
          >
            <svg className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
            Refresh
          </motion.button>
          <motion.button
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.97 }}
            onClick={() => setNewOpen(true)}
            className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 text-white text-sm font-semibold shadow-elevation-2 inline-flex items-center gap-2"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
            </svg>
            New invoice
          </motion.button>
        </div>
      </motion.div>

      {/* Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {stats.map((s, i) => (
          <motion.div
            key={s.title}
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.06 * i, duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
          >
            <StatCard title={s.title} value={s.value} subtitle={s.subtitle} gradient={s.gradient} icon={s.icon} />
          </motion.div>
        ))}
      </div>

      {/* Filters */}
      <div className="flex flex-col md:flex-row md:items-center gap-3">
        <div className="flex items-center gap-1.5 flex-wrap">
          {STATUS_FILTERS.map((f) => {
            const active = status === f.value;
            return (
              <button
                key={f.value}
                onClick={() => setStatus(f.value)}
                className={`relative px-3.5 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                  active ? 'text-white' : 'text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="invoice-status-pill"
                    className="absolute inset-0 rounded-full bg-gradient-to-r from-indigo-600 to-violet-600 shadow"
                    transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                  />
                )}
                <span className="relative">{f.label}</span>
              </button>
            );
          })}
        </div>
        <div className="relative md:ml-auto md:w-72">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search patient or invoice no…"
            className="w-full pl-9 pr-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-sm text-neutral-800 dark:text-neutral-100 placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
          />
          <svg className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-4.35-4.35M17 11a6 6 0 11-12 0 6 6 0 0112 0z" />
          </svg>
        </div>
      </div>

      {/* Invoice list */}
      <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 shadow-elevation-1 overflow-hidden">
        <div className="hidden md:grid grid-cols-12 gap-4 px-5 py-3 text-[11px] font-bold uppercase tracking-wider text-neutral-400 dark:text-neutral-500 border-b border-neutral-100 dark:border-neutral-800">
          <span className="col-span-4">Patient / Invoice</span>
          <span className="col-span-2">Status</span>
          <span className="col-span-3">Payment progress</span>
          <span className="col-span-2 text-right">Total</span>
          <span className="col-span-1 text-right">Due</span>
        </div>

        {loading ? (
          <div className="divide-y divide-neutral-50 dark:divide-neutral-800">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="px-5 py-4 flex items-center gap-4 animate-pulse">
                <div className="w-10 h-10 rounded-xl bg-neutral-100 dark:bg-neutral-800" />
                <div className="flex-1 space-y-2">
                  <div className="h-3 w-1/3 rounded bg-neutral-100 dark:bg-neutral-800" />
                  <div className="h-2.5 w-1/5 rounded bg-neutral-100 dark:bg-neutral-800" />
                </div>
                <div className="h-3 w-16 rounded bg-neutral-100 dark:bg-neutral-800" />
              </div>
            ))}
          </div>
        ) : invoices.length === 0 ? (
          <motion.div initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} className="px-6 py-14 text-center">
            <div className="mx-auto w-16 h-16 rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-500 flex items-center justify-center text-white shadow-elevation-2 mb-4">
              <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
              </svg>
            </div>
            <h3 className="text-base font-bold text-neutral-900 dark:text-white">{debounced || status !== 'ALL' ? 'No invoices match these filters' : 'No invoices yet'}</h3>
            <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-1">
              {debounced || status !== 'ALL' ? 'Try a different search or status.' : 'Create the first invoice to start collecting payments.'}
            </p>
            {(debounced || status !== 'ALL') && (
              <button
                onClick={() => {
                  setSearch('');
                  setStatus('ALL');
                }}
                className="mt-4 text-sm font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
              >
                Clear filters
              </button>
            )}
          </motion.div>
        ) : (
          <motion.ul layout className="divide-y divide-neutral-50 dark:divide-neutral-800">
            <AnimatePresence initial={false}>
              {invoices.map((inv, idx) => (
                <motion.li
                  key={inv.id}
                  layout
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, x: -24 }}
                  transition={{ delay: Math.min(idx * 0.03, 0.3), duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
                >
                  <button
                    onClick={() => setActiveId(inv.id)}
                    className="w-full text-left px-5 py-4 hover:bg-indigo-50/40 dark:hover:bg-indigo-950/20 transition-colors grid grid-cols-2 md:grid-cols-12 gap-3 md:gap-4 items-center"
                  >
                    <span className="col-span-2 md:col-span-4 flex items-center gap-3 min-w-0">
                      <PatientAvatar first={inv.patient.name.split(' ')[0]} last={inv.patient.name.split(' ').slice(1).join(' ')} size="md" tone="from-indigo-400 to-violet-400" />
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold text-neutral-900 dark:text-white truncate">{inv.patient.name}</span>
                        <span className="block text-xs text-neutral-500 dark:text-neutral-400 truncate">
                          {inv.invoiceNumber}
                          {inv.patient.patientId ? ` · ${inv.patient.patientId}` : ''}
                          {inv.isHmo && inv.hmoProvider ? ` · ${inv.hmoProvider}` : ''}
                        </span>
                        <span className="md:hidden block text-[11px] text-neutral-400 mt-0.5">{relativeTime(inv.issuedAt)}</span>
                      </span>
                    </span>
                    <span className="md:col-span-2 flex items-center gap-1.5 flex-wrap">
                      <InvoiceBadge status={inv.status} pulse={inv.status === 'ISSUED' || inv.status === 'PARTIALLY_PAID'} />
                      {inv.isHmo && <ClaimBadge status={inv.claimStatus} />}
                    </span>
                    <span className="hidden md:block md:col-span-3">
                      <PaidMeter paid={inv.amountPaidKobo} total={inv.totalKobo} />
                      <span className="block text-[11px] text-neutral-400 dark:text-neutral-500 mt-1">
                        {formatNaira(inv.amountPaidKobo)} of {formatNaira(inv.totalKobo)}
                      </span>
                    </span>
                    <span className="md:col-span-2 md:text-right text-sm font-semibold text-neutral-800 dark:text-neutral-100">
                      <Money kobo={inv.totalKobo} />
                    </span>
                    <span
                      className={`md:col-span-1 md:text-right text-sm font-bold ${
                        inv.balanceKobo > 0 && inv.status !== 'VOID' ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      <Money kobo={inv.balanceKobo} />
                    </span>
                  </button>
                </motion.li>
              ))}
            </AnimatePresence>
          </motion.ul>
        )}

        {!loading && invoices.length > 0 && invoices.length < total && (
          <div className="px-5 py-4 border-t border-neutral-100 dark:border-neutral-800 text-center">
            <button
              onClick={loadMore}
              disabled={loadingMore}
              className="px-5 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 text-sm font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 disabled:opacity-60"
            >
              {loadingMore ? 'Loading…' : `Load more (${total - invoices.length} remaining)`}
            </button>
          </div>
        )}
      </div>

      {/* Recent payments */}
      {summary && summary.recentPayments.length > 0 && (
        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 }} className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 shadow-elevation-1 p-5">
          <h3 className="text-sm font-bold text-neutral-900 dark:text-white mb-4">Recent payments</h3>
          <ul className="space-y-2.5">
            {summary.recentPayments.slice(0, 6).map((p, i) => {
              const meta = METHOD_META[p.method] || METHOD_META.CASH;
              return (
                <motion.li
                  key={p.id}
                  initial={{ opacity: 0, x: -12 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: 0.04 * i }}
                  className="flex items-center gap-3 text-sm"
                >
                  <span className={`w-9 h-9 rounded-xl bg-gradient-to-br ${meta.gradient} text-white flex items-center justify-center flex-shrink-0 shadow-sm`}>
                    <span aria-hidden="true">{meta.icon}</span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium text-neutral-800 dark:text-neutral-100 truncate">
                      {p.patientName} <span className="text-neutral-400 font-normal">· {p.invoiceNumber}</span>
                    </span>
                    <span className="block text-xs text-neutral-500 dark:text-neutral-400">
                      {meta.label} · {relativeTime(p.receivedAt)}
                    </span>
                  </span>
                  <Money kobo={p.amountKobo} className="font-semibold text-emerald-600 dark:text-emerald-400" />
                </motion.li>
              );
            })}
          </ul>
        </motion.div>
      )}

      {/* Flyouts */}
      <InvoiceFlyout
        invoiceId={activeId}
        onClose={() => setActiveId(null)}
        onChanged={onInvoiceChanged}
        canVoid={isAdmin}
        canManageClaim={isAdmin}
        canSettleClaim={isAdmin}
        canRequestLink
      />
      <NewInvoiceFlyout open={newOpen} onClose={() => setNewOpen(false)} onCreated={onCreated} />

      <ToastContainer toasts={toasts} onClose={removeToast} />
    </div>
  );
};
