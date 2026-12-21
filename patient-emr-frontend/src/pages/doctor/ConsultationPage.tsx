import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ToastContainer, useToast } from '../../components/Toast';
import { EmptyState } from '../../components/dashboard/EmptyState';
import {
  AnimatePresence,
  AnimatedNumber,
  ErrorPanel,
  Flyout,
  MotionCard,
  PageLoader,
  PageTransition,
  fadeUp,
  motion,
  staggerContainer,
} from '../../components/motion';
import { useApi } from '../../hooks/useApi';
import { useLiveData } from '../../hooks/useLiveData';
import {
  Consultation,
  consultationService,
  patientService,
  apiMessage,
  fullName,
  PatientOverview,
  UserBrief,
  Visit,
  visitService,
  visitStatusLabel,
  toDateInput,
} from '../../services/emrService';
import { PatientAvatar, StatusPill, ageFrom, whenTime } from '../clinical/ui';
import { LabOrderPanel, labHasOutstanding } from './LabOrderPanel';
import { PrescriptionPanel } from './PrescriptionPanel';

type ConsultStep = 'select' | 'active' | 'complete';

const ACTIVE_VISIT_STATUSES: Visit['status'][] = ['ASSIGNED', 'IN_CONSULTATION', 'IN_LAB', 'AWAITING_REVIEW'];

const formatDay = (value?: string | null) => {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
};

const initials = (name: string) =>
  name.split(' ').map((n) => n[0]).join('').slice(0, 2).toUpperCase() || '?';

const composeNotes = (notes: string, prescription: string) =>
  [notes.trim(), prescription.trim() ? `Prescription / Treatment Plan:\n${prescription.trim()}` : '']
    .filter(Boolean)
    .join('\n\n');

const inputClass =
  'w-full px-3 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-sm text-neutral-900 dark:text-white placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-purple-500/40 focus:border-purple-400 transition-all';

