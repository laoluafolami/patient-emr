import React, { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { ToastContainer, useToast } from '../../components/Toast';
import { EmptyState } from '../../components/dashboard/EmptyState';
import { AmbientOrbs, ErrorPanel, MotionCard, PageTransition, PageLoader, fadeUp, staggerContainer } from '../../components/motion';
import { useLiveData } from '../../hooks/useLiveData';
import { DISPENSE_STATUS_LABEL, DispenseStatus, formatDate, PharmacyDispense, pharmacyService } from '../../services/emrService';
import { PatientAvatar, StatusPill, inputCls, whenTime } from '../clinical/ui';
import { DispenseFlyout } from './DispenseFlyout';

type StatusFilter = 'all' | DispenseStatus;

const FILTERS: Array<{ key: StatusFilter; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'DISPENSED', label: 'Dispensed' },
  { key: 'PARTIAL', label: 'Partly dispensed' },
  { key: 'PENDING', label: 'Awaiting' },
  { key: 'CANCELLED', label: 'Cancelled' },
];

export const PharmacyDispensesPage: React.FC = () => {
  const { toasts, success, error: toastError, removeToast } = useToast();
  const [status, setStatus] = useState<StatusFilter>('all');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const { data: dispenses, loading, error, refresh } = useLiveData<PharmacyDispense[]>(
    () => pharmacyService.dispenses({ status: status === 'all' ? undefined : status, limit: 100 }),
    [status],
    20000
  );

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = dispenses || [];
    if (!q) return list;
    return list.filter((d) =>
      [d.patient?.name, d.patient?.patientId, d.patient?.hmoProvider, d.medication.name, d.doctor, d.payment.invoiceNumber]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [dispenses, search]);

  const summary = useMemo(() => {
    const list = dispenses || [];
    return {
      units: list.reduce((s, d) => s + d.quantityDispensed, 0),
      complete: list.filter((d) => d.status === 'DISPENSED').length,
      partial: list.filter((d) => d.status === 'PARTIAL').length,
    };
  }, [dispenses]);

  return (
    <PageTransition>
      <ToastContainer toasts={toasts} onClose={removeToast} />
      <div className="space-y-6">
        <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-slate-800 via-teal-700 to-emerald-600 text-white p-6 sm:p-7 shadow-elevation-3">
          <AmbientOrbs />
          <div className="relative">
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-white/70">Pharmacy</p>
            <h1 className="text-2xl sm:text-3xl font-bold font-headline mt-1">Dispensing history</h1>
            <p className="text-sm text-white/80 mt-1 max-w-xl">
              Every handout, batch by batch — what left the shelf, for whom, and against which invoice or HMO claim.
            </p>
            <div className="mt-4 flex flex-wrap gap-2 text-xs">
              <span className="px-3 py-1.5 rounded-full bg-white/15 font-semibold">{summary.units} units handed out</span>
              <span className="px-3 py-1.5 rounded-full bg-white/15 font-semibold">{summary.complete} fully dispensed</span>
              <span className="px-3 py-1.5 rounded-full bg-white/15 font-semibold">{summary.partial} partly dispensed</span>
            </div>
          </div>
        </div>

        {error && <ErrorPanel message={error} onRetry={() => void refresh(true)} />}

        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex flex-wrap rounded-xl bg-neutral-100 dark:bg-neutral-800 p-1">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                onClick={() => setStatus(f.key)}
                className={`relative px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  status === f.key ? 'text-white' : 'text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200'
                }`}
              >
                {status === f.key && (
                  <motion.span layoutId="pharmacy-dispense-filter" className="absolute inset-0 rounded-lg bg-gradient-to-r from-teal-500 to-emerald-500" transition={{ type: 'spring', stiffness: 400, damping: 32 }} />
                )}
                <span className="relative">{f.label}</span>
              </button>
            ))}
          </div>
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search patient, drug or invoice…" className={`${inputCls} sm:w-64`} />
          <button onClick={() => void refresh(true)} className="ml-auto px-3.5 py-2 rounded-xl text-xs font-semibold text-neutral-600 dark:text-neutral-300 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-colors">
            Refresh
          </button>
        </div>

        {loading && !dispenses ? (
          <PageLoader label="Loading dispensing history…" />
        ) : visible.length === 0 ? (
          <EmptyState icon="🗂️" title="No dispense records" description="Dispensed prescriptions appear here with the batch numbers used and the payment or HMO claim behind them." />
        ) : (
          <motion.div variants={staggerContainer} initial="hidden" animate="show" className="space-y-2.5">
            {visible.map((d) => {
              const p = d.payment;
              return (
                <MotionCard
                  key={d.id}
                  onClick={() => setSelectedId(d.id)}
                  className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-100 dark:border-neutral-800 p-4 shadow-elevation-1 hover:shadow-elevation-2 hover:border-teal-200 dark:hover:border-teal-800/60 transition-colors cursor-pointer"
                >
                  <div className="flex flex-wrap items-center gap-4">
                    <PatientAvatar first={d.patient?.name?.split(' ')[0]} last={d.patient?.name?.split(' ').slice(1).join(' ')} tone="from-teal-500 to-emerald-400" />
                    <div className="flex-1 min-w-[180px]">
                      <p className="font-bold text-neutral-900 dark:text-white truncate">
                        {d.patient?.name || 'Patient'} <span className="text-xs font-semibold text-neutral-400">{d.patient?.patientId || ''}</span>
                      </p>
                      <p className="text-sm text-neutral-700 dark:text-neutral-200 truncate">
                        {d.medication.name} · {d.medication.dosage || 'As directed'} · {d.quantityDispensed}/{d.quantity} unit(s)
                      </p>
                      <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
                        {[d.dispensedAt ? `${formatDate(d.dispensedAt)} · ${whenTime(d.dispensedAt)}` : `sent ${whenTime(d.createdAt)}`, p.invoiceNumber ? `Invoice ${p.invoiceNumber}` : null, p.isHmo ? `${d.patient?.hmoProvider || 'HMO'} claim${p.claimStatus ? ` (${p.claimStatus.replace(/_/g, ' ').toLowerCase()})` : ''}` : p.invoiceStatus ? p.invoiceStatus.replace(/_/g, ' ').toLowerCase() : null]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0">
                      {p.isHmo && <span className="px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800/60 text-[11px] font-semibold">HMO</span>}
                      <StatusPill status={d.status} label={DISPENSE_STATUS_LABEL[d.status]} />
                    </div>
                  </div>
                </MotionCard>
              );
            })}
          </motion.div>
        )}
      </div>

      <DispenseFlyout
        dispenseId={selectedId}
        onClose={() => setSelectedId(null)}
        onChanged={() => void refresh(true)}
        onToast={(kind, message) => (kind === 'success' ? success(message) : toastError(message))}
      />
    </PageTransition>
  );
};
