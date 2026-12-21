import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ToastContainer, useToast } from '../../components/Toast';
import { EmptyState } from '../../components/dashboard/EmptyState';
import { AmbientOrbs, AnimatedNumber, ErrorPanel, MotionCard, PageTransition, Skeleton, staggerContainer } from '../../components/motion';
import { useLiveData } from '../../hooks/useLiveData';
import { apiMessage, fullName, visitStatusLabel, visitService, Visit, VisitStatus } from '../../services/emrService';
import { PatientAvatar, StatusPill, ageFrom, whenTime } from '../clinical/ui';

const TABS: Array<{ id: string; label: string; statuses: VisitStatus[] }> = [
  { id: 'to-see', label: 'To see', statuses: ['ASSIGNED'] },
  { id: 'in-consult', label: 'In consultation', statuses: ['IN_CONSULTATION'] },
  { id: 'results', label: 'Lab / results', statuses: ['IN_LAB', 'AWAITING_REVIEW'] },
  { id: 'pharmacy', label: 'At pharmacy', statuses: ['AWAITING_PHARMACY'] },
  { id: 'done', label: 'Completed', statuses: ['COMPLETED'] },
];

export const VisitQueuePage: React.FC = () => {
  const navigate = useNavigate();
  const { toasts, error: toastError, removeToast } = useToast();
  const { data: visits, loading, error, lastUpdated, refresh } = useLiveData<Visit[]>(() => visitService.list(), [], 12000);
  const [tab, setTab] = useState('to-see');
  const [startingId, setStartingId] = useState<string | null>(null);

  const list = visits || [];
  const active = TABS.find((t) => t.id === tab) || TABS[0];
  const visible = useMemo(
    () =>
      list
        .filter((v) => active.statuses.includes(v.status))
        .sort((a, b) => new Date(a.checkedInAt).getTime() - new Date(b.checkedInAt).getTime()),
    [list, active]
  );
  const countFor = (statuses: VisitStatus[]) => list.filter((v) => statuses.includes(v.status)).length;

  const openVisit = async (v: Visit) => {
    if (startingId) return;
    if (v.status === 'ASSIGNED') {
      setStartingId(v.id);
      try {
        const res = await visitService.start(v.id);
        navigate('/doctor/consultations', { state: { visitId: v.id, consultationId: res.data.consultation.id } });
      } catch (err) {
        toastError(apiMessage(err, 'Could not start the consultation.'));
        void refresh(true);
      } finally {
        setStartingId(null);
      }
      return;
    }
    navigate('/doctor/consultations', { state: { visitId: v.id, consultationId: v.consultation?.id } });
  };

  return (
    <PageTransition>
      <ToastContainer toasts={toasts} onClose={removeToast} />
      <div className="space-y-6">
        <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-purple-600 via-violet-500 to-indigo-500 text-white p-6 sm:p-7 shadow-elevation-3">
          <AmbientOrbs />
          <div className="relative flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-widest text-white/70">Doctor · Today</p>
              <h1 className="text-2xl sm:text-3xl font-bold font-headline mt-1">Clinic Queue</h1>
              <p className="text-sm text-white/80 mt-1 max-w-xl">Patients triaged at the nursing station and assigned to you by the front desk. Start the consultation, order labs, and review results.</p>
            </div>
            <div className="flex items-center gap-2 text-xs bg-white/15 backdrop-blur px-3 py-1.5 rounded-full">
              <motion.span className="w-2 h-2 rounded-full bg-emerald-300" animate={{ opacity: [1, 0.3, 1] }} transition={{ duration: 1.6, repeat: Infinity }} />
              Live · {lastUpdated ? `updated ${lastUpdated.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' })}` : 'connecting…'}
            </div>
          </div>
          <div className="relative grid grid-cols-3 gap-3 mt-6 max-w-xl">
            {TABS.slice(0, 3).map((t) => (
              <div key={t.id} className="rounded-2xl bg-white/15 backdrop-blur px-4 py-3 border border-white/10">
                <p className="text-[11px] font-semibold text-white/75 uppercase tracking-wide">{t.label}</p>
                <AnimatedNumber value={countFor(t.statuses)} className="text-2xl font-bold font-headline mt-0.5 block" />
              </div>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
                tab === t.id
                  ? 'bg-purple-600 text-white shadow-elevation-1'
                  : 'bg-white dark:bg-neutral-900 text-neutral-600 dark:text-neutral-300 border border-neutral-200 dark:border-neutral-800 hover:border-purple-300'
              }`}
            >
              {t.label}
              <span className={`ml-1.5 px-1.5 py-0.5 rounded-full text-[10px] ${tab === t.id ? 'bg-white/20' : 'bg-neutral-100 dark:bg-neutral-800'}`}>{countFor(t.statuses)}</span>
            </button>
          ))}
        </div>

        {loading ? (
          <div className="space-y-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-100 dark:border-neutral-800 p-5 flex items-center gap-4">
                <Skeleton className="w-11 h-11 rounded-xl" />
                <div className="flex-1 space-y-2"><Skeleton className="h-4 w-40" /><Skeleton className="h-3 w-56" /></div>
                <Skeleton className="h-9 w-32 rounded-xl" />
              </div>
            ))}
          </div>
        ) : error ? (
          <ErrorPanel message={error} onRetry={() => refresh(false)} />
        ) : visible.length === 0 ? (
          <EmptyState icon="🩺" title={`No patients in “${active.label}”`} description="The queue updates automatically as the front desk and nursing station complete each step." />
        ) : (
          <motion.div key={tab} variants={staggerContainer} initial="hidden" animate="show" className="space-y-3">
            <AnimatePresence mode="popLayout">
              {visible.map((v) => {
                const p = v.patient;
                const vs = v.vitalSigns?.[0];
                const pendingLabs = (v.labOrders || []).filter((o) => ['ORDERED', 'SAMPLE_COLLECTED', 'RESULT_READY'].includes(o.status)).length;
                const readyReview = (v.labOrders || []).filter((o) => o.status === 'RESULT_READY').length;
                return (
                  <MotionCard
                    key={v.id}
                    onClick={() => void openVisit(v)}
                    className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-100 dark:border-neutral-800 p-4 sm:p-5 shadow-elevation-1 hover:shadow-elevation-3 hover:border-purple-200 dark:hover:border-purple-800/60 transition-all cursor-pointer"
                  >
                    <div className="flex items-center gap-4">
                      <PatientAvatar first={p?.firstName} last={p?.lastName} tone="from-purple-400 to-indigo-400" />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="font-bold text-neutral-900 dark:text-white truncate">{p ? fullName(p) : 'Patient'}</p>
                          <StatusPill status={v.status} label={visitStatusLabel[v.status]} />
                          {p?.patientProfile?.hmoProvider && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300">{p.patientProfile.hmoProvider}</span>
                          )}
                        </div>
                        <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1 truncate">
                          {p?.patientProfile?.patientId || '—'}
                          {ageFrom(p?.dateOfBirth) != null ? ` · Age ${ageFrom(p?.dateOfBirth)}` : ''}
                          {v.reason ? ` · ${v.reason}` : ''} · Checked in {whenTime(v.checkedInAt)}
                        </p>
                        {vs && (
                          <div className="flex flex-wrap gap-1.5 mt-2">
                            {[
                              vs.temperature != null ? `${vs.temperature}°C` : '',
                              vs.systolicBP != null ? `BP ${vs.systolicBP}/${vs.diastolicBP ?? '—'}` : '',
                              vs.heartRate != null ? `HR ${vs.heartRate}` : '',
                              vs.oxygenSaturation != null ? `SpO₂ ${vs.oxygenSaturation}%` : '',
                            ].filter(Boolean).map((chip) => (
                              <span key={chip} className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 font-mono">{chip}</span>
                            ))}
                          </div>
                        )}
                      </div>
                      <div className="flex flex-col items-end gap-1.5 flex-shrink-0">
                        {v.status === 'ASSIGNED' && (
                          <span className="px-4 py-2.5 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-purple-500 to-indigo-500 hover:from-purple-600 hover:to-indigo-600 shadow-elevation-1">
                            {startingId === v.id ? 'Starting…' : 'Start consultation →'}
                          </span>
                        )}
                        {v.status === 'IN_CONSULTATION' && (
                          <span className="px-4 py-2.5 rounded-xl text-xs font-bold text-purple-700 dark:text-purple-300 bg-purple-50 dark:bg-purple-950/40">
                            {pendingLabs > 0 ? `${pendingLabs} lab order${pendingLabs > 1 ? 's' : ''} pending` : 'Continue consultation →'}
                          </span>
                        )}
                        {(v.status === 'IN_LAB' || v.status === 'AWAITING_REVIEW') && (
                          <span className="px-4 py-2.5 rounded-xl text-xs font-bold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40">
                            {readyReview > 0 ? `${readyReview} ready to review →` : 'In the laboratory…'}
                          </span>
                        )}
                        {v.status === 'COMPLETED' && (
                          <span className="px-4 py-2.5 rounded-xl text-xs font-bold text-neutral-500 dark:text-neutral-400 bg-neutral-100 dark:bg-neutral-800">
                            View record →
                          </span>
                        )}
                      </div>
                    </div>
                  </MotionCard>
                );
              })}
            </AnimatePresence>
          </motion.div>
        )}
      </div>
    </PageTransition>
  );
};