export const ConsultationPage: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { toasts, success, error: toastError, removeToast } = useToast();

  const [step, setStep] = useState<ConsultStep>('select');
  const [selectedPatient, setSelectedPatient] = useState<UserBrief | null>(null);
  const [consultationId, setConsultationId] = useState<string | null>(null);
  const [startingId, setStartingId] = useState<string | null>(null);
  const [visit, setVisit] = useState<Visit | null>(null);
  const [resuming, setResuming] = useState(false);
  const [labBusy, setLabBusy] = useState(false);
  const [resumeError, setResumeError] = useState('');
  const [record, setRecord] = useState<Consultation | null>(null);
  const [patientQuery, setPatientQuery] = useState('');

  const [notes, setNotes] = useState('');
  const [diagnosis, setDiagnosis] = useState('');
  const [chiefComplaint, setChiefComplaint] = useState('');
  const [prescription, setPrescription] = useState('');
  const [followUpDate, setFollowUpDate] = useState('');
  const [lastSaved, setLastSaved] = useState<Date | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isCompleting, setIsCompleting] = useState(false);

  const { data: patients, loading, error, reload } = useApi<UserBrief[]>(() => patientService.list({ limit: 100 }), []);
  const { data: visits, refresh: refreshVisits } = useLiveData<Visit[]>(() => visitService.list(), [], 15000);
  const {
    data: history,
    loading: historyLoading,
    error: historyError,
    reload: reloadHistory,
  } = useApi<Consultation[]>(() => consultationService.list(), []);

  const clinicVisits = useMemo(
    () => (visits || []).filter((v) => ACTIVE_VISIT_STATUSES.includes(v.status)),
    [visits]
  );
  const records = useMemo(() => {
    const list = history || [];
    return [...list].sort((a, b) => {
      if (a.status !== b.status) return a.status === 'completed' ? -1 : 1;
      return new Date(b.completedAt || b.startedAt || 0).getTime() - new Date(a.completedAt || a.startedAt || 0).getTime();
    });
  }, [history]);
  const signedCount = records.filter((c) => c.status === 'completed').length;
  const filteredClinicVisits = useMemo(
    () =>
      clinicVisits.filter((v) => {
        const p = v.patient;
        if (!p) return false;
        const q = patientQuery.trim().toLowerCase();
        if (!q) return true;
        return `${p.firstName} ${p.lastName}`.toLowerCase().includes(q) || (p.patientProfile?.patientId || '').toLowerCase().includes(q);
      }),
    [clinicVisits, patientQuery]
  );
  const patientMatches = useMemo(() => {
    const q = patientQuery.trim().toLowerCase();
    if (!q) return [];
    return (patients || [])
      .filter((p) => `${p.firstName} ${p.lastName}`.toLowerCase().includes(q) || (p.patientProfile?.patientId || '').toLowerCase().includes(q))
      .slice(0, 8);
  }, [patients, patientQuery]);

  const selectedPatientId = selectedPatient?.id || null;
  const {
    data: overview,
    loading: overviewLoading,
    error: overviewError,
    reload: reloadOverview,
  } = useApi<PatientOverview | null>(
    () => (selectedPatientId ? patientService.overview(selectedPatientId) : Promise.resolve(null)),
    [selectedPatientId]
  );

  const latest = useRef({ chiefComplaint, notes, diagnosis, prescription, followUpDate, consultationId });
  latest.current = { chiefComplaint, notes, diagnosis, prescription, followUpDate, consultationId };

  const preselectHandled = useRef(false);
  const routeState = location.state as { patientId?: string; visitId?: string; consultationId?: string } | null;
  const preselectId = routeState?.patientId;
  const routeVisitId = routeState?.visitId || null;

  const resetForm = () => {
    setNotes('');
    setDiagnosis('');
    setChiefComplaint('');
    setPrescription('');
    setFollowUpDate('');
    setLastSaved(null);
  };

  // Opens a visit that has already been triaged and assigned to this doctor.
  const openVisit = async (v: Visit) => {
    if (startingId) return;
    setStartingId(v.id);
    try {
      if (v.status === 'ASSIGNED') {
        const res = await visitService.start(v.id);
        navigate('/doctor/consultations', { state: { visitId: v.id, consultationId: res.data.consultation.id } });
      } else {
        navigate('/doctor/consultations', { state: { visitId: v.id, consultationId: v.consultation?.id } });
      }
      void refreshVisits(true);
    } catch (err) {
      toastError(apiMessage(err, 'Could not start the consultation.'));
      void refreshVisits(true);
    } finally {
      setStartingId(null);
    }
  };

  const handleStart = async (patient: UserBrief) => {
    if (startingId) return;
    const activeVisit = (visits || []).find(
      (v) => v.patientId === patient.id && ACTIVE_VISIT_STATUSES.includes(v.status)
    );
    if (activeVisit) {
      await openVisit(activeVisit);
      return;
    }
    setStartingId(patient.id);
    try {
      // The server binds the consultation to the patient's active visit and refuses when there is none.
      const res = await consultationService.create({ patientId: patient.id });
      const created = res?.data?.consultation;
      if (!created?.id) throw new Error('The server did not return a consultation.');
      const fullVisit = created.visit?.id ? await visitService.get(created.visit.id) : null;
      setVisit(fullVisit);
      setSelectedPatient(patient);
      setConsultationId(created.id);
      setChiefComplaint(created.chiefComplaint || '');
      setDiagnosis(created.diagnosis || '');
      setNotes(created.notes || '');
      setPrescription('');
      setFollowUpDate(created.followUpDate ? toDateInput(new Date(created.followUpDate)) : '');
      setLastSaved(null);
      setStep('active');
      void refreshVisits(true);
    } catch (err) {
      toastError(apiMessage(err, 'Failed to start consultation.'));
    } finally {
      setStartingId(null);
    }
  };

  // Resume a front-desk visit handed over from the clinic queue.
  useEffect(() => {
    if (!routeVisitId) return;
    let cancelled = false;
    setResuming(true);
    setResumeError('');
    visitService
      .get(routeVisitId)
      .then((v) => {
        if (cancelled) return;
        setVisit(v);
        if (v.patient) {
          setSelectedPatient({ ...(v.patient as unknown as UserBrief) });
        }
        setConsultationId(routeState?.consultationId || v.consultation?.id || null);
        setChiefComplaint(v.consultation?.chiefComplaint || v.reason || '');
        setDiagnosis(v.consultation?.diagnosis || '');
        setNotes(v.consultation?.notes || '');
        setPrescription('');
        setFollowUpDate(v.consultation?.followUpDate ? toDateInput(new Date(v.consultation.followUpDate)) : '');
        setLastSaved(null);
        setStep('active');
      })
      .catch((err) => {
        if (!cancelled) setResumeError(apiMessage(err, 'Could not open this visit.'));
      })
      .finally(() => {
        if (!cancelled) setResuming(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeVisitId]);

  // Pre-select a patient passed from the Patients page.
  useEffect(() => {
    if (routeVisitId) return;
    if (!preselectId || preselectHandled.current || !patients) return;
    const match = patients.find((p) => p.id === preselectId);
    if (match) {
      preselectHandled.current = true;
      void handleStart(match);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patients, preselectId]);

  // Auto-save every 30 seconds while a consultation is active.
  useEffect(() => {
    if (step !== 'active') return;
    const timer = setInterval(async () => {
      const cur = latest.current;
      if (!cur.consultationId) return;
      if (!cur.chiefComplaint.trim() && !cur.notes.trim() && !cur.diagnosis.trim() && !cur.prescription.trim() && !cur.followUpDate) return;
      setIsSaving(true);
      try {
        await consultationService.update(cur.consultationId, {
          chiefComplaint: cur.chiefComplaint.trim(),
          diagnosis: cur.diagnosis.trim(),
          notes: composeNotes(cur.notes, cur.prescription),
          followUpDate: cur.followUpDate || null,
        });
        setLastSaved(new Date());
      } catch {
        // Silent retry on the next tick; the indicator keeps the last successful save time.
      } finally {
        setIsSaving(false);
      }
    }, 30000);
    return () => clearInterval(timer);
  }, [step]);

  // Save the draft consultation right before the patient leaves for the lab, so clinical notes are never lost.
  const flushConsultationDraft = async () => {
    if (!consultationId) return;
    const cur = latest.current;
    if (!cur.chiefComplaint.trim() && !cur.notes.trim() && !cur.diagnosis.trim() && !cur.prescription.trim() && !cur.followUpDate) return;
    try {
      await consultationService.update(consultationId, {
        chiefComplaint: cur.chiefComplaint.trim(),
        diagnosis: cur.diagnosis.trim(),
        notes: composeNotes(cur.notes, cur.prescription),
        followUpDate: cur.followUpDate || null,
      });
      setLastSaved(new Date());
    } catch {
      // Don't block the lab order if the draft save fails — the auto-save will retry.
    }
  };

  const handleManualSave = async () => {
    if (!consultationId) return;
    setIsSaving(true);
    try {
      await consultationService.update(consultationId, {
        chiefComplaint: chiefComplaint.trim(),
        diagnosis: diagnosis.trim(),
        notes: composeNotes(notes, prescription),
        followUpDate: followUpDate || null,
      });
      setLastSaved(new Date());
      success('Consultation saved.');
    } catch (err) {
      toastError(apiMessage(err, 'Failed to save consultation.'));
    } finally {
      setIsSaving(false);
    }
  };

  const handleComplete = async () => {
    if (!consultationId || !chiefComplaint.trim()) return;
    setIsCompleting(true);
    try {
      const fields = {
        chiefComplaint: chiefComplaint.trim(),
        diagnosis: diagnosis.trim(),
        notes: composeNotes(notes, prescription),
        followUpDate: followUpDate || null,
      };
      if (visit) {
        // Visit-bound consultations are signed through the visit endpoint, which enforces lab review.
        await consultationService.update(consultationId, fields);
        const res = await visitService.complete(visit.id, { diagnosis: fields.diagnosis, notes: fields.notes });
        setVisit((prev) => (prev ? { ...res.data.visit, patient: prev.patient } : res.data.visit));
        success(
          res.data.visit.status === 'AWAITING_PHARMACY'
            ? 'Visit signed. Medication is with the pharmacy — the patient collects it once paid (or HMO-approved).'
            : 'Visit completed. The consultation is signed and saved to the patient record.'
        );
      } else {
        await consultationService.update(consultationId, { ...fields, status: 'completed' });
        success('Consultation completed and saved to the patient record.');
      }
      setStep('complete');
      void reloadHistory();
      void refreshVisits(true);
    } catch (err) {
      toastError(apiMessage(err, 'Failed to complete consultation.'));
    } finally {
      setIsCompleting(false);
    }
  };

  const handleCancel = () => {
    setStep('select');
    setSelectedPatient(null);
    setConsultationId(null);
    setVisit(null);
    resetForm();
    if (routeState?.visitId || routeState?.patientId) {
      // Clear the hand-off state so the same visit can be opened again from the list.
      navigate('/doctor/consultations', { state: null, replace: true });
    }
    void reloadHistory();
    void refreshVisits(true);
  };

  if (resuming) return <PageLoader label="Opening visit…" />;
  if (resumeError) {
    return (
      <ErrorPanel
        message={resumeError}
        onRetry={() => {
          setResumeError('');
          setVisit(null);
          setStep('select');
        }}
      />
    );
  }
  if (loading) return <PageLoader label="Loading patients…" />;
  if (error) return <ErrorPanel message={error} onRetry={reload} />;

  const vitals = overview?.latestVitals || overview?.vitals?.[0] || null;
  const conditions = Array.from(
    new Set((overview?.consultations || []).map((c) => (c.diagnosis || '').trim()).filter(Boolean))
  ).slice(0, 4);
  const medications = (overview?.prescriptions || []).filter((rx) => rx.isActive).slice(0, 5);

  return (
    <PageTransition>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold font-headline text-neutral-900 dark:text-white">Consultations</h1>
          <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-0.5">Conduct and document patient consultations</p>
        </div>

        <AnimatePresence mode="wait">
          {/* Step: Select patient */}
          {step === 'select' && (
            <motion.div key="select" variants={staggerContainer} initial="hidden" animate="show" exit="exit" className="space-y-5">
              {/* Counts */}
              <motion.div variants={fadeUp} className="grid grid-cols-3 gap-3">
                {[
                  { label: 'In your clinic', value: clinicVisits.length, tone: 'from-violet-500 to-indigo-500' },
                  { label: 'Signed records', value: signedCount, tone: 'from-emerald-500 to-teal-500' },
                  { label: 'All records', value: records.length, tone: 'from-sky-500 to-cyan-500' },
                ].map((tile) => (
                  <div key={tile.label} className="relative overflow-hidden rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-100 dark:border-neutral-800 p-4 shadow-elevation-1">
                    <div className={`absolute inset-x-0 top-0 h-1 bg-gradient-to-r ${tile.tone}`} />
                    <p className="text-[11px] uppercase tracking-wide font-semibold text-neutral-400">{tile.label}</p>
                    <p className="text-2xl font-bold font-headline text-neutral-900 dark:text-white mt-1">
                      <AnimatedNumber value={tile.value} />
                    </p>
                  </div>
                ))}
              </motion.div>

              {/* Clinic queue */}
              <motion.div variants={fadeUp} className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-5 shadow-elevation-1">
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                  <div>
                    <h2 className="font-bold text-neutral-800 dark:text-neutral-100 flex items-center gap-2">
                      <span className="relative flex h-2 w-2">
                        <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-60 animate-ping" />
                        <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
                      </span>
                      In the clinic now
                    </h2>
                    <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">Patients triaged and assigned to you by the front desk. Starting one opens their visit record.</p>
                  </div>
                  <input
                    value={patientQuery}
                    onChange={(e) => setPatientQuery(e.target.value)}
                    placeholder="Search name or patient ID…"
                    className={`${inputClass} sm:w-64`}
                  />
                </div>

                {clinicVisits.length === 0 ? (
                  <EmptyState icon="🩺" title="No patients waiting" description="Patients appear here as soon as reception checks them in and assigns them to you." />
                ) : filteredClinicVisits.length === 0 ? (
                  <p className="text-sm text-neutral-500 dark:text-neutral-400 py-6 text-center">No one in your clinic matches “{patientQuery}”.</p>
                ) : (
                  <motion.div variants={staggerContainer} initial="hidden" animate="show" className="grid md:grid-cols-2 gap-3">
                    {filteredClinicVisits.map((v) => {
                      const p = v.patient;
                      const isStarting = startingId === v.id;
                      return (
                        <MotionCard
                          key={v.id}
                          onClick={() => void openVisit(v)}
                          className="flex items-center gap-3 p-4 rounded-xl bg-neutral-50 dark:bg-neutral-800/50 border border-transparent hover:border-violet-200 dark:hover:border-violet-800/60 hover:bg-violet-50/60 dark:hover:bg-violet-950/20 transition-colors cursor-pointer"
                        >
                          <PatientAvatar first={p?.firstName} last={p?.lastName} tone="from-violet-500 to-indigo-400" />
                          <div className="flex-1 min-w-0">
                            <p className="font-bold text-neutral-800 dark:text-neutral-100 truncate">{fullName(p)}</p>
                            <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
                              {v.reason ? v.reason : 'Walk-in'} · checked in {whenTime(v.checkedInAt)}
                            </p>
                          </div>
                          <div className="flex flex-col items-end gap-1.5 flex-shrink-0">
                            <StatusPill status={v.status} label={visitStatusLabel[v.status]} pulse={v.status === 'ASSIGNED'} />
                            <span className="text-[11px] font-semibold text-violet-500">
                              {isStarting ? 'Opening…' : v.status === 'ASSIGNED' ? 'Start consultation' : v.status === 'IN_LAB' ? 'In lab' : 'Resume'} →
                            </span>
                          </div>
                        </MotionCard>
                      );
                    })}
                  </motion.div>
                )}

                {patientQuery.trim() && patientMatches.length > 0 && (
                  <div className="mt-4 pt-4 border-t border-neutral-100 dark:border-neutral-800">
                    <p className="text-[11px] uppercase tracking-wide font-semibold text-neutral-400 mb-2">Other patients — must be checked in first</p>
                    <div className="flex flex-wrap gap-2">
                      {patientMatches.map((p) => (
                        <button
                          key={p.id}
                          onClick={() => { setPatientQuery(''); void handleStart(p); }}
                          disabled={!!startingId}
                          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full border border-neutral-200 dark:border-neutral-700 text-xs font-medium text-neutral-600 dark:text-neutral-300 hover:border-violet-300 hover:text-violet-600 dark:hover:text-violet-300 transition-colors disabled:opacity-50"
                        >
                          {fullName(p)}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </motion.div>

              {/* Records */}
              <motion.div variants={fadeUp} className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-5 shadow-elevation-1">
                <div className="mb-4">
                  <h2 className="font-bold text-neutral-800 dark:text-neutral-100">Consultation records</h2>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">Every consultation you have documented. Tap a row to read the full record.</p>
                </div>
                {historyLoading ? (
                  <PageLoader label="Loading records…" />
                ) : historyError ? (
                  <ErrorPanel message={historyError} onRetry={reloadHistory} />
                ) : records.length === 0 ? (
                  <EmptyState icon="📋" title="No consultation records yet" description="Signed consultations will be listed here and in the patient's portal." />
                ) : (
                  <motion.div variants={staggerContainer} initial="hidden" animate="show" className="divide-y divide-neutral-100 dark:divide-neutral-800">
                    {records.map((c) => {
                      const cp = c.patientProfile?.user;
                      const signed = c.status === 'completed';
                      return (
                        <MotionCard
                          key={c.id}
                          onClick={() => setRecord(c)}
                          className="flex items-center gap-3 py-3.5 px-2 -mx-2 rounded-xl hover:bg-neutral-50 dark:hover:bg-neutral-800/50 transition-colors cursor-pointer"
                        >
                          <PatientAvatar first={cp?.firstName} last={cp?.lastName} size="sm" tone={signed ? 'from-emerald-500 to-teal-400' : 'from-violet-500 to-indigo-400'} />
                          <div className="flex-1 min-w-0">
                            <p className="font-semibold text-sm text-neutral-800 dark:text-neutral-100 truncate">{fullName(cp)}</p>
                            <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
                              {c.chiefComplaint ? c.chiefComplaint : 'No chief complaint recorded'}
                              {c.diagnosis ? ` · ${c.diagnosis}` : ''}
                            </p>
                          </div>
                          <div className="hidden sm:block text-right flex-shrink-0">
                            <p className="text-xs text-neutral-500 dark:text-neutral-400">{formatDay(c.completedAt || c.startedAt)}</p>
                            <p className="text-[11px] text-neutral-400">{whenTime(c.completedAt || c.startedAt)}</p>
                          </div>
                          <StatusPill status={signed ? 'COMPLETED' : 'IN_CONSULTATION'} label={signed ? 'Signed' : 'In progress'} />
                          <svg className="w-4 h-4 text-neutral-300 dark:text-neutral-600 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                          </svg>
                        </MotionCard>
                      );
                    })}
                  </motion.div>
                )}
              </motion.div>
            </motion.div>
          )}

          {/* Step: Active consultation */}
          {step === 'active' && selectedPatient && (
            <motion.div key="active" variants={fadeUp} initial="hidden" animate="show" exit="exit" className="grid lg:grid-cols-3 gap-5">
              {/* Patient info sidebar */}
              <div className="space-y-4">
                <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 shadow-elevation-1 overflow-hidden">
                  <div className="bg-gradient-to-r from-purple-500 to-indigo-400 p-4">
                    <div className="flex items-center gap-3">
                      <div className="w-12 h-12 rounded-xl bg-white/20 flex items-center justify-center text-white font-bold">
                        {initials(fullName(selectedPatient))}
                      </div>
                      <div className="min-w-0">
                        <p className="font-bold text-white truncate">{fullName(selectedPatient)}</p>
                        <p className="text-purple-100 text-xs">
                          {selectedPatient.patientProfile?.patientId || 'Patient'}
                          {ageFrom(selectedPatient.dateOfBirth) != null ? ` · Age ${ageFrom(selectedPatient.dateOfBirth)}` : ''}
                        </p>
                        {visit && (
                          <p className="text-[11px] text-white/80 mt-0.5 truncate">
                            In clinic since {new Date(visit.checkedInAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
                            {selectedPatient.patientProfile?.hmoProvider ? ` · ${selectedPatient.patientProfile.hmoProvider}` : ''}
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="p-4 space-y-3">
                    {overviewLoading ? (
                      <p className="text-xs text-neutral-500 dark:text-neutral-400">Loading patient history…</p>
                    ) : overviewError ? (
                      <ErrorPanel message={overviewError} onRetry={reloadOverview} />
                    ) : (
                      <>
                        <div>
                          <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide mb-2">Current Vitals</p>
                          <div className="grid grid-cols-2 gap-2">
                            {[
                              { label: 'BP', value: vitals?.systolicBP != null && vitals?.diastolicBP != null ? `${vitals.systolicBP}/${vitals.diastolicBP}` : '—', unit: 'mmHg' },
                              { label: 'HR', value: vitals?.heartRate != null ? String(vitals.heartRate) : '—', unit: 'bpm' },
                              { label: 'Temp', value: vitals?.temperature != null ? String(vitals.temperature) : '—', unit: '°C' },
                              { label: 'O₂', value: vitals?.oxygenSaturation != null ? String(vitals.oxygenSaturation) : '—', unit: '%' },
                            ].map((v) => (
                              <div key={v.label} className="bg-neutral-50 dark:bg-neutral-800/50 rounded-xl p-2.5 text-center">
                                <p className="text-[10px] text-neutral-500 dark:text-neutral-400">{v.label}</p>
                                <p className="text-sm font-bold font-mono text-neutral-800 dark:text-neutral-100">{v.value}</p>
                                <p className="text-[9px] text-neutral-400">{v.unit}</p>
                              </div>
                            ))}
                          </div>
                        </div>
                        <div>
                          <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide mb-1.5">Conditions</p>
                          {conditions.length === 0 ? (
                            <p className="text-xs text-neutral-500 dark:text-neutral-400">No recorded diagnoses.</p>
                          ) : (
                            <div className="flex flex-wrap gap-1">
                              {conditions.map((c) => (
                                <span key={c} className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300">{c}</span>
                              ))}
                            </div>
                          )}
                        </div>
                        <div className="p-2.5 rounded-xl bg-accent-50 dark:bg-accent-950/20 border border-accent-100 dark:border-accent-900/40">
                          <p className="text-[10px] font-semibold text-accent-700 dark:text-accent-300">⚠ Allergies</p>
                          <p className="text-xs text-neutral-700 dark:text-neutral-300 mt-0.5">{selectedPatient.patientProfile?.allergies || 'None known'}</p>
                        </div>
                        <div>
                          <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide mb-1.5">Current Medications</p>
                          {medications.length === 0 ? (
                            <p className="text-xs text-neutral-500 dark:text-neutral-400">No active medications.</p>
                          ) : (
                            <div className="space-y-1">
                              {medications.map((rx) => (
                                <div key={rx.id} className="flex items-center gap-2 text-xs text-neutral-700 dark:text-neutral-300">
                                  <span className="text-sm">💊</span>
                                  {rx.medicationName} {rx.dosage}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {/* Consultation form */}
              <div className="lg:col-span-2 space-y-4">
                {/* Auto-save indicator */}
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="w-2 h-2 rounded-full bg-secondary-500 animate-pulse" />
                    <span className="text-xs text-neutral-500 dark:text-neutral-400">
                      {isSaving ? 'Saving...' : lastSaved ? `Auto-saved at ${lastSaved.toLocaleTimeString()}` : 'Auto-saves every 30 seconds'}
                    </span>
                  </div>
                  <button onClick={handleManualSave} disabled={isSaving}
                    className="text-xs font-semibold text-purple-600 dark:text-purple-400 hover:underline disabled:opacity-50">
                    Save Now
                  </button>
                </div>

                <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 shadow-elevation-1 p-5 space-y-5">
                  <div>
                    <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-400 uppercase tracking-wide mb-2">Chief Complaint *</label>
                    <input type="text" value={chiefComplaint} onChange={(e) => setChiefComplaint(e.target.value)}
                      placeholder="Patient's primary reason for visit..."
                      className={inputClass} />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-400 uppercase tracking-wide mb-2">Consultation Notes</label>
                    <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={6}
                      placeholder="Document your clinical findings, observations, and assessment..."
                      className={`${inputClass} resize-none`} />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-400 uppercase tracking-wide mb-2">Diagnosis</label>
                    <input type="text" value={diagnosis} onChange={(e) => setDiagnosis(e.target.value)}
                      placeholder="Primary diagnosis..."
                      className={inputClass} />
                  </div>

                  <PrescriptionPanel
                    patientId={selectedPatient?.id ?? null}
                    visitId={visit?.id ?? null}
                    onToast={(kind, message) => (kind === 'success' ? success(message) : toastError(message))}
                  />

                  <div>
                    <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-400 uppercase tracking-wide mb-2">Other treatments / plan notes (optional)</label>
                    <textarea value={prescription} onChange={(e) => setPrescription(e.target.value)} rows={3}
                      placeholder="Advice, non-drug treatments, referrals or anything not on the pharmacy formulary..."
                      className={`${inputClass} resize-none`} />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-400 uppercase tracking-wide mb-2">Follow-up date (optional)</label>
                    <input type="date" value={followUpDate} onChange={(e) => setFollowUpDate(e.target.value)}
                      min={toDateInput(new Date())}
                      className={inputClass} />
                  </div>

                  {(() => {
                    const labsPending = labHasOutstanding(visit);
                    const blocked = labsPending || labBusy || visit?.status === 'IN_LAB' || visit?.status === 'AWAITING_REVIEW';
                    return (
                      <>
                        {blocked && (
                          <p className="text-xs text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 rounded-xl px-3 py-2">
                            {labBusy ? 'Finish the lab action above before completing the visit.' : 'Review all lab results above before completing this visit.'}
                          </p>
                        )}
                        <div className="flex gap-3 pt-2">
                          <button onClick={handleCancel} className="px-5 py-2.5 rounded-xl text-sm font-semibold text-neutral-600 dark:text-neutral-300 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-all">
                            Cancel
                          </button>
                          <button onClick={handleComplete} disabled={!chiefComplaint.trim() || isCompleting || blocked}
                            className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-purple-500 to-indigo-400 hover:from-purple-600 hover:to-indigo-500 shadow-elevation-2 transition-all hover:scale-[1.02] disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100">
                            {isCompleting ? (
                              <span className="flex items-center justify-center gap-2">
                                <svg className="animate-spin w-4 h-4" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" /></svg>
                                Completing...
                              </span>
                            ) : labsPending ? 'Awaiting lab results' : visit ? 'Complete Visit & Sign Consultation' : 'Complete Consultation'}
                          </button>
                        </div>
                      </>
                    );
                  })()}
                </div>

                {visit && (
                  <LabOrderPanel visit={visit} onVisitChange={setVisit} onBusyChange={setLabBusy} beforeSend={flushConsultationDraft} />
                )}
              </div>
            </motion.div>
          )}

          {/* Step: Complete */}
          {step === 'complete' && (
            <motion.div key="complete" variants={fadeUp} initial="hidden" animate="show" exit="exit" className="flex flex-col items-center justify-center min-h-[60vh] text-center">
              <div className="w-24 h-24 rounded-full bg-secondary-100 dark:bg-secondary-900/30 flex items-center justify-center mb-6">
                <svg className="w-12 h-12 text-secondary-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
              </div>
              <h2 className="text-2xl font-bold font-headline text-neutral-900 dark:text-white mb-2">Consultation Complete</h2>
              <p className="text-neutral-500 dark:text-neutral-400 mb-2">Consultation with <strong className="text-neutral-700 dark:text-neutral-300">{selectedPatient ? fullName(selectedPatient) : 'patient'}</strong> has been saved.</p>
              <p className="text-sm text-neutral-400 mb-8">The patient's record has been updated and is available in their portal.</p>
              <div className="flex gap-3">
                <button onClick={handleCancel} className="px-6 py-3 rounded-xl font-semibold text-white bg-gradient-to-r from-purple-500 to-indigo-400 hover:from-purple-600 hover:to-indigo-500 shadow-elevation-2 transition-all hover:scale-[1.02]">
                  Back to consultations
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <Flyout
          open={!!record}
          onClose={() => setRecord(null)}
          title={record ? fullName(record.patientProfile?.user) : 'Consultation record'}
          subtitle={
            record
              ? `${record.patientProfile?.patientId || 'Patient'} · ${formatDay(record.completedAt || record.startedAt)} at ${whenTime(record.completedAt || record.startedAt)}`
              : undefined
          }
          widthClass="max-w-lg"
        >
          {record && (
            <motion.div variants={staggerContainer} initial="hidden" animate="show" className="space-y-5">
              <motion.div variants={fadeUp} className="flex flex-wrap gap-2 items-center">
                <StatusPill
                  status={record.status === 'completed' ? 'COMPLETED' : 'IN_CONSULTATION'}
                  label={record.status === 'completed' ? 'Signed' : 'In progress'}
                />
                {record.visit?.status && (
                  <StatusPill status={record.visit.status} label={visitStatusLabel[record.visit.status]} />
                )}
              </motion.div>

              <motion.div variants={fadeUp} className="rounded-2xl bg-gradient-to-br from-violet-500 to-indigo-500 text-white p-4 shadow-elevation-2">
                <div className="flex items-center gap-3">
                  <PatientAvatar
                    first={record.patientProfile?.user?.firstName}
                    last={record.patientProfile?.user?.lastName}
                    tone="from-white/30 to-white/10"
                  />
                  <div className="min-w-0">
                    <p className="font-bold truncate">{fullName(record.patientProfile?.user)}</p>
                    <p className="text-xs text-white/80 truncate">
                      {[
                        record.patientProfile?.patientId,
                        ageFrom(record.patientProfile?.user?.dateOfBirth) != null
                          ? `${ageFrom(record.patientProfile?.user?.dateOfBirth)} yrs`
                          : null,
                        record.patientProfile?.bloodType ? `Blood ${record.patientProfile.bloodType}` : null,
                      ]
                        .filter(Boolean)
                        .join(' · ') || 'Patient'}
                    </p>
                  </div>
                </div>
              </motion.div>

              <motion.div variants={fadeUp} className="grid grid-cols-2 gap-3 text-sm">
                <div className="rounded-xl bg-neutral-50 dark:bg-neutral-800/60 p-3">
                  <p className="text-[11px] uppercase tracking-wide font-semibold text-neutral-400">Doctor</p>
                  <p className="font-semibold text-neutral-800 dark:text-neutral-100 mt-0.5">Dr. {fullName(record.doctorProfile?.user)}</p>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400">{record.doctorProfile?.specialization || 'General practice'}</p>
                </div>
                <div className="rounded-xl bg-neutral-50 dark:bg-neutral-800/60 p-3">
                  <p className="text-[11px] uppercase tracking-wide font-semibold text-neutral-400">Timeline</p>
                  <p className="font-semibold text-neutral-800 dark:text-neutral-100 mt-0.5">Started {whenTime(record.startedAt)}</p>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400">
                    {record.completedAt ? `Signed ${formatDay(record.completedAt)} · ${whenTime(record.completedAt)}` : 'Not yet signed'}
                  </p>
                </div>
              </motion.div>

              {[
                { label: 'Chief complaint', value: record.chiefComplaint },
                { label: 'Diagnosis', value: record.diagnosis },
                { label: 'Clinical notes', value: record.notes },
                { label: 'Follow-up', value: record.followUpDate ? formatDay(record.followUpDate) : null },
              ].map(({ label, value }) => (
                <motion.div key={label} variants={fadeUp}>
                  <p className="text-[11px] uppercase tracking-wide font-semibold text-neutral-400 mb-1.5">{label}</p>
                  <p className="text-sm text-neutral-700 dark:text-neutral-200 whitespace-pre-wrap leading-relaxed">
                    {value || <span className="text-neutral-400 italic">Not recorded</span>}
                  </p>
                </motion.div>
              ))}

              {record.labOrders && record.labOrders.length > 0 && (
                <motion.div variants={fadeUp}>
                  <p className="text-[11px] uppercase tracking-wide font-semibold text-neutral-400 mb-2">
                    Lab orders ({record.labOrders.length})
                  </p>
                  <div className="space-y-2">
                    {record.labOrders.map((o) => (
                      <div
                        key={o.id}
                        className="flex items-center justify-between gap-3 rounded-xl border border-neutral-100 dark:border-neutral-800 px-3 py-2.5"
                      >
                        <p className="text-sm text-neutral-700 dark:text-neutral-200 truncate">
                          {(o.results || []).map((r) => r.testName).join(', ') || 'Lab order'}
                        </p>
                        <StatusPill status={o.status} label={o.status.replace(/_/g, ' ').toLowerCase()} />
                      </div>
                    ))}
                  </div>
                </motion.div>
              )}
            </motion.div>
          )}
        </Flyout>

        <ToastContainer toasts={toasts} onClose={removeToast} />
      </div>
    </PageTransition>
  );
};
