import React, { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { ToastContainer, useToast } from '../../components/Toast';
import { EmptyState } from '../../components/dashboard/EmptyState';
import {
  AnimatePresence,
  ErrorPanel,
  MotionCard,
  PageLoader,
  PageTransition,
  fadeUp,
  motion,
  staggerContainer,
} from '../../components/motion';
import { useApi } from '../../hooks/useApi';
import {
  consultationService,
  patientService,
  apiMessage,
  fullName,
  PatientOverview,
  UserBrief,
  Visit,
  visitService,
} from '../../services/emrService';
import { LabOrderPanel, labHasOutstanding } from './LabOrderPanel';

type ConsultStep = 'select' | 'active' | 'complete';

const ageOf = (dob?: string | null) =>
  dob ? Math.max(0, Math.floor((Date.now() - new Date(dob).getTime()) / 31557600000)) : null;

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
  const { toasts, success, error: toastError, removeToast } = useToast();

  const [step, setStep] = useState<ConsultStep>('select');
  const [selectedPatient, setSelectedPatient] = useState<UserBrief | null>(null);
  const [consultationId, setConsultationId] = useState<string | null>(null);
  const [startingId, setStartingId] = useState<string | null>(null);
  const [visit, setVisit] = useState<Visit | null>(null);
  const [resuming, setResuming] = useState(false);
  const [labBusy, setLabBusy] = useState(false);
  const [resumeError, setResumeError] = useState('');

  const [notes, setNotes] = useState('');
  const [diagnosis, setDiagnosis] = useState('');
  const [chiefComplaint, setChiefComplaint] = useState('');
  const [prescription, setPrescription] = useState('');
  const [lastSaved, setLastSaved] = useState<Date | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isCompleting, setIsCompleting] = useState(false);

  const { data: patients, loading, error, reload } = useApi<UserBrief[]>(() => patientService.list({ limit: 100 }), []);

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

  const latest = useRef({ chiefComplaint, notes, diagnosis, prescription, consultationId });
  latest.current = { chiefComplaint, notes, diagnosis, prescription, consultationId };

  const preselectHandled = useRef(false);
  const routeState = location.state as { patientId?: string; visitId?: string; consultationId?: string } | null;
  const preselectId = routeState?.patientId;
  const routeVisitId = routeState?.visitId || null;

  const resetForm = () => {
    setNotes('');
    setDiagnosis('');
    setChiefComplaint('');
    setPrescription('');
    setLastSaved(null);
  };

  const handleStart = async (patient: UserBrief) => {
    setStartingId(patient.id);
    try {
      const res = await consultationService.create({ patientId: patient.id });
      const created = res?.data?.consultation || res?.consultation;
      if (!created?.id) throw new Error('The server did not return a consultation.');
      setSelectedPatient(patient);
      setConsultationId(created.id);
      resetForm();
      setStep('active');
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
      if (!cur.chiefComplaint.trim() && !cur.notes.trim() && !cur.diagnosis.trim() && !cur.prescription.trim()) return;
      setIsSaving(true);
      try {
        await consultationService.update(cur.consultationId, {
          chiefComplaint: cur.chiefComplaint.trim(),
          diagnosis: cur.diagnosis.trim(),
          notes: composeNotes(cur.notes, cur.prescription),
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
    if (!cur.chiefComplaint.trim() && !cur.notes.trim() && !cur.diagnosis.trim() && !cur.prescription.trim()) return;
    try {
      await consultationService.update(consultationId, {
        chiefComplaint: cur.chiefComplaint.trim(),
        diagnosis: cur.diagnosis.trim(),
        notes: composeNotes(cur.notes, cur.prescription),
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
      };
      if (visit) {
        // Visit-bound consultations are signed through the visit endpoint, which enforces lab review.
        await consultationService.update(consultationId, fields);
        const res = await visitService.complete(visit.id, { diagnosis: fields.diagnosis, notes: fields.notes });
        setVisit((prev) => (prev ? { ...res.data.visit, patient: prev.patient } : res.data.visit));
        success('Visit completed. The consultation is signed and saved to the patient record.');
      } else {
        await consultationService.update(consultationId, { ...fields, status: 'completed' });
        success('Consultation completed and saved to the patient record.');
      }
      setStep('complete');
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

  const allPatients = patients || [];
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
            <motion.div key="select" variants={fadeUp} initial="hidden" animate="show" exit="exit" className="space-y-4">
              <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-5 shadow-elevation-1">
                <h2 className="font-bold text-neutral-800 dark:text-neutral-100 mb-4">Select Patient to Consult</h2>
                {allPatients.length === 0 ? (
                  <EmptyState icon="👥" title="No patients available" description="Patients will appear here once they are registered." />
                ) : (
                  <motion.div variants={staggerContainer} initial="hidden" animate="show" className="space-y-3">
                    {allPatients.map((patient) => {
                      const name = fullName(patient);
                      const age = ageOf(patient.dateOfBirth);
                      const isStarting = startingId === patient.id;
                      return (
                        <motion.div key={patient.id} variants={fadeUp}>
                          <MotionCard
                            onClick={() => { if (!startingId) void handleStart(patient); }}
                            className="flex items-center gap-4 p-4 rounded-xl bg-neutral-50 dark:bg-neutral-800/50 hover:bg-purple-50 dark:hover:bg-purple-950/20 transition-all duration-200 cursor-pointer group border border-transparent hover:border-purple-200 dark:hover:border-purple-800/50"
                          >
                            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-purple-400 to-indigo-400 flex items-center justify-center text-white font-bold flex-shrink-0 shadow-elevation-1">
                              {initials(name)}
                            </div>
                            <div className="flex-1 min-w-0">
                              <p className="font-bold text-neutral-800 dark:text-neutral-100">{name}</p>
                              <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
                                {patient.patientProfile?.patientId || 'Patient'}
                                {age != null ? ` · Age ${age}` : ''}
                                {patient.patientProfile?.bloodType ? ` · Blood ${patient.patientProfile.bloodType}` : ''}
                              </p>
                            </div>
                            <div className="flex items-center gap-2 text-xs text-neutral-400 flex-shrink-0">
                              {isStarting ? (
                                <span className="flex items-center gap-1.5 text-purple-500">
                                  <svg className="animate-spin w-3.5 h-3.5" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" /></svg>
                                  Starting...
                                </span>
                              ) : (
                                <svg className="w-4 h-4 text-neutral-300 dark:text-neutral-600 group-hover:text-purple-400 transition-colors" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                                </svg>
                              )}
                            </div>
                          </MotionCard>
                        </motion.div>
                      );
                    })}
                  </motion.div>
                )}
              </div>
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
                          {ageOf(selectedPatient.dateOfBirth) != null ? ` · Age ${ageOf(selectedPatient.dateOfBirth)}` : ''}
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

                  <div>
                    <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-400 uppercase tracking-wide mb-2">Prescription / Treatment Plan</label>
                    <textarea value={prescription} onChange={(e) => setPrescription(e.target.value)} rows={3}
                      placeholder="Medications, dosages, and treatment instructions..."
                      className={`${inputClass} resize-none`} />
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
                  New Consultation
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <ToastContainer toasts={toasts} onClose={removeToast} />
      </div>
    </PageTransition>
  );
};
