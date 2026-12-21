import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ToastContainer, useToast } from '../../components/Toast';
import { EmptyState } from '../../components/dashboard/EmptyState';
import { AmbientOrbs, AnimatedNumber, ErrorPanel, Flyout, MotionCard, PageTransition, Skeleton, staggerContainer, fadeUp } from '../../components/motion';
import { useApi } from '../../hooks/useApi';
import { useLiveData } from '../../hooks/useLiveData';
import { BookingModal } from '../../components/scheduling/BookingModal';
import { ConfirmActionModal } from '../../components/ConfirmActionModal';
import { WaitlistPanel } from '../../components/scheduling/WaitlistPanel';
import {
  AppointmentDoctor,
  apiMessage,
  appointmentService,
  fullName,
  schedulingService,
  visitService,
  visitStatusLabel,
  Visit,
  VisitStatus,
  WaitlistEntry,
} from '../../services/emrService';
import { Confetti, Field, JourneyRail, PatientAvatar, StatusPill, ageFrom, inputCls, whenTime } from '../clinical/ui';

type FilterKey = 'active' | 'WAITING' | 'TRIAGED' | 'IN_CARE' | 'done';

const FILTERS: Array<{ key: FilterKey; label: string; match: (s: VisitStatus) => boolean }> = [
  { key: 'active', label: 'In clinic', match: (s) => !['COMPLETED', 'CANCELLED'].includes(s) },
  { key: 'WAITING', label: 'Waiting for vitals', match: (s) => s === 'WAITING' },
  { key: 'TRIAGED', label: 'Ready for doctor', match: (s) => s === 'TRIAGED' },
  { key: 'IN_CARE', label: 'With doctor / lab / pharmacy', match: (s) => ['ASSIGNED', 'IN_CONSULTATION', 'IN_LAB', 'AWAITING_REVIEW', 'AWAITING_PHARMACY'].includes(s) },
  { key: 'done', label: "Today's finished", match: (s) => s === 'COMPLETED' },
];

