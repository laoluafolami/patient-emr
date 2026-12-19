import React, { useMemo, useState } from 'react';
import { EmptyState } from '../../components/dashboard/EmptyState';
import { AnimatePresence, ErrorPanel, PageLoader, PageTransition, fadeUp, motion, staggerContainer } from '../../components/motion';
import { useApi } from '../../hooks/useApi';
import { Consultation, consultationService, fullName } from '../../services/emrService';
import { StatusPill } from '../clinical/ui';

const formatDay = (value?: string | null) => {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
};

const RecordCard: React.FC<{ record: Consultation; open: boolean; onToggle: () => void }> = ({ record, open, onToggle }) => {
  const doctor = record.doctorProfile?.user;
  const labCount = record.labOrders?.length || 0;
  return (
    <motion.div variants={fadeUp} layout className="relative pl-8">
      {/* Timeline rail */}
      <span className="absolute left-[7px] top-6 bottom-0 w-px bg-gradient-to-b from-emerald-300 via-emerald-200 to-transparent dark:from-emerald-700 dark:via-emerald-900" />
      <span className="absolute left-0 top-5 w-[15px] h-[15px] rounded-full bg-emerald-500 ring-4 ring-emerald-100 dark:ring-emerald-900/50" />

      <motion.div
        layout
        className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 shadow-elevation-1 overflow-hidden"
      >
        <button
          onClick={onToggle}
          aria-expanded={open}
          className="w-full text-left p-4 sm:p-5 flex items-center gap-4 hover:bg-neutral-50/80 dark:hover:bg-neutral-800/40 transition-colors"
        >
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-400 text-white font-bold flex items-center justify-center flex-shrink-0 shadow-elevation-1">
            {((doctor?.firstName || 'D')[0] + (doctor?.lastName || '')[0]).toUpperCase()}
          </div>
          <div className="flex-1 min-w-0">
            <p className="font-bold text-neutral-900 dark:text-white truncate">Dr. {fullName(doctor)}</p>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
              {record.doctorProfile?.specialization || 'General practice'} · {formatDay(record.completedAt || record.startedAt)}
            </p>
            <p className="text-sm text-neutral-700 dark:text-neutral-300 mt-1 truncate">
              {record.diagnosis || record.chiefComplaint || 'Consultation record'}
            </p>
          </div>
          <div className="hidden sm:flex flex-col items-end gap-1.5 flex-shrink-0">
            <StatusPill status="COMPLETED" label="Signed" />
            {labCount > 0 && <span className="text-[11px] text-neutral-400">{labCount} lab test{labCount === 1 ? '' : 's'}</span>}
          </div>
          <motion.svg
            animate={{ rotate: open ? 180 : 0 }}
            transition={{ duration: 0.25 }}
            className="w-5 h-5 text-neutral-400 flex-shrink-0"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </motion.svg>
        </button>

        <AnimatePresence initial={false}>
          {open && (
            <motion.div
              key="details"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
              className="overflow-hidden"
            >
              <div className="px-4 sm:px-5 pb-5 pt-1 border-t border-neutral-100 dark:border-neutral-800 space-y-4">
                <div className="grid sm:grid-cols-2 gap-4 pt-4">
                  <div>
                    <p className="text-[11px] uppercase tracking-wide font-semibold text-neutral-400 mb-1">Chief complaint</p>
                    <p className="text-sm text-neutral-700 dark:text-neutral-200 whitespace-pre-wrap">{record.chiefComplaint || 'Not recorded'}</p>
                  </div>
                  <div>
                    <p className="text-[11px] uppercase tracking-wide font-semibold text-neutral-400 mb-1">Diagnosis</p>
                    <p className="text-sm font-semibold text-neutral-800 dark:text-neutral-100 whitespace-pre-wrap">{record.diagnosis || 'Not recorded'}</p>
                  </div>
                </div>
                <div>
                  <p className="text-[11px] uppercase tracking-wide font-semibold text-neutral-400 mb-1">Doctor's notes</p>
                  <p className="text-sm text-neutral-700 dark:text-neutral-200 whitespace-pre-wrap leading-relaxed">
                    {record.notes || 'No notes recorded.'}
                  </p>
                </div>
                {record.followUpDate && (
                  <div className="inline-flex items-center gap-2 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200/70 dark:border-amber-800/50 px-3 py-2 text-xs font-semibold text-amber-700 dark:text-amber-300">
                    <span>📅</span> Follow-up advised for {formatDay(record.followUpDate)}
                  </div>
                )}
                {labCount > 0 && (
                  <div>
                    <p className="text-[11px] uppercase tracking-wide font-semibold text-neutral-400 mb-2">Lab tests ordered</p>
                    <div className="flex flex-wrap gap-2">
                      {(record.labOrders || []).flatMap((o) => (o.results || []).map((r) => r.testName)).map((t, i) => (
                        <span key={`${t}-${i}`} className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-sky-50 text-sky-700 border border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800/60">
                          {t}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </motion.div>
  );
};

export const RecordsPage: React.FC = () => {
  const { data: consultations, loading, error, reload } = useApi<Consultation[]>(() => consultationService.list(), []);
  const [openId, setOpenId] = useState<string | null>(null);

  const records = useMemo(
    () => (consultations || []).filter((c) => c.status === 'completed'),
    [consultations]
  );
  const doctorsSeen = new Set(records.map((r) => r.doctorProfile?.user?.id).filter(Boolean)).size;
  const lastVisit = records.reduce<string | null>((latest, r) => {
    const at = r.completedAt || r.startedAt || null;
    return at && (!latest || new Date(at) > new Date(latest)) ? at : latest;
  }, null);

  return (
    <PageTransition>
      <div className="space-y-6">
        <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-emerald-600 via-teal-500 to-cyan-500 p-6 sm:p-7 text-white shadow-elevation-3">
          <motion.div
            className="absolute -right-10 -top-10 w-48 h-48 rounded-full bg-white/15 blur-2xl"
            animate={{ scale: [1, 1.15, 1], opacity: [0.5, 0.8, 0.5] }}
            transition={{ duration: 6, repeat: Infinity, ease: 'easeInOut' }}
          />
          <motion.div
            className="absolute right-16 bottom-4 w-3 h-3 rounded-full bg-white/50"
            animate={{ y: [0, -10, 0] }}
            transition={{ duration: 3.5, repeat: Infinity, ease: 'easeInOut' }}
          />
          <div className="relative">
            <p className="text-white/80 text-xs uppercase tracking-wide font-semibold">My Health</p>
            <h1 className="text-2xl font-bold font-headline mt-1">Consultation Records</h1>
            <p className="text-white/85 text-sm mt-1">Every visit your doctor has signed off, kept in one place.</p>
            <div className="mt-5 grid grid-cols-3 gap-3 max-w-md">
              {[
                { label: 'Consultations', value: records.length },
                { label: 'Doctors seen', value: doctorsSeen },
                { label: 'Last visit', value: lastVisit ? formatDay(lastVisit) : '—' },
              ].map((tile) => (
                <div key={tile.label} className="rounded-xl bg-white/15 backdrop-blur-sm px-3 py-2.5">
                  <p className="text-lg font-bold leading-tight truncate">{tile.value}</p>
                  <p className="text-[11px] text-white/80">{tile.label}</p>
                </div>
              ))}
            </div>
          </div>
        </div>

        {loading ? (
          <PageLoader label="Loading your records…" />
        ) : error ? (
          <ErrorPanel message={error} onRetry={reload} />
        ) : records.length === 0 ? (
          <EmptyState
            icon="📋"
            title="No consultation records yet"
            description="After your doctor signs off on a consultation, the full record will appear here."
          />
        ) : (
          <motion.div variants={staggerContainer} initial="hidden" animate="show" className="space-y-4 pt-1">
            {records.map((r) => (
              <RecordCard
                key={r.id}
                record={r}
                open={openId === r.id}
                onToggle={() => setOpenId((cur) => (cur === r.id ? null : r.id))}
              />
            ))}
          </motion.div>
        )}
      </div>
    </PageTransition>
  );
};
