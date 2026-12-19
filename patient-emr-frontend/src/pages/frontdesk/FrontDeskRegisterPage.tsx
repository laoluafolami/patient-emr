import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ToastContainer, useToast } from '../../components/Toast';
import { EmptyState } from '../../components/dashboard/EmptyState';
import { AmbientOrbs, MotionCard, PageTransition, Skeleton, fadeUp, staggerContainer } from '../../components/motion';
import {
  Appointment,
  apiMessage,
  appointmentService,
  ExistingPatient,
  fullName,
  PatientRegistrationPayload,
  toDateInput,
  visitService,
  Visit,
} from '../../services/emrService';
import { Confetti, Field, PatientAvatar, inputCls, whenTime } from '../clinical/ui';

type Tab = 'new' | 'existing';
type Ticket = { kind: 'registered'; patient: ExistingPatient; visit: Visit } | { kind: 'checkedin'; visit: Visit };

const EMPTY_FORM: PatientRegistrationPayload = {
  firstName: '',
  lastName: '',
  phone: '',
  email: '',
  dateOfBirth: '',
  address: '',
  reason: '',
  hmoProvider: '',
  hmoPlan: '',
  hmoMemberId: '',
  insuranceNumber: '',
};

const HMO_PROVIDERS = ['Hygeia HMO', 'Reliance HMO', 'Avon HMO', 'AXA Mansard Health', 'Leadway Health', 'Redcare HMO', 'NHIA / National Scheme', 'Other'];

