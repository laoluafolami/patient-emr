import React, { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { ToastContainer, useToast } from '../../components/Toast';
import { EmptyState } from '../../components/dashboard/EmptyState';
import { AmbientOrbs, AnimatedNumber, ErrorPanel, MotionCard, PageTransition, PageLoader, staggerContainer, fadeUp } from '../../components/motion';
import { useLiveData } from '../../hooks/useLiveData';
import { DISPENSE_STATUS_LABEL, PharmacyDispense, pharmacyService } from '../../services/emrService';
import { PatientAvatar, StatusPill, inputCls, whenTime } from '../clinical/ui';
import { DispenseFlyout } from './DispenseFlyout';

type GateFilter = 'all' | 'ready' | 'blocked';
type PayTone = 'ready' | 'hmo' | 'blocked';

/** What the pharmacist needs to know at a glance before touching any medication. */
const paymentBadge = (d: PharmacyDispense): { tone: PayTone; label: string; hint: string } => {
  const p = d.payment;
  if (p.cleared) {
    return p.isHmo
      ? { tone: 'hmo', label: 'HMO approved', hint: `No pocket payment${p.invoiceNumber ? ` · ${p.invoiceNumber}` : ''}` }
      : { tone: 'ready', label: 'Paid', hint: `Cleared${p.invoiceNumber ? ` · ${p.invoiceNumber}` : ''}` };
  }
  return {
    tone: 'blocked',
    label: p.isHmo ? 'Awaiting HMO approval' : 'Awaiting payment',
    hint: p.invoiceNumber ? `Invoice ${p.invoiceNumber}` : p.reason || 'Collect payment first',
  };
};

const BADGE_TONE: Record<PayTone, string> = {
  ready: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60',
  hmo: 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800/60',
  blocked: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/60',
};

export const PharmacyQueuePage: React.FC = () => {
  const { toasts, success, error: toastError, removeToast } = useToast();
  const { data: dispenses, loading, error, lastUpdated, refresh } = useLiveData<PharmacyDispense[]>(() => pharmacyService.queue(), [], 12000);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filter, setFilter] = useState<GateFilter>('all');
  const [search, setSearch] = useState('');

  const list = useMemo(() => dispenses || [], [dispenses]);
  const stats = useMemo(() => {
    const ready = list.filter((d) => d.payment.cleared).length;
    return {
      waiting: list.length,
      ready,
      hmo: list.filter((d) => d.payment.cleared && d.payment.isHmo).length,
      blocked: list.length - ready,
    };
  }, [list]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return list
      .filter((d) => (filter === 'all' ? true : filter === 'ready' ? d.payment.cleared : !d.payment.cleared))
      .filter((d) => {
        if (!q) return true;
        const hay = [d.patient?.name, d.patient?.patientId, d.patient?.hmoProvider, d.medication.name, d.doctor]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      })
      .sort((a, b) => Number(b.payment.cleared) - Number(a.payment.cleared) || new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  }, [list, filter, search]);

  const STATS: Array<{ key: string; label: string; value: number; tone: string; icon: string }> = [
    { key: 'waiting', label: 'In queue', value: stats.waiting, tone: 'from-teal-500 to-emerald-500', icon: '💊' },
    { key: 'ready', label: 'Ready to dispense', value: stats.ready, tone: 'from-emerald-500 to-lime-500', icon: '✅' },
    { key: 'hmo', label: 'HMO approved', value: stats.hmo, tone: 'from-sky-500 to-cyan-500', icon: '🛡️' },
    { key: 'blocked', label: 'Awaiting payment', value: stats.blocked, tone: 'from-amber-500 to-orange-500', icon: '🔒' },
  ];

  return (
    <PageTransition>
      <ToastContainer toasts={toasts} onClose={removeToast} />
      <div className="space-y-6">
        <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-teal-600 via-emerald-500 to-cyan-500 text-white p-6 sm:p-7 shadow-elevation-3">
          <AmbientOrbs />
          <div className="relative flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-white/70">Pharmacy</p>
              <h1 className="text-2xl sm:text-3xl font-bold font-headline mt-1">Dispensing queue</h1>
              <p className="text-sm text-white/80 mt-1 max-w-xl">
                Prescriptions arrive here the moment a doctor sends them. Hand over medication only once the invoice is paid — or, for HMO members, once the claim is approved.
              </p>
            </div>
            <div className="flex items-center gap-2 text-xs text-white/80">
              <motion.span
                className="w-2 h-2 rounded-full bg-white"
                animate={{ opacity: [1, 0.25, 1] }}
                transition={{ duration: 1.6, repeat: Infinity }}
              />
              {lastUpdated ? `Live · updated ${whenTime(lastUpdated.toISOString())}` : 'Live'}
            </div>
          </div>
        </div>

        {error && <ErrorPanel message={error} onRetry={() => void refresh(true)} />}

        <motion.div variants={staggerContainer} initial="hidden" animate="show" className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {STATS.map((s) => (
            <motion.div key={s.key} variants={fadeUp} className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-100 dark:border-neutral-800 p-4 shadow-elevation-1">
              <div className="flex items-center gap-3">
                <div className={`w-11 h-11 rounded-2xl bg-gradient-to-br ${s.tone} text-white flex items-center justify-center text-lg shadow-elevation-1`}>
                  {s.icon}
                </div>
                <div>
                  <p className="text-[11px] uppercase tracking-wide font-semibold text-neutral-400">{s.label}</p>
                  <AnimatedNumber value={s.value} className="text-2xl font-bold text-neutral-900 dark:text-white tabular-nums" />
                </div>
              </div>
            </motion.div>
          ))}
        </motion.div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex rounded-xl bg-neutral-100 dark:bg-neutral-800 p-1">
            {(
              [
                { key: 'all', label: 'All' },
                { key: 'ready', label: 'Cleared' },
                { key: 'blocked', label: 'Blocked' },
              ] as Array<{ key: GateFilter; label: string }>
            ).map((f) => (
              <button
                key={f.key}
                onClick={() => setFilter(f.key)}
                className={`relative px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  filter === f.key ? 'text-white' : 'text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200'
                }`}
              >
                {filter === f.key && (
                  <motion.span layoutId="pharmacy-queue-filter" className="absolute inset-0 rounded-lg bg-gradient-to-r from-teal-500 to-emerald-500" transition={{ type: 'spring', stiffness: 400, damping: 32 }} />
                )}
                <span className="relative">{f.label}</span>
              </button>
            ))}
          </div>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search patient, drug or doctor…"
            className={`${inputCls} sm:w-72`}
          />
          <button
            onClick={() => void refresh(true)}
            className="ml-auto px-3.5 py-2 rounded-xl text-xs font-semibold text-neutral-600 dark:text-neutral-300 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-colors"
          >
            Refresh
          </button>
        </div>

        {loading && !dispenses ? (
          <PageLoader label="Loading the dispensing queue…" />
        ) : visible.length === 0 ? (
          <EmptyState
            icon="💊"
            title={list.length === 0 ? 'Nothing to dispense' : 'No prescriptions match this view'}
            description={list.length === 0 ? 'When a doctor prescribes from the formulary and sends it to the pharmacy, it shows up here.' : 'Try another filter or clear the search.'}
          />
        ) : (
          <motion.div variants={staggerContainer} initial="hidden" animate="show" className="grid md:grid-cols-2 gap-3">
            {visible.map((d) => {
              const badge = paymentBadge(d);
              const outOfStock = d.stockOnHand != null && d.stockOnHand <= 0;
              const shortStock = d.stockOnHand != null && d.stockOnHand > 0 && d.stockOnHand < d.remaining;
              return (
                <MotionCard
                  key={d.id}
                  onClick={() => setSelectedId(d.id)}
                  className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-100 dark:border-neutral-800 p-4 shadow-elevation-1 hover:shadow-elevation-2 hover:border-teal-200 dark:hover:border-teal-800/60 transition-colors cursor-pointer"
                >
                  <div className="flex items-start gap-3">
                    <PatientAvatar
                      first={d.patient?.name?.split(' ')[0]}
                      last={d.patient?.name?.split(' ').slice(1).join(' ')}
                      tone="from-teal-500 to-emerald-400"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="font-bold text-neutral-900 dark:text-white truncate">{d.patient?.name || 'Patient'}</p>
                        {d.patient?.patientId && <span className="text-[11px] font-semibold text-neutral-400 flex-shrink-0">{d.patient.patientId}</span>}
                      </div>
                      <p className="text-sm text-neutral-700 dark:text-neutral-200 truncate mt-0.5">
                        {d.medication.name} <span className="text-neutral-400">·</span> {d.medication.dosage || 'As directed'}
                      </p>
                      <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
                        {[d.medication.frequency, `${d.quantityDispensed}/${d.quantity} handed out`, `Dr. ${d.doctor || '—'}`].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-1.5 flex-shrink-0">
                      <StatusPill status={d.status} label={DISPENSE_STATUS_LABEL[d.status]} pulse={d.payment.cleared} />
                      <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${BADGE_TONE[badge.tone]}`}>
                        {badge.tone === 'blocked' ? '🔒' : badge.tone === 'hmo' ? '🛡️' : '✓'} {badge.label}
                      </span>
                    </div>
                  </div>
                  <div className="mt-3 pt-3 border-t border-neutral-100 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-neutral-500 dark:text-neutral-400">
                      {badge.hint} · sent {whenTime(d.createdAt)}
                    </span>
                    {outOfStock ? (
                      <span className="font-semibold text-rose-600 dark:text-rose-400">Out of stock</span>
                    ) : shortStock ? (
                      <span className="font-semibold text-amber-600 dark:text-amber-400">Only {d.stockOnHand} in stock</span>
                    ) : (
                      <span className="font-semibold text-teal-600 dark:text-teal-400">Open →</span>
                    )}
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
