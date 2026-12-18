import React, { useMemo, useState } from 'react';
import { EmptyState } from '../../components/dashboard/EmptyState';
import { AnimatePresence, ErrorPanel, PageLoader, motion, staggerContainer } from '../../components/motion';
import { useApi } from '../../hooks/useApi';
import { formatDate, fullName, prescriptionService, Prescription } from '../../services/emrService';

const daysLeftOf = (rx: Prescription): number | null => {
  if (!rx.endDate) return null;
  return Math.ceil((new Date(rx.endDate).getTime() - Date.now()) / 86400000);
};

export const PrescriptionsPage: React.FC = () => {
  const { data, loading, error, reload } = useApi<Prescription[]>(() => prescriptionService.list(), []);
  const [activeTab, setActiveTab] = useState<'active' | 'past'>('active');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const all = useMemo(() => data || [], [data]);
  const active = useMemo(() => all.filter((p) => p.isActive).sort((a, b) => +new Date(b.startDate) - +new Date(a.startDate)), [all]);
  const past = useMemo(() => all.filter((p) => !p.isActive).sort((a, b) => +new Date(b.startDate) - +new Date(a.startDate)), [all]);
  const displayed = activeTab === 'active' ? active : past;
  const expiringSoon = active.filter((p) => { const d = daysLeftOf(p); return d !== null && d >= 0 && d <= 7; }).length;

  const getDaysLeftColor = (days: number) => {
    if (days <= 7) return 'text-error-600 dark:text-error-400';
    if (days <= 14) return 'text-accent-600 dark:text-accent-400';
    return 'text-secondary-600 dark:text-secondary-400';
  };

  if (loading) return <PageLoader label="Loading prescriptions…" />;
  if (error) return <ErrorPanel message={error} onRetry={reload} />;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold font-headline text-neutral-900 dark:text-white">Prescriptions</h1>
        <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-0.5">Your medication history</p>
      </div>

      {/* Summary */}
      <motion.div className="grid grid-cols-3 gap-4" variants={staggerContainer} initial="hidden" animate="show">
        {[
          { label: 'Active', value: active.length, icon: '💊', color: 'from-emerald-500 to-teal-400' },
          { label: 'Completed', value: past.length, icon: '✅', color: 'from-blue-500 to-cyan-400' },
          { label: 'Expiring Soon', value: expiringSoon, icon: '⏰', color: 'from-accent-500 to-red-400' },
        ].map((card) => (
          <motion.div
            key={card.label}
            variants={{ hidden: { opacity: 0, y: 12 }, show: { opacity: 1, y: 0 } }}
            whileHover={{ y: -3 }}
            className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-4 shadow-elevation-1"
          >
            <div className={`w-10 h-10 rounded-xl bg-gradient-to-br ${card.color} flex items-center justify-center text-lg mb-3 shadow-elevation-1`}>{card.icon}</div>
            <p className="text-2xl font-bold text-neutral-900 dark:text-white">{card.value}</p>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">{card.label}</p>
          </motion.div>
        ))}
      </motion.div>

      {/* Tabs */}
      <div className="flex gap-1 p-1 bg-neutral-100 dark:bg-neutral-800 rounded-xl w-fit relative">
        {(['active', 'past'] as const).map((tab) => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            className={`relative px-5 py-2 rounded-lg text-sm font-semibold transition-colors duration-200 capitalize ${activeTab === tab ? 'text-neutral-900 dark:text-white' : 'text-neutral-500 dark:text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200'}`}
          >
            {activeTab === tab && <motion.span layoutId="rx-tab-pill" className="absolute inset-0 bg-white dark:bg-neutral-700 rounded-lg shadow-elevation-1" transition={{ type: 'spring', stiffness: 400, damping: 32 }} />}
            <span className="relative">{tab} ({tab === 'active' ? active.length : past.length})</span>
          </button>
        ))}
      </div>

      {/* List */}
      {displayed.length === 0 ? (
        <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-8">
          <EmptyState icon="💊" title="No prescriptions" description="No prescriptions found in this category." />
        </div>
      ) : (
        <motion.div className="space-y-3" variants={staggerContainer} initial="hidden" animate="show">
          {displayed.map((rx) => {
            const isExpanded = expandedId === rx.id;
            const daysLeft = daysLeftOf(rx);
            const expiring = rx.isActive && daysLeft !== null && daysLeft <= 7;
            const doctorName = rx.doctorProfile?.user ? `Dr. ${fullName(rx.doctorProfile.user)}` : '—';
            return (
              <motion.div
                key={rx.id}
                layout
                variants={{ hidden: { opacity: 0, y: 14 }, show: { opacity: 1, y: 0 } }}
                className={`bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 shadow-elevation-1 overflow-hidden ${expiring ? 'border-l-4 border-l-error-400' : ''}`}
              >
                <button className="w-full flex items-center gap-4 p-5 text-left hover:bg-neutral-50 dark:hover:bg-neutral-800/30 transition-colors" onClick={() => setExpandedId(isExpanded ? null : rx.id)}>
                  <div className="w-11 h-11 rounded-2xl bg-emerald-100 dark:bg-emerald-900/40 flex items-center justify-center text-xl flex-shrink-0">💊</div>
                  <div className="flex-1 min-w-0">
                    <h3 className="font-bold text-neutral-900 dark:text-white truncate">{rx.medicationName} {rx.dosage}</h3>
                    <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 truncate">{doctorName} · {rx.frequency}</p>
                  </div>
                  <div className="text-right flex-shrink-0">
                    {rx.isActive ? (
                      <>
                        {daysLeft !== null && daysLeft >= 0 ? (
                          <p className={`text-sm font-bold ${getDaysLeftColor(daysLeft)}`}>{daysLeft} day{daysLeft === 1 ? '' : 's'} left</p>
                        ) : (
                          <p className="text-sm font-bold text-neutral-500 dark:text-neutral-400">{daysLeft === null ? 'Ongoing' : 'Course ended'}</p>
                        )}
                        <p className="text-xs text-neutral-400">started {formatDate(rx.startDate)}</p>
                      </>
                    ) : (
                      <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400">Completed</span>
                    )}
                  </div>
                  <motion.svg animate={{ rotate: isExpanded ? 180 : 0 }} transition={{ duration: 0.25 }} className="w-4 h-4 text-neutral-400 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></motion.svg>
                </button>

                <AnimatePresence initial={false}>
                  {isExpanded && (
                    <motion.div
                      key="details"
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
                      className="overflow-hidden"
                    >
                      <div className="border-t border-neutral-100 dark:border-neutral-800 p-5">
                        <div className="grid sm:grid-cols-2 gap-4 mb-4">
                          {[
                            { label: 'Prescribed by', value: doctorName },
                            { label: 'Frequency', value: rx.frequency },
                            { label: 'Start Date', value: formatDate(rx.startDate) },
                            { label: 'End Date', value: rx.endDate ? formatDate(rx.endDate) : 'Ongoing' },
                          ].map((row) => (
                            <div key={row.label}>
                              <p className="text-xs text-neutral-500 dark:text-neutral-400">{row.label}</p>
                              <p className="text-sm font-semibold text-neutral-800 dark:text-neutral-100 mt-0.5">{row.value}</p>
                            </div>
                          ))}
                        </div>
                        {rx.instructions && (
                          <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/20 border border-emerald-100 dark:border-emerald-900/40">
                            <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-300 mb-1">Instructions</p>
                            <p className="text-sm text-neutral-700 dark:text-neutral-300 whitespace-pre-line">{rx.instructions}</p>
                          </div>
                        )}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </motion.div>
            );
          })}
        </motion.div>
      )}
    </div>
  );
};
