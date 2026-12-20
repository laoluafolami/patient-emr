import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from '../../components/motion';
import { ToastContainer, useToast } from '../../components/Toast';
import { apiMessage, billingService, formatDate, formatNaira, Invoice } from '../../services/emrService';
import { InvoiceBadge, Money, PaidMeter } from '../billing/ui';
import { InvoiceFlyout } from '../billing/InvoiceFlyout';

export const InvoicesPage: React.FC = () => {
  const { toasts, error: toastError, removeToast } = useToast();
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [activeId, setActiveId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await billingService.list({ limit: 100, offset: 0 });
      setInvoices(res.invoices);
      setTotal(res.total);
    } catch (err) {
      setInvoices([]);
      toastError(apiMessage(err, 'Could not load your invoices.'));
    } finally {
      setLoading(false);
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    load();
  }, [load]);

  const onChanged = useCallback((updated?: Invoice) => {
    if (updated) setInvoices((prev) => prev.map((i) => (i.id === updated.id ? updated : i)));
  }, []);

  const balanceDue = useMemo(
    () => invoices.filter((i) => i.status !== 'VOID').reduce((sum, i) => sum + i.balanceKobo, 0),
    [invoices]
  );
  const openCount = invoices.filter((i) => i.balanceKobo > 0 && i.status !== 'VOID').length;

  return (
    <div className="space-y-6">
      {/* Hero balance card */}
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
        className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-indigo-600 via-violet-600 to-fuchsia-600 text-white p-6 sm:p-8 shadow-elevation-3"
      >
        <div className="absolute -top-16 -right-10 w-56 h-56 rounded-full bg-white/10 blur-2xl" />
        <div className="absolute -bottom-20 left-1/4 w-48 h-48 rounded-full bg-fuchsia-300/20 blur-2xl" />
        <motion.div
          aria-hidden="true"
          className="absolute right-6 top-6 opacity-20"
          animate={{ y: [0, -8, 0], rotate: [0, 4, 0] }}
          transition={{ duration: 6, repeat: Infinity, ease: 'easeInOut' }}
        >
          <svg className="w-28 h-28" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
          </svg>
        </motion.div>
        <div className="relative">
          <p className="text-xs uppercase tracking-widest font-bold text-white/70">Billing</p>
          <h1 className="text-2xl sm:text-3xl font-bold font-headline mt-1">Your invoices</h1>
          <p className="text-sm text-white/80 mt-1">View what you owe and pay securely online.</p>
          <div className="mt-5 flex flex-wrap items-end gap-x-8 gap-y-3">
            <div>
              <p className="text-[11px] uppercase tracking-wider font-semibold text-white/70">Balance due</p>
              <motion.p
                key={balanceDue}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                className="text-3xl sm:text-4xl font-bold font-headline"
              >
                {formatNaira(balanceDue)}
              </motion.p>
            </div>
            <div className="pb-1">
              <p className="text-xs text-white/80">
                {loading ? 'Loading…' : openCount === 0 ? 'Nothing outstanding — you are all paid up.' : `${openCount} invoice${openCount === 1 ? '' : 's'} awaiting payment`}
              </p>
              {!loading && total > invoices.length && (
                <p className="text-[11px] text-white/70 mt-0.5">Showing the newest {invoices.length} of {total} invoices.</p>
              )}
            </div>
          </div>
        </div>
      </motion.div>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[0, 1].map((i) => (
            <div key={i} className="animate-pulse rounded-2xl border border-neutral-100 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-5 space-y-3">
              <div className="h-3 w-1/3 rounded bg-neutral-100 dark:bg-neutral-800" />
              <div className="h-5 w-1/2 rounded bg-neutral-100 dark:bg-neutral-800" />
              <div className="h-2 w-full rounded bg-neutral-100 dark:bg-neutral-800" />
            </div>
          ))}
        </div>
      ) : invoices.length === 0 ? (
        <motion.div
          initial={{ opacity: 0, scale: 0.98 }}
          animate={{ opacity: 1, scale: 1 }}
          className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 px-6 py-14 text-center"
        >
          <div className="mx-auto w-16 h-16 rounded-2xl bg-gradient-to-br from-emerald-400 to-teal-500 flex items-center justify-center text-white shadow-elevation-2 mb-4">
            <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
            </svg>
          </div>
          <h3 className="text-base font-bold text-neutral-900 dark:text-white">No invoices yet</h3>
          <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-1">When the clinic bills a visit, it will appear here for you to review and pay.</p>
        </motion.div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <AnimatePresence initial={false}>
            {invoices.map((inv, idx) => {
              const due = inv.balanceKobo > 0 && inv.status !== 'VOID';
              return (
                <motion.button
                  key={inv.id}
                  layout
                  initial={{ opacity: 0, y: 18 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.96 }}
                  transition={{ delay: Math.min(idx * 0.05, 0.3), duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
                  whileHover={{ y: -3 }}
                  onClick={() => setActiveId(inv.id)}
                  className="group text-left relative overflow-hidden rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-100 dark:border-neutral-800 p-5 shadow-elevation-1 hover:shadow-elevation-3 transition-shadow"
                >
                  <div className={`absolute top-0 left-0 right-0 h-1 bg-gradient-to-r ${due ? 'from-amber-400 to-orange-500' : 'from-emerald-400 to-teal-500'}`} />
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400">{inv.invoiceNumber}</p>
                      <p className="text-lg font-bold text-neutral-900 dark:text-white font-headline mt-0.5">
                        <Money kobo={inv.totalKobo} />
                      </p>
                      <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                        Issued {formatDate(inv.issuedAt)} · {inv.items.length} item{inv.items.length === 1 ? '' : 's'}
                      </p>
                    </div>
                    <InvoiceBadge status={inv.status} pulse={due} />
                  </div>
                  {inv.items.length > 0 && (
                    <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-3 truncate">
                      {inv.items.map((it) => it.description).join(' · ')}
                    </p>
                  )}
                  <div className="mt-4">
                    <PaidMeter paid={inv.amountPaidKobo} total={inv.totalKobo} />
                    <div className="flex items-center justify-between mt-1.5 text-xs">
                      <span className="text-neutral-500 dark:text-neutral-400">
                        Paid <Money kobo={inv.amountPaidKobo} />
                      </span>
                      <span className={`font-semibold ${due ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                        {inv.status === 'VOID' ? 'Voided' : due ? <>Due <Money kobo={inv.balanceKobo} /></> : 'Fully paid'}
                      </span>
                    </div>
                  </div>
                  {due && (
                    <span className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 dark:text-indigo-400 group-hover:gap-2 transition-all">
                      View &amp; pay <span aria-hidden="true">→</span>
                    </span>
                  )}
                </motion.button>
              );
            })}
          </AnimatePresence>
        </div>
      )}

      <InvoiceFlyout invoiceId={activeId} onClose={() => setActiveId(null)} onChanged={onChanged} canRequestLink />
      <ToastContainer toasts={toasts} onClose={removeToast} />
    </div>
  );
};
