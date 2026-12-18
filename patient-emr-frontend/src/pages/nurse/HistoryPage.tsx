import React, { useMemo, useState } from 'react';
import { EmptyState } from '../../components/dashboard/EmptyState';
import {
  AnimatePresence,
  ErrorPanel,
  PageLoader,
  PageTransition,
  fadeUp,
  motion,
  staggerContainer,
} from '../../components/motion';
import { useAuth } from '../../context/AuthContext';
import { useApi } from '../../hooks/useApi';
import {
  formatDate,
  formatDateTime,
  fullName,
  recordService,
  vitalService,
  PatientRecord,
  VitalSign,
} from '../../services/emrService';

interface HistoryBundle {
  vitals: VitalSign[];
  records: PatientRecord[];
}

const vitalSummary = (v: VitalSign) => {
  const parts: string[] = [];
  if (v.systolicBP != null || v.diastolicBP != null) parts.push(`BP ${v.systolicBP ?? '—'}/${v.diastolicBP ?? '—'} mmHg`);
  if (v.heartRate != null) parts.push(`HR ${v.heartRate} bpm`);
  if (v.temperature != null) parts.push(`Temp ${v.temperature} °C`);
  if (v.oxygenSaturation != null) parts.push(`SpO₂ ${v.oxygenSaturation}%`);
  if (v.respiratoryRate != null) parts.push(`RR ${v.respiratoryRate}/min`);
  return parts;
};

const recordedLine = (when: string, user?: { firstName?: string; lastName?: string } | null) =>
  user ? `${when} · Recorded by ${fullName(user)}` : when;

