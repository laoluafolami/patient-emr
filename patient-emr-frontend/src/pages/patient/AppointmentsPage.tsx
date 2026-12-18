import React, { useEffect, useMemo, useState } from 'react';
import { EmptyState } from '../../components/dashboard/EmptyState';
import { AnimatePresence, ErrorPanel, PageLoader, motion, staggerContainer } from '../../components/motion';
import { useApi } from '../../hooks/useApi';
import {
  apiMessage,
  appointmentService,
  Appointment,
  AppointmentDoctor,
  formatDate,
  formatDateTime,
  fullName,
  TimeSlot,
  toDateInput,
} from '../../services/emrService';

const statusConfig: Record<string, { label: string; color: string; dot: string }> = {
  CONFIRMED: { label: 'Confirmed', color: 'bg-secondary-100 text-secondary-700 dark:bg-secondary-900/40 dark:text-secondary-300', dot: 'bg-secondary-500' },
  SCHEDULED: { label: 'Scheduled', color: 'bg-primary-100 text-primary-700 dark:bg-primary-900/40 dark:text-primary-300', dot: 'bg-primary-500' },
  COMPLETED: { label: 'Completed', color: 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400', dot: 'bg-neutral-400' },
  CANCELLED: { label: 'Cancelled', color: 'bg-error-100 text-error-700 dark:bg-error-900/40 dark:text-error-300', dot: 'bg-error-500' },
  NO_SHOW: { label: 'No show', color: 'bg-accent-100 text-accent-700 dark:bg-accent-900/40 dark:text-accent-300', dot: 'bg-accent-500' },
};
const statusOf = (s: string) => statusConfig[s] || { label: s, color: 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400', dot: 'bg-neutral-400' };
const avatarFor = (doc?: AppointmentDoctor) => ((doc?.firstName || '').length % 2 === 0 ? '👨‍⚕️' : '👩‍⚕️');

type BookingStep = 'doctor' | 'datetime' | 'reason' | 'confirm' | 'success';

const bookingSteps: BookingStep[] = ['doctor', 'datetime', 'reason', 'confirm'];
const stepTitles: Record<BookingStep, string> = {
  doctor: 'Select a Doctor',
  datetime: 'Select Date & Time',
  reason: 'Reason for Visit',
  confirm: 'Confirm Appointment',
  success: 'Appointment Booked!',
};

export const AppointmentsPage: React.FC = () => {
  const { data: appointments, loading, error, reload } = useApi<Appointment[]>(() => appointmentService.list(), []);
  const { data: doctorsData } = useApi<AppointmentDoctor[]>(() => appointmentService.doctors(), []);
  const doctors = useMemo(() => doctorsData || [], [doctorsData]);

  const [activeTab, setActiveTab] = useState<'upcoming' | 'past'>('upcoming');
  const [showBooking, setShowBooking] = useState(false);
  const [step, setStep] = useState<BookingStep>('doctor');
  const [selectedDoctor, setSelectedDoctor] = useState<AppointmentDoctor | null>(null);
  const [selectedDate, setSelectedDate] = useState('');
  const [selectedSlot, setSelectedSlot] = useState<TimeSlot | null>(null);
  const [slots, setSlots] = useState<TimeSlot[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [slotsError, setSlotsError] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const now = Date.now();
  const list = useMemo(() => appointments || [], [appointments]);
  const upcoming = useMemo(
    () => list.filter((a) => (a.status === 'SCHEDULED' || a.status === 'CONFIRMED') && new Date(a.scheduledAt).getTime() >= now).sort((a, b) => +new Date(a.scheduledAt) - +new Date(b.scheduledAt)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [list]
  );
  const past = useMemo(
    () => list.filter((a) => !((a.status === 'SCHEDULED' || a.status === 'CONFIRMED') && new Date(a.scheduledAt).getTime() >= now)).sort((a, b) => +new Date(b.scheduledAt) - +new Date(a.scheduledAt)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [list]
  );

  // Load real availability whenever doctor + date are chosen
  useEffect(() => {
    if (step !== 'datetime' || !selectedDoctor || !selectedDate) { setSlots([]); return; }
    let cancelled = false;
    setSlotsLoading(true);
    setSlotsError(null);
    setSelectedSlot(null);
    appointmentService
      .slots(selectedDoctor.id, selectedDate)
      .then((s) => { if (!cancelled) setSlots(s); })
      .catch((err) => { if (!cancelled) { setSlots([]); setSlotsError(apiMessage(err, 'Could not load available times.')); } })
      .finally(() => { if (!cancelled) setSlotsLoading(false); });
    return () => { cancelled = true; };
  }, [step, selectedDoctor, selectedDate]);

  const handleBook = async () => {
    if (!selectedDoctor || !selectedSlot) return;
    setIsSubmitting(true);
    setSubmitError(null);
    try {
      await appointmentService.create({
        doctorId: selectedDoctor.id,
        scheduledAt: selectedSlot.scheduledAt,
        reason: reason.trim() || undefined,
      });
      setStep('success');
      reload();
    } catch (err) {
      setSubmitError(apiMessage(err, 'Booking failed. Please try another time slot.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCancel = async (apt: Appointment) => {
    setCancellingId(apt.id);
    setActionError(null);
    try {
      await appointmentService.cancel(apt.id);
      reload();
    } catch (err) {
      setActionError(apiMessage(err, 'Could not cancel the appointment.'));
    } finally {
      setCancellingId(null);
    }
  };

  const resetBooking = () => {
    setShowBooking(false);
    setStep('doctor');
    setSelectedDoctor(null);
    setSelectedDate('');
    setSelectedSlot(null);
    setReason('');
    setSubmitError(null);
  };

  const today = toDateInput(new Date());
  const visible = activeTab === 'upcoming' ? upcoming : past;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold font-headline text-neutral-900 dark:text-white">Appointments</h1>
          <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-0.5">Manage your healthcare consultations</p>
        </div>
        <motion.button
          whileHover={{ scale: 1.04 }}
          whileTap={{ scale: 0.97 }}
          onClick={() => setShowBooking(true)}
          className="flex items-center gap-2 px-5 py-2.5 rounded-xl font-semibold text-sm text-white bg-gradient-to-r from-blue-500 to-cyan-400 hover:from-blue-600 hover:to-cyan-500 shadow-elevation-2 hover:shadow-elevation-3 transition-all duration-300"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
          </svg>
          Book Appointment
        </motion.button>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 p-1 bg-neutral-100 dark:bg-neutral-800 rounded-xl w-fit relative">
        {(['upcoming', 'past'] as const).map((tab) => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            className={`relative px-5 py-2 rounded-lg text-sm font-semibold transition-colors duration-200 capitalize ${
              activeTab === tab ? 'text-neutral-900 dark:text-white' : 'text-neutral-500 dark:text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200'
            }`}
          >
            {activeTab === tab && <motion.span layoutId="appt-tab-pill" className="absolute inset-0 bg-white dark:bg-neutral-700 rounded-lg shadow-elevation-1" transition={{ type: 'spring', stiffness: 400, damping: 32 }} />}
            <span className="relative">
              {tab} ({tab === 'upcoming' ? upcoming.length : past.length})
            </span>
          </button>
        ))}
      </div>

      {actionError && (
        <div className="px-4 py-3 rounded-xl bg-error-50 dark:bg-error-950/30 text-sm text-error-700 dark:text-error-300 border border-error-100 dark:border-error-900/40">
          {actionError}
        </div>
      )}

      {/* Appointment list */}
      {loading ? (
        <PageLoader label="Loading your appointments…" />
      ) : error ? (
        <ErrorPanel message={error} onRetry={reload} />
      ) : (
        <motion.div className="space-y-3" variants={staggerContainer} initial="hidden" animate="show">
          {visible.length === 0 ? (
            <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-8">
              <EmptyState
                icon="📅"
                title="No appointments"
                description={activeTab === 'upcoming' ? 'Book your first appointment to get started.' : 'No past appointments found.'}
                action={
                  activeTab === 'upcoming' ? (
                    <button onClick={() => setShowBooking(true)} className="px-4 py-2 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-blue-500 to-cyan-400">Book Now</button>
                  ) : undefined
                }
              />
            </div>
          ) : (
            visible.map((apt) => {
              const sc = statusOf(apt.status);
              const when = formatDateTime(apt.scheduledAt);
              const canCancel = apt.status === 'SCHEDULED' || apt.status === 'CONFIRMED';
              return (
                <motion.div
                  key={apt.id}
                  layout
                  variants={{ hidden: { opacity: 0, y: 12 }, show: { opacity: 1, y: 0 } }}
                  exit={{ opacity: 0, x: -20 }}
                  whileHover={{ y: -2 }}
                  className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-5 shadow-elevation-1 hover:shadow-elevation-2 transition-shadow duration-300"
                >
                  <div className="flex items-start gap-4">
                    <div className="w-12 h-12 rounded-2xl bg-blue-100 dark:bg-blue-900/40 flex items-center justify-center text-2xl flex-shrink-0">{avatarFor(apt.doctor)}</div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-3 flex-wrap">
                        <div>
                          <h3 className="font-bold text-neutral-900 dark:text-white">Dr. {fullName(apt.doctor, 'Doctor')}</h3>
                          <p className="text-sm text-neutral-500 dark:text-neutral-400">{apt.doctor?.doctorProfile?.specialization || 'General Practice'}</p>
                        </div>
                        <div className="flex items-center gap-2">
                          <motion.div className={`w-1.5 h-1.5 rounded-full ${sc.dot}`} animate={{ opacity: [1, 0.4, 1] }} transition={{ duration: 2, repeat: Infinity }} />
                          <span className={`text-xs font-bold px-2.5 py-1 rounded-full ${sc.color}`}>{sc.label}</span>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-4 mt-3">
                        <div className="flex items-center gap-1.5 text-sm text-neutral-600 dark:text-neutral-400">
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>
                          {when.date}
                        </div>
                        <div className="flex items-center gap-1.5 text-sm text-neutral-600 dark:text-neutral-400">
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                          {when.time}
                        </div>
                        {apt.reason && (
                          <div className="flex items-center gap-1.5 text-sm text-neutral-600 dark:text-neutral-400">
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                            {apt.reason}
                          </div>
                        )}
                      </div>
                    </div>
                    {canCancel && (
                      <button
                        onClick={() => handleCancel(apt)}
                        disabled={cancellingId === apt.id}
                        className="flex-shrink-0 px-3 py-1.5 rounded-xl text-xs font-semibold text-error-600 dark:text-error-400 bg-error-50 dark:bg-error-950/20 hover:bg-error-100 dark:hover:bg-error-950/40 transition-colors disabled:opacity-50"
                      >
                        {cancellingId === apt.id ? 'Cancelling…' : 'Cancel'}
                      </button>
                    )}
                  </div>
                </motion.div>
              );
            })
          )}
        </motion.div>
      )}

      {/* Booking modal */}
      <AnimatePresence>
        {showBooking && (
          <motion.div
            className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={step !== 'success' ? resetBooking : undefined}
          >
            <motion.div
              className="bg-white dark:bg-neutral-900 rounded-2xl shadow-elevation-4 w-full max-w-lg border border-neutral-100 dark:border-neutral-800 overflow-hidden"
              initial={{ opacity: 0, y: 30, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 20, scale: 0.97 }}
              transition={{ type: 'spring', stiffness: 320, damping: 28 }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="h-1.5 bg-gradient-to-r from-blue-500 to-cyan-400" />
              <div className="p-6 border-b border-neutral-100 dark:border-neutral-800 flex items-center justify-between">
                <div>
                  <h3 className="font-bold text-neutral-900 dark:text-white">{stepTitles[step]}</h3>
                  {step !== 'success' && (
                    <div className="flex items-center gap-1.5 mt-2">
                      {bookingSteps.map((s, i) => (
                        <motion.div
                          key={s}
                          layout
                          className={`h-1.5 rounded-full ${bookingSteps.indexOf(step) >= i ? 'bg-blue-500' : 'bg-neutral-200 dark:bg-neutral-700'}`}
                          animate={{ width: step === s ? 24 : 16 }}
                          transition={{ type: 'spring', stiffness: 400, damping: 30 }}
                        />
                      ))}
                    </div>
                  )}
                </div>
                <button onClick={resetBooking} className="w-8 h-8 rounded-xl flex items-center justify-center text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-all">
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                </button>
              </div>

              <div className="p-6">
                <AnimatePresence mode="wait">
                  <motion.div key={step} initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -24 }} transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}>
                    {step === 'doctor' && (
                      <div className="space-y-3">
                        <p className="text-sm font-semibold text-neutral-700 dark:text-neutral-300 mb-4">Select a Doctor</p>
                        {doctors.length === 0 && <p className="text-sm text-neutral-500">No doctors are available right now.</p>}
                        {doctors.map((doc) => (
                          <motion.button
                            key={doc.id}
                            whileHover={{ x: 3 }}
                            whileTap={{ scale: 0.99 }}
                            onClick={() => { setSelectedDoctor(doc); setStep('datetime'); }}
                            className={`w-full flex items-center gap-4 p-4 rounded-xl border-2 transition-colors duration-200 text-left ${selectedDoctor?.id === doc.id ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/20' : 'border-neutral-200 dark:border-neutral-700 hover:border-blue-300 dark:hover:border-blue-700 hover:bg-blue-50/50 dark:hover:bg-blue-950/10'}`}
                          >
                            <div className="w-10 h-10 rounded-xl bg-blue-100 dark:bg-blue-900/40 flex items-center justify-center text-xl flex-shrink-0">{avatarFor(doc)}</div>
                            <div className="flex-1">
                              <p className="font-semibold text-neutral-800 dark:text-neutral-100">Dr. {fullName(doc)}</p>
                              <p className="text-xs text-neutral-500 dark:text-neutral-400">{doc.doctorProfile?.specialization || 'General Practice'}{doc.doctorProfile?.department ? ` · ${doc.doctorProfile.department}` : ''}</p>
                            </div>
                            <svg className="w-4 h-4 text-neutral-300 dark:text-neutral-600" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
                          </motion.button>
                        ))}
                      </div>
                    )}

                    {step === 'datetime' && (
                      <div className="space-y-4">
                        <p className="text-sm font-semibold text-neutral-700 dark:text-neutral-300">Select Date & Time <span className="font-normal text-neutral-400">with Dr. {fullName(selectedDoctor)}</span></p>
                        <div>
                          <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1.5">Date</label>
                          <input
                            type="date"
                            min={today}
                            value={selectedDate}
                            onChange={(e) => setSelectedDate(e.target.value)}
                            className="w-full px-3 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-sm text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-400 transition-all"
                          />
                        </div>
                        {selectedDate && (
                          <div>
                            <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-2">Available Time Slots</label>
                            {slotsLoading ? (
                              <div className="grid grid-cols-3 gap-2">
                                {Array.from({ length: 6 }).map((_, i) => (
                                  <div key={i} className="h-9 rounded-xl bg-neutral-100 dark:bg-neutral-800 animate-pulse" />
                                ))}
                              </div>
                            ) : slotsError ? (
                              <p className="text-xs text-error-600 dark:text-error-400">{slotsError}</p>
                            ) : slots.length === 0 ? (
                              <p className="text-xs text-neutral-500">No slots available on this day.</p>
                            ) : (
                              <motion.div className="grid grid-cols-3 gap-2" initial="hidden" animate="show" variants={{ hidden: {}, show: { transition: { staggerChildren: 0.03 } } }}>
                                {slots.map((slot) => (
                                  <motion.button
                                    key={slot.scheduledAt}
                                    variants={{ hidden: { opacity: 0, scale: 0.9 }, show: { opacity: 1, scale: 1 } }}
                                    whileHover={slot.available ? { scale: 1.04 } : undefined}
                                    whileTap={slot.available ? { scale: 0.96 } : undefined}
                                    disabled={!slot.available}
                                    onClick={() => setSelectedSlot(slot)}
                                    className={`py-2 rounded-xl text-xs font-semibold transition-colors duration-200 ${selectedSlot?.scheduledAt === slot.scheduledAt ? 'bg-blue-500 text-white shadow-elevation-1' : slot.available ? 'bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 hover:bg-blue-100 dark:hover:bg-blue-900/30' : 'bg-neutral-50 dark:bg-neutral-800/40 text-neutral-300 dark:text-neutral-600 line-through cursor-not-allowed'}`}
                                  >
                                    {slot.label}
                                  </motion.button>
                                ))}
                              </motion.div>
                            )}
                          </div>
                        )}
                        <div className="flex gap-3 pt-2">
                          <button onClick={() => setStep('doctor')} className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-neutral-600 dark:text-neutral-300 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-all">Back</button>
                          <button onClick={() => setStep('reason')} disabled={!selectedDate || !selectedSlot} className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-blue-500 to-cyan-400 disabled:opacity-50 disabled:cursor-not-allowed transition-all">Continue</button>
                        </div>
                      </div>
                    )}

                    {step === 'reason' && (
                      <div className="space-y-4">
                        <p className="text-sm font-semibold text-neutral-700 dark:text-neutral-300">Reason for Visit</p>
                        <textarea
                          value={reason}
                          onChange={(e) => setReason(e.target.value)}
                          placeholder="Briefly describe your symptoms or reason for the appointment..."
                          rows={4}
                          className="w-full px-3 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-sm text-neutral-900 dark:text-white placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-400 transition-all resize-none"
                        />
                        <div className="flex gap-3">
                          <button onClick={() => setStep('datetime')} className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-neutral-600 dark:text-neutral-300 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-all">Back</button>
                          <button onClick={() => setStep('confirm')} disabled={!reason.trim()} className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-blue-500 to-cyan-400 disabled:opacity-50 disabled:cursor-not-allowed transition-all">Review</button>
                        </div>
                      </div>
                    )}

                    {step === 'confirm' && (
                      <div className="space-y-4">
                        <p className="text-sm font-semibold text-neutral-700 dark:text-neutral-300">Confirm Appointment</p>
                        <div className="bg-blue-50 dark:bg-blue-950/20 rounded-xl p-4 space-y-3 border border-blue-100 dark:border-blue-900/40">
                          {[
                            { label: 'Doctor', value: `Dr. ${fullName(selectedDoctor)}` },
                            { label: 'Specialty', value: selectedDoctor?.doctorProfile?.specialization || 'General Practice' },
                            { label: 'Date', value: formatDate(selectedSlot?.scheduledAt || selectedDate) },
                            { label: 'Time', value: selectedSlot?.label || '—' },
                            { label: 'Reason', value: reason },
                          ].map((row) => (
                            <div key={row.label} className="flex justify-between text-sm">
                              <span className="text-neutral-500 dark:text-neutral-400">{row.label}</span>
                              <span className="font-semibold text-neutral-800 dark:text-neutral-100 text-right max-w-[60%]">{row.value}</span>
                            </div>
                          ))}
                        </div>
                        {submitError && <p className="text-xs text-error-600 dark:text-error-400">{submitError}</p>}
                        <div className="flex gap-3">
                          <button onClick={() => setStep('reason')} disabled={isSubmitting} className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-neutral-600 dark:text-neutral-300 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-all">Back</button>
                          <button onClick={handleBook} disabled={isSubmitting} className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-blue-500 to-cyan-400 disabled:opacity-60 transition-all">
                            {isSubmitting ? (
                              <span className="flex items-center justify-center gap-2">
                                <svg className="animate-spin w-4 h-4" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" /></svg>
                                Booking...
                              </span>
                            ) : 'Confirm Booking'}
                          </button>
                        </div>
                      </div>
                    )}

                    {step === 'success' && (
                      <div className="text-center py-4">
                        <motion.div
                          initial={{ scale: 0 }}
                          animate={{ scale: 1 }}
                          transition={{ type: 'spring', stiffness: 260, damping: 16 }}
                          className="w-20 h-20 rounded-full bg-secondary-100 dark:bg-secondary-900/30 flex items-center justify-center mx-auto mb-4"
                        >
                          <svg className="w-10 h-10 text-secondary-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                        </motion.div>
                        <h3 className="text-lg font-bold text-neutral-900 dark:text-white mb-2">Appointment Booked!</h3>
                        <p className="text-sm text-neutral-500 dark:text-neutral-400 mb-1">Your appointment with <strong>Dr. {fullName(selectedDoctor)}</strong></p>
                        <p className="text-sm text-neutral-500 dark:text-neutral-400 mb-6">on <strong>{formatDate(selectedSlot?.scheduledAt || selectedDate)}</strong> at <strong>{selectedSlot?.label}</strong> is confirmed.</p>
                        <button onClick={resetBooking} className="px-6 py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-blue-500 to-cyan-400">Done</button>
                      </div>
                    )}
                  </motion.div>
                </AnimatePresence>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