export const FrontDeskRegisterPage: React.FC = () => {
  const navigate = useNavigate();
  const { toasts, success, error: toastError, removeToast } = useToast();
  const [tab, setTab] = useState<Tab>('new');
  const [ticket, setTicket] = useState<Ticket | null>(null);

  // New-patient form
  const [form, setForm] = useState<PatientRegistrationPayload>(EMPTY_FORM);
  const [hasHmo, setHasHmo] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const set = (key: keyof PatientRegistrationPayload, value: string) => setForm((f) => ({ ...f, [key]: value }));

  // Existing-patient lookup & appointments
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ExistingPatient[]>([]);
  const [searching, setSearching] = useState(false);
  const [chosen, setChosen] = useState<ExistingPatient | null>(null);
  const [reason, setReason] = useState('');
  const [checkingIn, setCheckingIn] = useState<string | null>(null);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [apptLoading, setApptLoading] = useState(true);
  const debounceRef = useRef<number | undefined>(undefined);

  const today = useMemo(() => toDateInput(new Date()), []);

  const loadAppointments = useCallback(async () => {
    setApptLoading(true);
    try {
      const list = await appointmentService.list({ startDate: today, endDate: today });
      setAppointments(
        list
          .filter((a) => !['CHECKED_IN', 'COMPLETED', 'CANCELLED', 'NO_SHOW'].includes(a.status))
          .sort((a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime())
      );
    } catch (err) {
      toastError(apiMessage(err, 'Could not load today’s appointments.'));
    } finally {
      setApptLoading(false);
    }
  }, [today, toastError]);
  useEffect(() => {
    loadAppointments();
  }, [loadAppointments]);

  useEffect(() => {
    window.clearTimeout(debounceRef.current);
    if (query.trim().length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    debounceRef.current = window.setTimeout(async () => {
      try {
        setResults(await visitService.searchPatients(query.trim()));
      } catch {
        setResults([]);
      } finally {
        setSearching(false);
      }
    }, 320);
    return () => window.clearTimeout(debounceRef.current);
  }, [query]);

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    if (!form.firstName.trim() || !form.lastName.trim()) {
      setFormError('First name and last name are required.');
      return;
    }
    if (!form.phone?.trim() && !form.email?.trim()) {
      setFormError('Provide a phone number or an email address so the patient can be reached.');
      return;
    }
    if (hasHmo && (!form.hmoProvider?.trim() || !form.hmoMemberId?.trim())) {
      setFormError('HMO provider and member ID are required when the patient is on an HMO plan.');
      return;
    }
    setSubmitting(true);
    try {
      const payload: PatientRegistrationPayload = {
        firstName: form.firstName.trim(),
        lastName: form.lastName.trim(),
        phone: form.phone?.trim() || undefined,
        email: form.email?.trim() || undefined,
        dateOfBirth: form.dateOfBirth || undefined,
        address: form.address?.trim() || undefined,
        reason: form.reason?.trim() || undefined,
        hmoProvider: hasHmo ? form.hmoProvider?.trim() : undefined,
        hmoPlan: hasHmo ? form.hmoPlan?.trim() || undefined : undefined,
        hmoMemberId: hasHmo ? form.hmoMemberId?.trim() : undefined,
        insuranceNumber: hasHmo ? form.insuranceNumber?.trim() || undefined : undefined,
      };
      const res = await visitService.registerPatient(payload);
      setTicket({ kind: 'registered', patient: res.data.patient, visit: res.data.visit });
      setForm(EMPTY_FORM);
      setHasHmo(false);
      success(res.message || 'Patient registered and checked in.');
    } catch (err) {
      setFormError(apiMessage(err, 'Could not register this patient.'));
    } finally {
      setSubmitting(false);
    }
  };

  const checkInExisting = async (patient: ExistingPatient) => {
    setCheckingIn(patient.id);
    try {
      const res = await visitService.checkIn({ patientId: patient.id, reason: reason.trim() || undefined });
      setTicket({ kind: 'checkedin', visit: res.data.visit });
      setChosen(null);
      setReason('');
      setQuery('');
      success(res.message || 'Patient checked in.');
    } catch (err) {
      toastError(apiMessage(err, 'Could not check in this patient.'));
    } finally {
      setCheckingIn(null);
    }
  };

  const checkInAppointment = async (appt: Appointment) => {
    setCheckingIn(appt.id);
    try {
      const res = await visitService.checkIn({ patientId: appt.patientId, appointmentId: appt.id, reason: appt.reason || undefined });
      setTicket({ kind: 'checkedin', visit: res.data.visit });
      success(res.message || 'Patient checked in.');
      loadAppointments();
    } catch (err) {
      toastError(apiMessage(err, 'Could not check in this appointment.'));
    } finally {
      setCheckingIn(null);
    }
  };

  const ticketPatient = ticket
    ? ticket.kind === 'registered'
      ? ticket.patient
      : ({ id: ticket.visit.patient?.id, firstName: ticket.visit.patient?.firstName, lastName: ticket.visit.patient?.lastName, email: '', patientProfile: ticket.visit.patient?.patientProfile } as ExistingPatient)
    : null;

  return (
    <PageTransition>
      <ToastContainer toasts={toasts} onClose={removeToast} />
      <div className="space-y-6">
        <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-sky-500 via-blue-500 to-indigo-500 text-white p-6 sm:p-7 shadow-elevation-3">
          <AmbientOrbs />
          <div className="relative">
            <p className="text-xs font-semibold uppercase tracking-widest text-white/70">Step 1 of the patient journey</p>
            <h1 className="text-2xl sm:text-3xl font-bold font-headline mt-1">Register & Check In</h1>
            <p className="text-sm text-white/80 mt-1 max-w-2xl">Capture HMO details where applicable. Every checked-in patient is automatically queued for vitals at the nursing station.</p>
          </div>
        </div>

        <AnimatePresence mode="wait">
          {ticket && ticketPatient ? (
            <motion.div key="ticket" initial={{ opacity: 0, scale: 0.96, y: 12 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.96 }} transition={{ type: 'spring', stiffness: 260, damping: 24 }} className="relative overflow-hidden rounded-3xl bg-white dark:bg-neutral-900 border border-emerald-200 dark:border-emerald-800 shadow-elevation-3 p-6 sm:p-8">
              <Confetti seed={ticket.visit.id.length} />
              <div className="flex flex-col sm:flex-row items-start sm:items-center gap-5">
                <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 300, damping: 15, delay: 0.1 }} className="w-16 h-16 rounded-2xl bg-gradient-to-br from-emerald-400 to-teal-400 text-white flex items-center justify-center text-2xl flex-shrink-0">
                  ✓
                </motion.div>
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-bold uppercase tracking-widest text-emerald-600 dark:text-emerald-400">Checked in · {whenTime(ticket.visit.checkedInAt)}</p>
                  <h2 className="text-xl font-bold text-neutral-900 dark:text-white font-headline mt-0.5">{fullName(ticketPatient)}</h2>
                  <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-1">
                    {ticketPatient.patientProfile?.patientId ? `Patient ID ${ticketPatient.patientProfile.patientId} · ` : ''}
                    {ticketPatient.patientProfile?.hmoProvider ? `${ticketPatient.patientProfile.hmoProvider}${ticketPatient.patientProfile.hmoPlan ? ` (${ticketPatient.patientProfile.hmoPlan})` : ''}` : 'Self-paying'}
                  </p>
                  <div className="mt-4 inline-flex items-center gap-3 rounded-2xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800/60 px-4 py-3">
                    <span className="text-xl">🩺</span>
                    <div>
                      <p className="text-sm font-bold text-sky-800 dark:text-sky-200">Please proceed to the nursing station for vitals.</p>
                      <p className="text-xs text-sky-600 dark:text-sky-400">After vitals, come back to reception and we will tell you which doctor to see.</p>
                    </div>
                  </div>
                </div>
                <div className="flex sm:flex-col gap-2 w-full sm:w-auto">
                  <button onClick={() => setTicket(null)} className="flex-1 sm:flex-none px-4 py-2.5 rounded-xl text-sm font-semibold border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800">
                    Register another
                  </button>
                  <button onClick={() => navigate('/frontdesk/queue')} className="flex-1 sm:flex-none px-4 py-2.5 rounded-xl text-sm font-bold text-white bg-gradient-to-r from-sky-500 to-cyan-500 hover:from-sky-600 hover:to-cyan-600">
                    View queue
                  </button>
                </div>
              </div>
            </motion.div>
          ) : (
            <motion.div key="work" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} className="space-y-5">
              <div className="inline-flex bg-neutral-100 dark:bg-neutral-900 p-1 rounded-2xl">
                {([
                  { key: 'new', label: 'New patient' },
                  { key: 'existing', label: 'Existing patient / walk-in' },
                ] as Array<{ key: Tab; label: string }>).map((t) => (
                  <button key={t.key} onClick={() => setTab(t.key)} className={`relative px-4 py-2 rounded-xl text-sm font-semibold transition-colors ${tab === t.key ? 'text-white' : 'text-neutral-600 dark:text-neutral-300'}`}>
                    {tab === t.key && <motion.span layoutId="fd-register-tab" className="absolute inset-0 rounded-xl bg-gradient-to-r from-sky-500 to-cyan-500" transition={{ type: 'spring', stiffness: 380, damping: 32 }} />}
                    <span className="relative">{t.label}</span>
                  </button>
                ))}
              </div>

              {tab === 'new' ? (
                <form onSubmit={handleRegister} className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-100 dark:border-neutral-800 shadow-elevation-1 p-5 sm:p-7 space-y-6">
                  {formError && (
                    <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} className="rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
                      {formError}
                    </motion.div>
                  )}
                  <div>
                    <h3 className="font-bold text-neutral-900 dark:text-white mb-3">Patient details</h3>
                    <div className="grid sm:grid-cols-2 gap-4">
                      <Field label="First name" required><input value={form.firstName} onChange={(e) => set('firstName', e.target.value)} className={inputCls} placeholder="e.g. Ada" autoComplete="off" /></Field>
                      <Field label="Last name" required><input value={form.lastName} onChange={(e) => set('lastName', e.target.value)} className={inputCls} placeholder="e.g. Okafor" autoComplete="off" /></Field>
                      <Field label="Phone"><input value={form.phone} onChange={(e) => set('phone', e.target.value)} className={inputCls} placeholder="0803 000 0000" /></Field>
                      <Field label="Email" hint="Optional if a phone number is given"><input type="email" value={form.email} onChange={(e) => set('email', e.target.value)} className={inputCls} placeholder="patient@example.com" /></Field>
                      <Field label="Date of birth"><input type="date" value={form.dateOfBirth} onChange={(e) => set('dateOfBirth', e.target.value)} className={inputCls} max={today} /></Field>
                      <Field label="Reason for visit"><input value={form.reason} onChange={(e) => set('reason', e.target.value)} className={inputCls} placeholder="e.g. Fever and headache" /></Field>
                      <Field label="Home address" className="sm:col-span-2"><input value={form.address} onChange={(e) => set('address', e.target.value)} className={inputCls} placeholder="Street, city, state" /></Field>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-neutral-200 dark:border-neutral-700 p-4 sm:p-5">
                    <div className="flex items-center justify-between gap-4">
                      <div>
                        <p className="font-bold text-neutral-900 dark:text-white flex items-center gap-2">🛡️ HMO / Health insurance</p>
                        <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">Most patients present with an HMO. Toggle on to capture cover details.</p>
                      </div>
                      <button type="button" role="switch" aria-checked={hasHmo} onClick={() => setHasHmo((v) => !v)} className={`relative w-12 h-7 rounded-full transition-colors flex-shrink-0 ${hasHmo ? 'bg-emerald-500' : 'bg-neutral-300 dark:bg-neutral-700'}`}>
                        <motion.span layout transition={{ type: 'spring', stiffness: 500, damping: 32 }} className={`absolute top-1 w-5 h-5 rounded-full bg-white shadow ${hasHmo ? 'right-1' : 'left-1'}`} />
                      </button>
                    </div>
                    <AnimatePresence initial={false}>
                      {hasHmo && (
                        <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.25 }} className="overflow-hidden">
                          <div className="grid sm:grid-cols-2 gap-4 pt-4">
                            <Field label="HMO provider" required>
                              <input list="hmo-providers" value={form.hmoProvider} onChange={(e) => set('hmoProvider', e.target.value)} className={inputCls} placeholder="Select or type provider" />
                              <datalist id="hmo-providers">{HMO_PROVIDERS.map((p) => <option key={p} value={p} />)}</datalist>
                            </Field>
                            <Field label="Plan / tier"><input value={form.hmoPlan} onChange={(e) => set('hmoPlan', e.target.value)} className={inputCls} placeholder="e.g. Gold Family" /></Field>
                            <Field label="HMO member ID" required><input value={form.hmoMemberId} onChange={(e) => set('hmoMemberId', e.target.value)} className={inputCls} placeholder="e.g. HYG-88213" /></Field>
                            <Field label="Policy / authorization number"><input value={form.insuranceNumber} onChange={(e) => set('insuranceNumber', e.target.value)} className={inputCls} placeholder="Optional" /></Field>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <motion.button whileHover={{ scale: 1.015 }} whileTap={{ scale: 0.98 }} type="submit" disabled={submitting} className="px-6 py-3 rounded-2xl font-bold text-white bg-gradient-to-r from-sky-500 to-cyan-500 hover:from-sky-600 hover:to-cyan-600 shadow-elevation-2 disabled:opacity-60 inline-flex items-center gap-2">
                      {submitting && <svg className="animate-spin w-4 h-4" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" /></svg>}
                      {submitting ? 'Registering…' : 'Register & send to vitals'}
                    </motion.button>
                    <button type="button" onClick={() => { setForm(EMPTY_FORM); setHasHmo(false); setFormError(''); }} className="px-5 py-3 rounded-2xl font-semibold text-sm text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800">
                      Clear form
                    </button>
                  </div>
                </form>
              ) : (
                <div className="grid lg:grid-cols-5 gap-5">
                  <div className="lg:col-span-3 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-100 dark:border-neutral-800 shadow-elevation-1 p-5 sm:p-6 space-y-4">
                    <div>
                      <h3 className="font-bold text-neutral-900 dark:text-white">Find an existing patient</h3>
                      <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">Search by name, phone, email or patient ID to check them in as a walk-in.</p>
                    </div>
                    <div className="relative">
                      <svg className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-neutral-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-4.35-4.35M17 11a6 6 0 11-12 0 6 6 0 0112 0z" /></svg>
                      <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Start typing a name, phone or patient ID…" className={`${inputCls} pl-10 py-3`} />
                    </div>
                    <Field label="Reason for today's visit (optional)"><input value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls} placeholder="e.g. Follow-up review" /></Field>

                    {searching ? (
                      <div className="space-y-2">{[0, 1].map((i) => <Skeleton key={i} className="h-16 rounded-2xl" />)}</div>
                    ) : query.trim().length >= 2 && results.length === 0 ? (
                      <EmptyState icon="🔍" title="No matching patients" description="Check the spelling or register them as a new patient." />
                    ) : results.length > 0 ? (
                      <motion.div variants={staggerContainer} initial="hidden" animate="show" className="space-y-2">
                        {results.map((p) => (
                          <motion.div key={p.id} variants={fadeUp}>
                            <MotionCard onClick={() => setChosen(p)} className={`flex items-center gap-3 p-3 rounded-2xl border transition-all cursor-pointer ${chosen?.id === p.id ? 'border-sky-400 bg-sky-50 dark:bg-sky-950/30' : 'border-neutral-100 dark:border-neutral-800 hover:border-sky-200 dark:hover:border-sky-800/60'}`}>
                              <PatientAvatar first={p.firstName} last={p.lastName} size="sm" />
                              <div className="flex-1 min-w-0">
                                <p className="font-semibold text-sm text-neutral-900 dark:text-white truncate">{fullName(p)}</p>
                                <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
                                  {p.patientProfile?.patientId || '—'}{p.phone ? ` · ${p.phone}` : ''}{p.patientProfile?.hmoProvider ? ` · HMO: ${p.patientProfile.hmoProvider}` : ''}
                                </p>
                              </div>
                              {chosen?.id === p.id && <span className="text-sky-500 text-lg">✓</span>}
                            </MotionCard>
                          </motion.div>
                        ))}
                      </motion.div>
                    ) : null}

                    <AnimatePresence>
                      {chosen && (
                        <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                          <button onClick={() => checkInExisting(chosen)} disabled={checkingIn === chosen.id} className="w-full mt-2 py-3.5 rounded-2xl font-bold text-white bg-gradient-to-r from-sky-500 to-cyan-500 hover:from-sky-600 hover:to-cyan-600 shadow-elevation-2 disabled:opacity-60 flex items-center justify-center gap-2">
                            {checkingIn === chosen.id ? 'Checking in…' : <>🛎️ Check in {fullName(chosen)} & send to vitals</>}
                          </button>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>

                  <div className="lg:col-span-2 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-100 dark:border-neutral-800 shadow-elevation-1 p-5 sm:p-6">
                    <h3 className="font-bold text-neutral-900 dark:text-white">Today's booked appointments</h3>
                    <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 mb-4">Patients with an appointment today can be checked in directly.</p>
                    {apptLoading ? (
                      <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-16 rounded-2xl" />)}</div>
                    ) : appointments.length === 0 ? (
                      <EmptyState icon="📅" title="No bookings left today" description="All of today's booked patients are already checked in, or there are none." />
                    ) : (
                      <div className="space-y-2">
                        {appointments.map((a) => (
                          <div key={a.id} className="rounded-2xl border border-neutral-100 dark:border-neutral-800 p-3 flex items-center gap-3">
                            <PatientAvatar first={a.patient?.firstName} last={a.patient?.lastName} size="sm" tone="from-indigo-400 to-violet-400" />
                            <div className="flex-1 min-w-0">
                              <p className="font-semibold text-sm text-neutral-900 dark:text-white truncate">{a.patient ? fullName(a.patient) : 'Patient'}</p>
                              <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
                                {whenTime(a.scheduledAt)} · {a.doctor ? `Dr. ${fullName(a.doctor)}` : 'Doctor TBA'}{a.reason ? ` · ${a.reason}` : ''}
                              </p>
                            </div>
                            <button
                              onClick={() => checkInAppointment(a)}
                              disabled={!!checkingIn}
                              className="px-3 py-1.5 rounded-xl text-xs font-bold text-white bg-indigo-500 hover:bg-indigo-600 disabled:opacity-60 flex-shrink-0"
                            >
                              {checkingIn === a.id ? 'Checking in…' : 'Check in'}
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </PageTransition>
  );
};