export const NurseHistoryPage: React.FC = () => {
  const { user } = useAuth();
  const { data, loading, error, reload } = useApi<HistoryBundle>(
    async () => {
      const [vitals, records] = await Promise.all([vitalService.list(), recordService.list()]);
      return { vitals, records };
    },
    []
  );
  const [tab, setTab] = useState<'vitals' | 'records'>('vitals');
  const [onlyMine, setOnlyMine] = useState(false);

  const vitals = useMemo(() => data?.vitals || [], [data]);
  const records = useMemo(() => data?.records || [], [data]);

  const isMine = (nurseProfile?: { user?: { id?: string } } | null) =>
    !!user?.id && nurseProfile?.user?.id === user.id;

  const mineVitals = vitals.filter((v) => isMine(v.nurseProfile));
  const mineRecords = records.filter((r) => isMine(r.nurseProfile));
  const shownVitals = onlyMine ? mineVitals : vitals;
  const shownRecords = onlyMine ? mineRecords : records;

  if (loading) return <PageLoader label="Loading entry history…" />;
  if (error) return <ErrorPanel message={error} onRetry={reload} />;

  return (
    <PageTransition>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold font-headline text-neutral-900 dark:text-white">Entry History</h1>
          <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-0.5">Vitals and clinical notes recorded by the care team</p>
        </div>

        <motion.div className="grid grid-cols-2 gap-4" variants={staggerContainer} initial="hidden" animate="show">
          {[
            { label: 'Vitals Recorded', value: vitals.length, mine: mineVitals.length, icon: '🩺', color: 'from-emerald-500 to-teal-400' },
            { label: 'Clinical Records', value: records.length, mine: mineRecords.length, icon: '📝', color: 'from-blue-500 to-cyan-400' },
          ].map((card) => (
            <motion.div
              key={card.label}
              variants={fadeUp}
              whileHover={{ y: -3 }}
              className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-4 shadow-elevation-1"
            >
              <div className={`w-10 h-10 rounded-xl bg-gradient-to-br ${card.color} flex items-center justify-center text-lg mb-3`}>{card.icon}</div>
              <p className="text-2xl font-bold text-neutral-900 dark:text-white">{card.value}</p>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">{card.label}{card.mine ? ` · ${card.mine} by you` : ''}</p>
            </motion.div>
          ))}
        </motion.div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex gap-1 p-1 bg-neutral-100 dark:bg-neutral-800 rounded-xl w-fit relative">
            {(['vitals', 'records'] as const).map((t) => (
              <button
                key={t}
                onClick={() => setTab(t)}
                className={`relative px-5 py-2 rounded-lg text-sm font-semibold capitalize transition-colors ${tab === t ? 'text-neutral-900 dark:text-white' : 'text-neutral-500 dark:text-neutral-400'}`}
              >
                {tab === t && (
                  <motion.span layoutId="nurse-history-tab" className="absolute inset-0 bg-white dark:bg-neutral-700 rounded-lg shadow-elevation-1" transition={{ type: 'spring', stiffness: 400, damping: 32 }} />
                )}
                <span className="relative">{t} ({t === 'vitals' ? shownVitals.length : shownRecords.length})</span>
              </button>
            ))}
          </div>
          <label className="inline-flex items-center gap-2 text-sm text-neutral-600 dark:text-neutral-300 cursor-pointer select-none">
            <input type="checkbox" checked={onlyMine} onChange={(e) => setOnlyMine(e.target.checked)} className="rounded border-neutral-300 text-purple-600 focus:ring-purple-500" />
            Only entries recorded by me
          </label>
        </div>

        {tab === 'vitals' && (
          <>
            {shownVitals.length === 0 ? (
              <EmptyState icon="🩺" title="No vital entries" description={onlyMine ? 'You have not recorded any vitals yet. Use Record Vitals to add one.' : 'No vitals have been recorded yet.'} />
            ) : (
              <motion.div className="space-y-3" variants={staggerContainer} initial="hidden" animate="show">
                <AnimatePresence initial={false}>
                  {shownVitals.map((v) => (
                    <motion.div
                      key={v.id}
                      layout
                      variants={fadeUp}
                      exit={{ opacity: 0, x: 24 }}
                      className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-4 shadow-elevation-1 flex flex-wrap items-start gap-3"
                    >
                      <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-400 flex items-center justify-center text-lg shrink-0">🩺</div>
                      <div className="flex-1 min-w-[200px]">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="font-semibold text-neutral-900 dark:text-white">{fullName(v.patientProfile?.user)}</p>
                          {isMine(v.nurseProfile) && (
                            <span className="text-[10px] uppercase tracking-wide px-2 py-0.5 rounded-full bg-purple-50 text-purple-700 dark:bg-purple-900/30 dark:text-purple-300">You</span>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-1.5 mt-1.5">
                          {vitalSummary(v).map((part) => (
                            <span key={part} className="text-xs px-2 py-0.5 rounded-lg bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300">{part}</span>
                          ))}
                        </div>
                        {v.notes && <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-2">{v.notes}</p>}
                        <p className="text-xs text-neutral-400 mt-1.5">{recordedLine(`${formatDateTime(v.recordedAt).date} · ${formatDateTime(v.recordedAt).time}`, v.nurseProfile?.user)}</p>
                      </div>
                    </motion.div>
                  ))}
                </AnimatePresence>
              </motion.div>
            )}
          </>
        )}

        {tab === 'records' && (
          <>
            {shownRecords.length === 0 ? (
              <EmptyState icon="📝" title="No record entries" description={onlyMine ? 'You have not saved any patient records yet. Use Patient Records to add one.' : 'No clinical records have been saved yet.'} />
            ) : (
              <motion.div className="space-y-3" variants={staggerContainer} initial="hidden" animate="show">
                <AnimatePresence initial={false}>
                  {shownRecords.map((r) => (
                    <motion.div
                      key={r.id}
                      layout
                      variants={fadeUp}
                      exit={{ opacity: 0, x: 24 }}
                      className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-4 shadow-elevation-1 flex flex-wrap items-start gap-3"
                    >
                      <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-blue-500 to-cyan-400 flex items-center justify-center text-lg shrink-0">📝</div>
                      <div className="flex-1 min-w-[200px]">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="font-semibold text-neutral-900 dark:text-white">{r.chiefComplaint || 'Clinical record'}</p>
                          {isMine(r.nurseProfile) && (
                            <span className="text-[10px] uppercase tracking-wide px-2 py-0.5 rounded-full bg-purple-50 text-purple-700 dark:bg-purple-900/30 dark:text-purple-300">You</span>
                          )}
                        </div>
                        <p className="text-sm text-neutral-600 dark:text-neutral-300 mt-0.5">Patient: {fullName(r.patientProfile?.user)}</p>
                        {r.symptoms && <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1"><span className="font-semibold text-neutral-600 dark:text-neutral-300">Symptoms:</span> {r.symptoms}</p>}
                        {r.observations && <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1"><span className="font-semibold text-neutral-600 dark:text-neutral-300">Observations:</span> {r.observations}</p>}
                        {r.notes && <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1"><span className="font-semibold text-neutral-600 dark:text-neutral-300">Notes:</span> {r.notes}</p>}
                        <p className="text-xs text-neutral-400 mt-1.5">{recordedLine(formatDate(r.recordedAt), r.nurseProfile?.user)}</p>
                      </div>
                    </motion.div>
                  ))}
                </AnimatePresence>
              </motion.div>
            )}
          </>
        )}
      </div>
    </PageTransition>
  );
};
