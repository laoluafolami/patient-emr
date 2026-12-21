import React from 'react';
import { motion } from 'framer-motion';
import { EmptyState } from '../../components/dashboard/EmptyState';
import { AmbientOrbs, AnimatedNumber, ErrorPanel, MotionCard, PageTransition, PageLoader, fadeUp, staggerContainer } from '../../components/motion';
import { useLiveData } from '../../hooks/useLiveData';
import { DISPENSE_STATUS_LABEL, formatDate, formatNaira, PharmacyReport, pharmacyService } from '../../services/emrService';
import { StatusPill, whenTime } from '../clinical/ui';

export const PharmacyReportsPage: React.FC = () => {
  const { data: report, loading, error, refresh } = useLiveData<PharmacyReport>(() => pharmacyService.reports(), [], 30000);

  if (loading && !report) return <PageLoader label="Crunching pharmacy numbers…" />;

  const topMax = report ? Math.max(1, ...report.activity.topDispensed.map((t) => t.quantity)) : 1;
  const stock = report?.stock;

  return (
    <PageTransition>
      <div className="space-y-6">
        <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-neutral-900 via-teal-800 to-emerald-700 text-white p-6 sm:p-7 shadow-elevation-3">
          <AmbientOrbs />
          <div className="relative flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-white/70">Pharmacy</p>
              <h1 className="text-2xl sm:text-3xl font-bold font-headline mt-1">Reports & insights</h1>
              <p className="text-sm text-white/80 mt-1 max-w-xl">Stock position, daily activity and medication revenue — all read from live data.</p>
            </div>
            <div className="text-right">
              <button onClick={() => void refresh(true)} className="px-3.5 py-2 rounded-xl text-xs font-semibold text-teal-800 bg-white hover:bg-teal-50 transition-colors">
                Refresh
              </button>
              {report && <p className="text-[11px] text-white/60 mt-1.5">Generated {whenTime(report.generatedAt)}</p>}
            </div>
          </div>
        </div>

        {error && <ErrorPanel message={error} onRetry={() => void refresh(true)} />}

        {report && (
          <>
            <motion.div variants={staggerContainer} initial="hidden" animate="show" className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              {[
                { label: 'Revenue today', value: report.finance.revenueTodayKobo, kind: 'money' as const, icon: '💰', tone: 'from-emerald-500 to-teal-500' },
                { label: 'Revenue · 30 days', value: report.finance.revenue30DaysKobo, kind: 'money' as const, icon: '📈', tone: 'from-teal-500 to-cyan-500' },
                { label: 'Units dispensed today', value: report.activity.unitsDispensedToday, kind: 'count' as const, icon: '💊', tone: 'from-violet-500 to-fuchsia-500' },
                { label: 'Units · 30 days', value: report.activity.unitsDispensed30Days, kind: 'count' as const, icon: '📦', tone: 'from-indigo-500 to-violet-500' },
              ].map((k) => (
                <motion.div key={k.label} variants={fadeUp} className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-100 dark:border-neutral-800 p-4 shadow-elevation-1">
                  <div className="flex items-center gap-3">
                    <div className={`w-11 h-11 rounded-2xl bg-gradient-to-br ${k.tone} text-white flex items-center justify-center text-lg shadow-elevation-1`}>{k.icon}</div>
                    <div className="min-w-0">
                      <p className="text-[11px] uppercase tracking-wide font-semibold text-neutral-400">{k.label}</p>
                      {k.kind === 'money' ? (
                        <p className="text-xl font-bold text-neutral-900 dark:text-white tabular-nums truncate">{formatNaira(k.value)}</p>
                      ) : (
                        <AnimatedNumber value={k.value} className="text-2xl font-bold text-neutral-900 dark:text-white tabular-nums" />
                      )}
                    </div>
                  </div>
                </motion.div>
              ))}
            </motion.div>

            <div className="grid lg:grid-cols-2 gap-4">
              <motion.div variants={fadeUp} initial="hidden" animate="show" className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-100 dark:border-neutral-800 p-5 shadow-elevation-1">
                <div className="flex items-center justify-between mb-4">
                  <h2 className="font-bold text-neutral-900 dark:text-white">Top dispensed · 30 days</h2>
                  <span className="text-xs font-semibold text-neutral-400">{report.activity.pendingDispenses} pending in queue</span>
                </div>
                {report.activity.topDispensed.length === 0 ? (
                  <p className="text-sm text-neutral-500 dark:text-neutral-400 py-6 text-center">No medication dispensed in the last 30 days yet.</p>
                ) : (
                  <div className="space-y-3">
                    {report.activity.topDispensed.map((t, i) => (
                      <div key={t.drugName}>
                        <div className="flex items-center justify-between text-sm mb-1">
                          <span className="font-semibold text-neutral-700 dark:text-neutral-200 truncate">{i + 1}. {t.drugName}</span>
                          <span className="tabular-nums text-neutral-500 dark:text-neutral-400 flex-shrink-0">{t.quantity} units</span>
                        </div>
                        <div className="h-2 rounded-full bg-neutral-100 dark:bg-neutral-800 overflow-hidden">
                          <motion.div
                            className="h-full rounded-full bg-gradient-to-r from-teal-500 to-emerald-400"
                            initial={{ width: 0 }}
                            animate={{ width: `${(t.quantity / topMax) * 100}%` }}
                            transition={{ duration: 0.8, delay: 0.1 * i, ease: [0.22, 1, 0.36, 1] }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </motion.div>

              <motion.div variants={fadeUp} initial="hidden" animate="show" className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-100 dark:border-neutral-800 p-5 shadow-elevation-1">
                <h2 className="font-bold text-neutral-900 dark:text-white mb-4">Stock position</h2>
                {stock && (
                  <>
                    <div className="grid grid-cols-2 gap-3 mb-4">
                      <div className="rounded-xl bg-neutral-50 dark:bg-neutral-800/60 p-3">
                        <p className="text-[11px] uppercase tracking-wide font-semibold text-neutral-400">Formulary</p>
                        <p className="text-xl font-bold text-neutral-900 dark:text-white tabular-nums">{stock.formularyCount} drugs</p>
                      </div>
                      <div className="rounded-xl bg-neutral-50 dark:bg-neutral-800/60 p-3">
                        <p className="text-[11px] uppercase tracking-wide font-semibold text-neutral-400">Units on shelf</p>
                        <p className="text-xl font-bold text-neutral-900 dark:text-white tabular-nums">{stock.totalUnits}</p>
                      </div>
                      <div className="rounded-xl bg-neutral-50 dark:bg-neutral-800/60 p-3">
                        <p className="text-[11px] uppercase tracking-wide font-semibold text-neutral-400">Stock value</p>
                        <p className="text-lg font-bold text-neutral-900 dark:text-white tabular-nums">{formatNaira(stock.inventoryValueKobo)}</p>
                      </div>
                      <div className="rounded-xl bg-neutral-50 dark:bg-neutral-800/60 p-3">
                        <p className="text-[11px] uppercase tracking-wide font-semibold text-neutral-400">Need attention</p>
                        <p className="text-sm font-semibold text-neutral-800 dark:text-neutral-100 mt-0.5">
                          <span className="text-amber-600 dark:text-amber-400">{stock.lowStock.length} low</span> · <span className="text-orange-600 dark:text-orange-400">{stock.expiringSoon.length} expiring</span> · <span className="text-rose-600 dark:text-rose-400">{stock.expired.length} expired</span>
                        </p>
                      </div>
                    </div>
                    {(stock.lowStock.length > 0 || stock.expiringSoon.length > 0 || stock.expired.length > 0) && (
                      <ul className="space-y-1 text-xs text-neutral-600 dark:text-neutral-300 max-h-36 overflow-y-auto pr-1">
                        {stock.expired.map((a) => (
                          <li key={`x-${a.id}`} className="flex justify-between gap-2"><span className="truncate">{a.name}</span><span className="text-rose-600 dark:text-rose-400 font-semibold flex-shrink-0">{a.units} expired</span></li>
                        ))}
                        {stock.expiringSoon.map((a) => (
                          <li key={`s-${a.id}`} className="flex justify-between gap-2"><span className="truncate">{a.name}</span><span className="text-orange-600 dark:text-orange-400 font-semibold flex-shrink-0">{a.units} expiring{a.earliestExpiry ? ` · ${formatDate(a.earliestExpiry)}` : ''}</span></li>
                        ))}
                        {stock.lowStock.map((a) => (
                          <li key={`l-${a.id}`} className="flex justify-between gap-2"><span className="truncate">{a.name}</span><span className="text-amber-600 dark:text-amber-400 font-semibold flex-shrink-0">{a.totalStock} / min {a.reorderLevel}</span></li>
                        ))}
                      </ul>
                    )}
                  </>
                )}
              </motion.div>
            </div>

            <motion.div variants={fadeUp} initial="hidden" animate="show" className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-100 dark:border-neutral-800 p-5 shadow-elevation-1">
              <h2 className="font-bold text-neutral-900 dark:text-white mb-4">Recent dispenses</h2>
              {report.recentDispenses.length === 0 ? (
                <EmptyState icon="🧾" title="No dispenses yet" description="Dispensed prescriptions will be listed here." />
              ) : (
                <div className="space-y-2">
                  {report.recentDispenses.map((d) => (
                    <MotionCard key={d.id} className="flex flex-wrap items-center gap-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 px-3 py-2.5">
                      <div className="flex-1 min-w-[160px]">
                        <p className="text-sm font-semibold text-neutral-800 dark:text-neutral-100 truncate">{d.patientName} <span className="font-normal text-neutral-400 text-xs">{d.patientId || ''}</span></p>
                        <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate">{d.medicationName} · {d.dosage || 'As directed'} · {d.quantityDispensed}/{d.quantity}</p>
                      </div>
                      <StatusPill status={d.status} label={DISPENSE_STATUS_LABEL[d.status]} />
                      <span className="text-xs text-neutral-400 flex-shrink-0">{d.dispensedAt ? whenTime(d.dispensedAt) : '—'}</span>
                    </MotionCard>
                  ))}
                </div>
              )}
            </motion.div>
          </>
        )}
      </div>
    </PageTransition>
  );
};