export const FrontDeskQueuePage: React.FC = () => {
  const { toasts, success, error: toastError, removeToast } = useToast();
  const { data: visits, loading, error, lastUpdated, refresh, setData } = useLiveData<Visit[]>(() => visitService.list(), [], 15000);
  const [doctors, setDoctors] = useState<AppointmentDoctor[]>([]);
  const [filter, setFilter] = useState<FilterKey>('active');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [doctorId, setDoctorId] = useState('');
  const [assigning, setAssigning] = useState(false);
  const [showCancel, setShowCancel] = useState(false);
  const [handoff, setHandoff] = useState<{ visit: Visit; doctorName: string } | null>(null);
  const { data: waitlist, loading: waitlistLoading, reload: reloadWaitlist } = useApi<WaitlistEntry[]>(() => schedulingService.waitlist(), []);
  const [showWaitlist, setShowWaitlist] = useState(false);
  const [waitlistBooking, setWaitlistBooking] = useState<WaitlistEntry | null>(null);
  const [waitlistBusyId, setWaitlistBusyId] = useState<string | null>(null);
  const [leaveTarget, setLeaveTarget] = useState<WaitlistEntry | null>(null);

  useEffect(() => {
    appointmentService.doctors().then(setDoctors).catch(() => setDoctors([]));
  }, []);

  const today = useMemo(() => visits || [], [visits]);
  const selected = today.find((v) => v.id === selectedId) || null;

  const stats = useMemo(() => {
    const count = (s: VisitStatus[]) => today.filter((v) => s.includes(v.status)).length;
    return {
      inClinic: count(['WAITING', 'TRIAGED', 'ASSIGNED', 'IN_CONSULTATION', 'IN_LAB', 'AWAITING_REVIEW', 'AWAITING_PHARMACY']),
      waiting: count(['WAITING']),
      ready: count(['TRIAGED']),
      care: count(['ASSIGNED', 'IN_CONSULTATION', 'IN_LAB', 'AWAITING_REVIEW', 'AWAITING_PHARMACY']),
      done: count(['COMPLETED']),
    };
  }, [today]);

  const counts = useMemo(() => {
    const base: Partial<Record<FilterKey, number>> = {};
    FILTERS.forEach((f) => (base[f.key] = today.filter((v) => f.match(v.status)).length));
    return base;
  }, [today]);

  const visible = useMemo(() => {
    const matcher = FILTERS.find((f) => f.key === filter)!.match;
    const q = search.trim().toLowerCase();
    return today
      .filter((v) => matcher(v.status))
      .filter((v) => {
        if (!q) return true;
        const name = v.patient ? fullName(v.patient) : '';
        return name.toLowerCase().includes(q) || (v.patient?.patientProfile?.patientId || '').toLowerCase().includes(q);
      })
      .sort((a, b) => {
        const rank = (s: VisitStatus) => (s === 'TRIAGED' ? 0 : s === 'WAITING' ? 1 : s === 'COMPLETED' ? 3 : 2);
        const diff = rank(a.status) - rank(b.status);
        return diff !== 0 ? diff : new Date(a.checkedInAt).getTime() - new Date(b.checkedInAt).getTime();
      });
  }, [today, filter, search]);

  // When the selected visit changes underneath us (e.g. after a poll), keep the drawer in sync.
  useEffect(() => {
    if (selected) setDoctorId(selected.doctorId || '');
  }, [selected?.id, selected?.doctorId]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleAssign = async () => {
    if (!selected) return;
    if (!doctorId) {
      toastError('Please choose a doctor for this patient.');
      return;
    }
    setAssigning(true);
    try {
      const res = await visitService.assign(selected.id, doctorId);
      const doctorName = res.data?.visit?.doctor ? `Dr. ${fullName(res.data.visit.doctor)}` : `Dr. ${fullName(doctors.find((d) => d.id === doctorId))}`;
      setData((prev) => prev?.map((v) => (v.id === selected.id ? { ...v, ...res.data.visit, patient: v.patient, vitalSigns: v.vitalSigns } : v)) || prev);
      setHandoff({ visit: selected, doctorName });
      setSelectedId(null);
      success(`Patient directed to ${doctorName}.`);
      void refresh(true);
    } catch (err) {
      toastError(apiMessage(err, 'Could not assign the doctor.'));
    } finally {
      setAssigning(false);
    }
  };

  const handleCancel = async (reason: string) => {
    if (!selected) return;
    await visitService.cancel(selected.id, reason || undefined);
    success('Visit cancelled.');
    setShowCancel(false);
    setSelectedId(null);
    void refresh(true);
  };

  const handleLeaveWaitlist = async (entry: WaitlistEntry) => {
    setWaitlistBusyId(entry.id);
    try {
      await schedulingService.leaveWaitlist(entry.id);
      setLeaveTarget(null);
      success('Removed from the waitlist.');
      await reloadWaitlist();
    } finally {
      setWaitlistBusyId(null);
    }
  };

  const activeWaitlist = (waitlist || []).filter((e) => e.status === 'WAITING' || e.status === 'OFFERED');
  const latestVitals = selected?.vitalSigns?.[0];

  return (
    <PageTransition>
      <ToastContainer toasts={toasts} onClose={removeToast} />
      <div className="space-y-6">
        {/* Hero */}
        <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-sky-500 via-cyan-500 to-teal-400 text-white p-6 sm:p-7 shadow-elevation-3">
          <AmbientOrbs />
          <div className="relative flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-widest text-white/70">
                {new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}
              </p>
              <h1 className="text-2xl sm:text-3xl font-bold font-headline mt-1">Reception · Live Patient Flow</h1>
              <p className="text-sm text-white/80 mt-1 max-w-xl">
                Check patients in, send them to vitals, then tell them which doctor to see.
              </p>
            </div>
            <div className="flex items-center gap-2 text-xs bg-white/15 backdrop-blur px-3 py-1.5 rounded-full">
              <motion.span className="w-2 h-2 rounded-full bg-emerald-300" animate={{ opacity: [1, 0.3, 1] }} transition={{ duration: 1.6, repeat: Infinity }} />
              Live · {lastUpdated ? `updated ${lastUpdated.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' })}` : 'connecting…'}
            </div>
          </div>
          <div className="relative grid grid-cols-2 sm:grid-cols-5 gap-3 mt-6">
            {[
              { label: 'In clinic', value: stats.inClinic, icon: '🏥' },
              { label: 'Waiting vitals', value: stats.waiting, icon: '🩺' },
              { label: 'Ready for doctor', value: stats.ready, icon: '📣' },
              { label: 'With doctor / lab', value: stats.care, icon: '🧪' },
              { label: 'Completed', value: stats.done, icon: '✅' },
            ].map((s) => (
              <div key={s.label} className="rounded-2xl bg-white/15 backdrop-blur px-4 py-3 border border-white/10">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-white/75 uppercase tracking-wide">
                  <span>{s.icon}</span>
                  {s.label}
                </div>
                <AnimatedNumber value={s.value} className="text-2xl font-bold font-headline mt-0.5 block" />
              </div>
            ))}
          </div>
        </div>

        {handoff && (
          <motion.div
            initial={{ opacity: 0, y: -10, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            className="relative overflow-hidden rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-5 flex items-start gap-4"
          >
            <Confetti seed={handoff.visit.id.length} />
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-emerald-400 to-teal-400 text-white flex items-center justify-center flex-shrink-0 text-lg">📣</div>
            <div className="flex-1 min-w-0">
              <p className="font-bold text-emerald-900 dark:text-emerald-200">
                Please tell {handoff.visit.patient ? fullName(handoff.visit.patient) : 'the patient'} to see {handoff.doctorName}
              </p>
              <p className="text-sm text-emerald-700 dark:text-emerald-300 mt-0.5">
                They have been checked in for vitals and assigned. Their consultation room is waiting.
              </p>
            </div>
            <button onClick={() => setHandoff(null)} className="text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:underline">
              Dismiss
            </button>
          </motion.div>
        )}

        {/* Filters */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex flex-wrap gap-1.5 bg-neutral-100 dark:bg-neutral-900 p-1 rounded-2xl">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                onClick={() => setFilter(f.key)}
                className={`relative px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                  filter === f.key ? 'text-white' : 'text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white'
                }`}
              >
                {filter === f.key && (
                  <motion.span layoutId="fd-filter-pill" className="absolute inset-0 rounded-xl bg-gradient-to-r from-sky-500 to-cyan-500" transition={{ type: 'spring', stiffness: 380, damping: 32 }} />
                )}
                <span className="relative">
                  {f.label} <span className={filter === f.key ? 'text-white/80' : 'text-neutral-400'}>{counts[f.key] ?? 0}</span>
                </span>
              </button>
            ))}
          </div>
          <div className="relative flex-1 min-w-[200px] max-w-xs ml-auto">
            <svg className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-4.35-4.35M17 11a6 6 0 11-12 0 6 6 0 0112 0z" />
            </svg>
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name or patient ID" className={`${inputCls} pl-9`} />
          </div>
          <button
            onClick={() => refresh(true)}
            className="px-3.5 py-2.5 rounded-xl text-xs font-semibold border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-800 transition-colors"
          >
            Refresh
          </button>
        </div>

        {/* Queue */}
        {loading ? (
          <div className="space-y-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-100 dark:border-neutral-800 p-5 flex items-center gap-4">
                <Skeleton className="w-11 h-11 rounded-xl" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-4 w-40" />
                  <Skeleton className="h-3 w-56" />
                </div>
                <Skeleton className="h-6 w-24 rounded-full" />
              </div>
            ))}
          </div>
        ) : error ? (
          <ErrorPanel message={error} onRetry={() => refresh(false)} />
        ) : visible.length === 0 ? (
          <EmptyState
            icon="🛎️"
            title={today.length === 0 ? 'No patients checked in today yet' : 'Nothing in this view'}
            description={today.length === 0 ? 'Register a walk-in or check in an appointment to start the queue.' : 'Try another filter or clear the search.'}
          />
        ) : (
          <motion.div variants={staggerContainer} initial="hidden" animate="show" className="space-y-3">
            <AnimatePresence mode="popLayout">
              {visible.map((v) => {
                const p = v.patient;
                const hmo = p?.patientProfile?.hmoProvider;
                return (
                  <MotionCard
                    key={v.id}
                    onClick={() => { setSelectedId(v.id); setShowCancel(false); }}
                    className="group rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-100 dark:border-neutral-800 p-4 sm:p-5 shadow-elevation-1 hover:shadow-elevation-3 hover:border-sky-200 dark:hover:border-sky-800/60 transition-all cursor-pointer"
                  >
                    <div className="flex items-center gap-4">
                      <PatientAvatar first={p?.firstName} last={p?.lastName} tone="from-sky-400 to-cyan-400" />
                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-bold text-neutral-900 dark:text-white truncate">{p ? fullName(p) : 'Unknown patient'}</p>
                          {hmo && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60">
                              HMO · {hmo}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 truncate">
                          {p?.patientProfile?.patientId || '—'}
                          {ageFrom(p?.dateOfBirth) != null ? ` · Age ${ageFrom(p?.dateOfBirth)}` : ''}
                          {v.reason ? ` · ${v.reason}` : ''}
                          {` · Checked in ${whenTime(v.checkedInAt)}`}
                        </p>
                      </div>
                      <div className="hidden md:block flex-shrink-0">
                        <JourneyRail status={v.status} compact />
                      </div>
                      <StatusPill status={v.status} label={visitStatusLabel[v.status] || v.status} pulse={!['COMPLETED', 'CANCELLED'].includes(v.status)} />
                      <svg className="w-4 h-4 text-neutral-300 dark:text-neutral-600 group-hover:text-sky-400 group-hover:translate-x-0.5 transition-all flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                      </svg>
                    </div>
                  </MotionCard>
                );
              })}
            </AnimatePresence>
          </motion.div>
        )}


        {/* Waitlist */}
        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-100 dark:border-neutral-800 shadow-elevation-1 overflow-hidden"
        >
          <button
            onClick={() => setShowWaitlist((v) => !v)}
            aria-expanded={showWaitlist}
            aria-label="Toggle waitlist"
            className="w-full flex items-center justify-between gap-3 px-5 py-4 text-left hover:bg-neutral-50 dark:hover:bg-neutral-800/40 transition-colors"
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-400 to-orange-400 text-white flex items-center justify-center flex-shrink-0">🎟️</div>
              <div>
                <p className="font-bold text-neutral-900 dark:text-white text-sm">Waitlist</p>
                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                  {activeWaitlist.length === 0 ? 'No one waiting for a slot' : `${activeWaitlist.length} patient${activeWaitlist.length === 1 ? '' : 's'} waiting · ${activeWaitlist.filter((e) => e.status === 'OFFERED').length} offered a freed slot`}
                </p>
              </div>
            </div>
            <motion.svg animate={{ rotate: showWaitlist ? 180 : 0 }} className="w-4 h-4 text-neutral-400 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
            </motion.svg>
          </button>
          <AnimatePresence initial={false}>
            {showWaitlist && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.25, ease: 'easeInOut' }}
                className="overflow-hidden"
              >
                <div className="px-5 pb-5 pt-1">
                  <WaitlistPanel
                    entries={activeWaitlist}
                    loading={waitlistLoading && !waitlist}
                    showPatient
                    busyId={waitlistBusyId}
                    onBook={(entry) => setWaitlistBooking(entry)}
                    onLeave={(entry) => setLeaveTarget(entry)}
                  />
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.section>

        {/* Visit detail flyout */}
        <Flyout
          open={!!selected}
          onClose={() => setSelectedId(null)}
          widthClass="max-w-lg"
          title={selected?.patient ? fullName(selected.patient) : 'Visit'}
          subtitle={selected ? `${selected.patient?.patientProfile?.patientId || ''} · Checked in ${whenTime(selected.checkedInAt)}` : ''}
        >
          {selected && (
            <motion.div variants={fadeUp} initial="hidden" animate="show" className="space-y-6">
              <div className="relative overflow-hidden rounded-2xl bg-neutral-50 dark:bg-neutral-800/60 p-4 border border-neutral-100 dark:border-neutral-800">
                <JourneyRail status={selected.status} />
              </div>

              <div className="grid grid-cols-2 gap-3 text-sm">
                <div className="rounded-xl bg-neutral-50 dark:bg-neutral-800/60 p-3">
                  <p className="text-[11px] uppercase tracking-wide font-semibold text-neutral-400">Status</p>
                  <div className="mt-1"><StatusPill status={selected.status} label={visitStatusLabel[selected.status] || selected.status} /></div>
                </div>
                <div className="rounded-xl bg-neutral-50 dark:bg-neutral-800/60 p-3">
                  <p className="text-[11px] uppercase tracking-wide font-semibold text-neutral-400">Reason for visit</p>
                  <p className="font-medium text-neutral-800 dark:text-neutral-100 mt-1">{selected.reason || '—'}</p>
                </div>
                <div className="rounded-xl bg-neutral-50 dark:bg-neutral-800/60 p-3">
                  <p className="text-[11px] uppercase tracking-wide font-semibold text-neutral-400">Phone</p>
                  <p className="font-medium text-neutral-800 dark:text-neutral-100 mt-1">{selected.patient?.phone || '—'}</p>
                </div>
                <div className="rounded-xl bg-neutral-50 dark:bg-neutral-800/60 p-3">
                  <p className="text-[11px] uppercase tracking-wide font-semibold text-neutral-400">HMO / Insurance</p>
                  <p className="font-medium text-neutral-800 dark:text-neutral-100 mt-1">
                    {selected.patient?.patientProfile?.hmoProvider || 'Self-paying / none'}
                  </p>
                  {selected.patient?.patientProfile?.hmoMemberId && (
                    <p className="text-[11px] text-neutral-400 mt-0.5">Member ID {selected.patient.patientProfile.hmoMemberId}</p>
                  )}
                </div>
              </div>

              {latestVitals && (
                <div className="rounded-2xl border border-emerald-200 dark:border-emerald-800/60 p-4">
                  <p className="text-xs font-bold uppercase tracking-wide text-emerald-700 dark:text-emerald-300 mb-3">🩺 Latest vitals · {whenTime(latestVitals.recordedAt)}</p>
                  <div className="grid grid-cols-4 gap-2 text-center">
                    {[
                      { l: 'Temp', v: latestVitals.temperature != null ? `${latestVitals.temperature}°` : '—' },
                      { l: 'BP', v: latestVitals.systolicBP && latestVitals.diastolicBP ? `${latestVitals.systolicBP}/${latestVitals.diastolicBP}` : '—' },
                      { l: 'Pulse', v: latestVitals.heartRate != null ? `${latestVitals.heartRate}` : '—' },
                      { l: 'SpO₂', v: latestVitals.oxygenSaturation != null ? `${latestVitals.oxygenSaturation}%` : '—' },
                    ].map((m) => (
                      <div key={m.l} className="rounded-xl bg-emerald-50 dark:bg-emerald-950/30 py-2">
                        <p className="text-[10px] uppercase font-semibold text-emerald-600 dark:text-emerald-400">{m.l}</p>
                        <p className="text-sm font-bold text-neutral-800 dark:text-white">{m.v}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {selected.status === 'WAITING' && !selected.triagedAt && (
                <div className="rounded-2xl border border-dashed border-amber-300 dark:border-amber-800 bg-amber-50/60 dark:bg-amber-950/20 p-4 text-sm text-amber-800 dark:text-amber-300">
                  <p className="font-semibold">Patient is at the nursing station</p>
                  <p className="text-xs mt-0.5 opacity-80">Vitals must be recorded by a nurse before you can direct the patient to a doctor.</p>
                </div>
              )}

              {selected.status === 'TRIAGED' && (
                <div className="space-y-3">
                  <Field label="Tell the patient which doctor to see" required>
                    <select value={doctorId} onChange={(e) => setDoctorId(e.target.value)} className={inputCls}>
                      <option value="">Select a doctor…</option>
                      {doctors.map((d) => (
                        <option key={d.id} value={d.id}>
                          Dr. {fullName(d)}{d.doctorProfile?.specialization ? ` · ${d.doctorProfile.specialization}` : ''}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <motion.button
                    whileHover={{ scale: 1.015 }}
                    whileTap={{ scale: 0.98 }}
                    onClick={handleAssign}
                    disabled={assigning}
                    className="w-full py-3.5 rounded-2xl font-bold text-white bg-gradient-to-r from-sky-500 to-cyan-500 hover:from-sky-600 hover:to-cyan-600 shadow-elevation-2 disabled:opacity-60 flex items-center justify-center gap-2"
                  >
                    {assigning ? (
                      <>
                        <svg className="animate-spin w-4 h-4" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" /></svg>
                        Assigning…
                      </>
                    ) : (
                      <>📣 Send patient to doctor</>
                    )}
                  </motion.button>
                </div>
              )}

              {selected.status === 'ASSIGNED' && selected.doctor && (
                <div className="rounded-2xl border border-indigo-200 dark:border-indigo-800/60 bg-indigo-50 dark:bg-indigo-950/30 p-4 text-sm text-indigo-800 dark:text-indigo-200">
                  <p className="font-semibold">Patient has been told to see Dr. {fullName(selected.doctor)}</p>
                  <p className="text-xs mt-0.5 opacity-80">{selected.doctor.doctorProfile?.specialization || 'General practice'} · waiting for the doctor to start the consultation.</p>
                </div>
              )}

              {['IN_CONSULTATION', 'IN_LAB', 'AWAITING_REVIEW', 'AWAITING_PHARMACY'].includes(selected.status) && selected.doctor && (
                <div className="rounded-2xl border border-violet-200 dark:border-violet-800/60 bg-violet-50 dark:bg-violet-950/30 p-4 text-sm text-violet-800 dark:text-violet-200">
                  <p className="font-semibold">Currently with Dr. {fullName(selected.doctor)}</p>
                  <p className="text-xs mt-0.5 opacity-80">
                    {selected.status === 'IN_CONSULTATION' && 'Consultation in progress.'}
                    {selected.status === 'IN_LAB' && 'Sent to the laboratory for tests.'}
                    {selected.status === 'AWAITING_REVIEW' && 'Lab results are ready — doctor reviewing with the patient.'}
                    {selected.status === 'AWAITING_PHARMACY' && 'Consultation signed. The patient is collecting medication from the pharmacy.'}
                  </p>
                </div>
              )}

              {!['COMPLETED', 'CANCELLED'].includes(selected.status) && (
                <div className="pt-2 border-t border-neutral-100 dark:border-neutral-800">
                  <button onClick={() => setShowCancel(true)} className="text-xs font-semibold text-rose-600 dark:text-rose-400 hover:underline">
                    Cancel this visit…
                  </button>
                </div>
              )}
            </motion.div>
          )}
        </Flyout>

        <ConfirmActionModal
          open={showCancel && !!selected}
          title="Cancel this visit?"
          subject={selected ? `${selected.patient ? fullName(selected.patient) : 'Patient'}${selected.patient?.patientProfile?.patientId ? ` · ${selected.patient.patientProfile.patientId}` : ''} · ${visitStatusLabel[selected.status] || selected.status}` : undefined}
          description="The visit is closed as cancelled and the patient is removed from the active queue."
          consequences={[
            'The patient leaves the active queue and any doctor assignment is released.',
            'Any consultation or billing started from this visit is not automatically reversed.',
            'The visit stays on record as cancelled — a fresh check-in is needed to see the patient again.',
          ]}
          reason={{ label: 'Reason for cancelling', placeholder: 'e.g. Patient left without being seen', maxLength: 200 }}
          confirmLabel="Cancel visit"
          busyLabel="Cancelling…"
          cancelLabel="Keep visit"
          errorFallback="Could not cancel this visit."
          onClose={() => setShowCancel(false)}
          onConfirm={handleCancel}
        />

        <ConfirmActionModal
          open={leaveTarget !== null}
          tone="warning"
          title="Take this patient off the waitlist?"
          subject={leaveTarget ? `${leaveTarget.patient ? fullName(leaveTarget.patient) : 'Patient'}${leaveTarget.doctor ? ` · Dr. ${fullName(leaveTarget.doctor)}` : ''}` : undefined}
          description="The request is removed and the patient is no longer offered a freed slot for it."
          consequences={[
            'The patient is taken off the waiting list for this request.',
            'Any slot offer already sent is withdrawn.',
            'If they still want to be seen, they have to join the waitlist again.',
          ]}
          confirmLabel="Remove from waitlist"
          busyLabel="Removing…"
          cancelLabel="Keep on waitlist"
          errorFallback="Could not update the waitlist."
          onClose={() => setLeaveTarget(null)}
          onConfirm={() => (leaveTarget ? handleLeaveWaitlist(leaveTarget) : Promise.resolve())}
        />

        <BookingModal
          open={waitlistBooking !== null}
          mode="waitlist"
          doctors={doctors}
          entry={waitlistBooking}
          onClose={() => setWaitlistBooking(null)}
          onDone={() => { void reloadWaitlist(); void refresh(true); }}
        />
      </div>
    </PageTransition>
  );
};
