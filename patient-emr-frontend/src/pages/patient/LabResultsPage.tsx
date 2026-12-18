import React, { useMemo, useState } from 'react';
import { EmptyState } from '../../components/dashboard/EmptyState';
import { AnimatePresence, ErrorPanel, PageLoader, motion, staggerContainer } from '../../components/motion';
import { useApi } from '../../hooks/useApi';
import { formatDate, fullName, labService, LabResult, parseLabResults } from '../../services/emrService';

const statusConfig: Record<string, { label: string; color: string }> = {
  REVIEWED: { label: 'Reviewed', color: 'bg-secondary-100 text-secondary-700 dark:bg-secondary-900/40 dark:text-secondary-300' },
  COMPLETED: { label: 'Ready', color: 'bg-primary-100 text-primary-700 dark:bg-primary-900/40 dark:text-primary-300' },
  PENDING: { label: 'Pending', color: 'bg-accent-100 text-accent-700 dark:bg-accent-900/40 dark:text-accent-300' },
};

interface Row { name: string; value: string; flag: string; normal: boolean }

const rowsOf = (lab: LabResult): Row[] =>
  Object.entries(parseLabResults(lab.results)).map(([name, v]) => {
    const normal = (v.flag || 'normal').toLowerCase() === 'normal';
    return { name, value: v.value, flag: v.flag || 'normal', normal };
  });

export const LabResultsPage: React.FC = () => {
  const { data, loading, error, reload } = useApi<LabResult[]>(() => labService.list(), []);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'flagged'>('all');

  const labs = useMemo(() => (data || []).map((lab) => ({ lab, rows: rowsOf(lab), flagged: rowsOf(lab).some((r) => !r.normal) })), [data]);
  const filtered = filter === 'flagged' ? labs.filter((l) => l.flagged) : labs;

  if (loading) return <PageLoader label="Loading lab results…" />;
  if (error) return <ErrorPanel message={error} onRetry={reload} />;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold font-headline text-neutral-900 dark:text-white">Lab Results</h1>
          <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-0.5">Your medical test results</p>
        </div>
        <div className="flex gap-1 p-1 bg-neutral-100 dark:bg-neutral-800 rounded-xl relative">
          {(['all', 'flagged'] as const).map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={`relative px-4 py-1.5 rounded-lg text-xs font-semibold transition-colors duration-200 capitalize ${filter === f ? 'text-neutral-900 dark:text-white' : 'text-neutral-500 dark:text-neutral-400'}`}
            >
              {filter === f && <motion.span layoutId="lab-filter-pill" className="absolute inset-0 bg-white dark:bg-neutral-700 rounded-lg shadow-elevation-1" transition={{ type: 'spring', stiffness: 400, damping: 32 }} />}
              <span className="relative">{f === 'flagged' ? '⚠ Flagged' : 'All Results'}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Summary cards */}
      <motion.div className="grid grid-cols-3 gap-4" variants={staggerContainer} initial="hidden" animate="show">
        {[
          { label: 'Total Tests', value: labs.length, icon: '🧪', color: 'from-purple-500 to-indigo-400' },
          { label: 'Flagged', value: labs.filter((l) => l.flagged).length, icon: '⚠️', color: 'from-accent-500 to-red-400' },
          { label: 'Reviewed', value: labs.filter((l) => l.lab.status === 'REVIEWED').length, icon: '✅', color: 'from-secondary-500 to-green-400' },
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

      {/* Results list */}
      {filtered.length === 0 ? (
        <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-8">
          <EmptyState
            icon="🧪"
            title={filter === 'flagged' ? 'No flagged results' : 'No lab results'}
            description={filter === 'flagged' ? 'All your lab results are within normal range.' : 'Your lab results will appear here once they are released by your care team.'}
          />
        </div>
      ) : (
        <motion.div className="space-y-3" variants={staggerContainer} initial="hidden" animate="show">
          {filtered.map(({ lab, rows, flagged }) => {
            const isExpanded = expandedId === lab.id;
            const sc = statusConfig[lab.status] || { label: lab.status, color: 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300' };
            return (
              <motion.div
                key={lab.id}
                layout
                variants={{ hidden: { opacity: 0, y: 14 }, show: { opacity: 1, y: 0 } }}
                className={`bg-white dark:bg-neutral-900 rounded-2xl border shadow-elevation-1 overflow-hidden ${flagged ? 'border-accent-200 dark:border-accent-800/50' : 'border-neutral-100 dark:border-neutral-800'}`}
              >
                <button className="w-full flex items-center gap-4 p-5 text-left hover:bg-neutral-50 dark:hover:bg-neutral-800/30 transition-colors" onClick={() => setExpandedId(isExpanded ? null : lab.id)}>
                  <div className={`w-11 h-11 rounded-2xl flex items-center justify-center text-xl flex-shrink-0 ${flagged ? 'bg-accent-100 dark:bg-accent-900/40' : 'bg-purple-100 dark:bg-purple-900/40'}`}>🔬</div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="font-bold text-neutral-900 dark:text-white">{lab.testName}</h3>
                      {flagged && <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-accent-100 text-accent-700 dark:bg-accent-900/40 dark:text-accent-300">⚠ Flagged</span>}
                    </div>
                    <div className="flex items-center gap-3 mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                      <span>{formatDate(lab.testDate)}</span>
                      {lab.doctorProfile?.user && (<><span>•</span><span>Dr. {fullName(lab.doctorProfile.user)}</span></>)}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 flex-shrink-0">
                    <span className={`text-xs font-bold px-2.5 py-1 rounded-full ${sc.color}`}>{sc.label}</span>
                    <motion.svg animate={{ rotate: isExpanded ? 180 : 0 }} transition={{ duration: 0.25 }} className="w-4 h-4 text-neutral-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></motion.svg>
                  </div>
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
                        {rows.length === 0 ? (
                          <p className="text-sm text-neutral-500 dark:text-neutral-400">Detailed values are not available for this test.</p>
                        ) : (
                          <div className="overflow-x-auto">
                            <table className="w-full text-sm">
                              <thead>
                                <tr className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">
                                  <th className="text-left pb-3">Test</th>
                                  <th className="text-right pb-3">Result</th>
                                  <th className="text-right pb-3">Flag</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-neutral-50 dark:divide-neutral-800">
                                {rows.map((r, j) => (
                                  <tr key={j} className={!r.normal ? 'bg-accent-50/50 dark:bg-accent-950/10' : ''}>
                                    <td className="py-2.5 font-medium text-neutral-800 dark:text-neutral-100">{r.name}</td>
                                    <td className={`py-2.5 text-right font-bold font-mono ${r.normal ? 'text-neutral-800 dark:text-neutral-100' : 'text-accent-600 dark:text-accent-400'}`}>{r.value}</td>
                                    <td className="py-2.5 text-right">
                                      {r.normal
                                        ? <span className="text-secondary-600 dark:text-secondary-400 font-semibold text-xs">Normal</span>
                                        : <span className="text-accent-600 dark:text-accent-400 font-semibold text-xs">⚠ {r.flag === 'high' ? 'High' : r.flag === 'low' ? 'Low' : 'Abnormal'}</span>}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                        {lab.notes && (
                          <div className="mt-4 p-3 rounded-xl bg-primary-50 dark:bg-primary-950/20 border border-primary-100 dark:border-primary-900/40">
                            <p className="text-xs font-semibold text-primary-700 dark:text-primary-300 mb-1">Doctor's Notes</p>
                            <p className="text-sm text-neutral-700 dark:text-neutral-300">{lab.notes}</p>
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
