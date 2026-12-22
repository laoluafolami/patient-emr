import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from '../motion';
import {
  apiMessage,
  appointmentService,
  Appointment,
  AppointmentDoctor,
  formatDate,
  fullName,
  schedulingService,
  TimeSlot,
  toDateInput,
  WaitlistEntry,
} from '../../services/emrService';

export type BookingMode = 'book' | 'reschedule' | 'waitlist';
type BookingStep = 'doctor' | 'datetime' | 'reason' | 'confirm' | 'success';

interface Props {
  open: boolean;
  mode: BookingMode;
  doctors: AppointmentDoctor[];
  appointment?: Appointment | null;
  entry?: WaitlistEntry | null;
  onClose: () => void;
  onDone: () => void;
}

const avatarFor = (doc?: { firstName?: string } | null) => ((doc?.firstName || '').length % 2 === 0 ? '👨‍⚕️' : '👩‍⚕️');

const doctorFromAppointment = (apt?: Appointment | null): AppointmentDoctor | null => {
  if (!apt?.doctorId) return null;
  return {
    id: apt.doctorId,
    firstName: apt.doctor?.firstName || '',
    lastName: apt.doctor?.lastName || '',
    doctorProfile: apt.doctor?.doctorProfile || undefined,
  };
};

const doctorFromEntry = (entry?: WaitlistEntry | null): AppointmentDoctor | null => {
  if (!entry?.doctor?.id) return null;
  return {
    id: entry.doctor.id,
    firstName: entry.doctor.firstName,
    lastName: entry.doctor.lastName,
    doctorProfile: entry.doctor.doctorProfile ? { specialization: entry.doctor.doctorProfile.specialization || undefined } : undefined,
  };
};

const UNAVAILABLE_LABEL: Record<string, string> = {
  leave: 'Doctor on leave',
  'day-full': 'Day is full',
  booked: 'Already booked',
  past: 'Passed',
};

export const BookingModal: React.FC<Props> = ({ open, mode, doctors, appointment, entry, onClose, onDone }) => {
  const [step, setStep] = useState<BookingStep>('doctor');
  const [selectedDoctor, setSelectedDoctor] = useState<AppointmentDoctor | null>(null);
  const [selectedDate, setSelectedDate] = useState('');
  const [selectedSlot, setSelectedSlot] = useState<TimeSlot | null>(null);
  const [slots, setSlots] = useState<TimeSlot[]>([]);
  const [dayLeave, setDayLeave] = useState<{ id: string; reason?: string | null } | null>(null);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [slotsError, setSlotsError] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const preselectedDoctor = useMemo(() => {
    const base = mode === 'reschedule' ? doctorFromAppointment(appointment) : mode === 'waitlist' ? doctorFromEntry(entry) : null;
    if (!base) return null;
    return doctors.find((d) => d.id === base.id) || base;
  }, [mode, appointment, entry, doctors]);

  // Reset the wizard each time the modal opens for a new target.
  useEffect(() => {
    if (!open) return;
    setSelectedSlot(null);
    setSubmitError(null);
    setSlotsError(null);
    if (mode === 'reschedule' && appointment) {
      setSelectedDoctor(preselectedDoctor);
      setSelectedDate(toDateInput(new Date(appointment.scheduledAt)));
      setReason(appointment.reason || '');
      setStep('datetime');
    } else if (mode === 'waitlist' && entry) {
      setSelectedDoctor(preselectedDoctor);
      setSelectedDate('');
      setReason(entry.reason || '');
      setStep(preselectedDoctor ? 'datetime' : 'doctor');
    } else {
      setSelectedDoctor(null);
      setSelectedDate('');
      setReason('');
      setStep('doctor');
    }
  }, [open, mode, appointment, entry, preselectedDoctor]);

  const hasDoctorStep = !(mode === 'reschedule' || (mode === 'waitlist' && preselectedDoctor));
  const steps: BookingStep[] = hasDoctorStep ? ['doctor', 'datetime', 'reason', 'confirm'] : ['datetime', 'reason', 'confirm'];
  const excludeId = mode === 'reschedule' ? appointment?.id : undefined;

  useEffect(() => {
    if (!open || step !== 'datetime' || !selectedDoctor || !selectedDate) {
      setSlots([]);
      setDayLeave(null);
      return;
    }
    let cancelled = false;
    setSlotsLoading(true);
    setSlotsError(null);
    setSelectedSlot(null);
    appointmentService
      .slots(selectedDoctor.id, selectedDate, excludeId)
      .then((day) => {
        if (cancelled) return;
        setSlots(day.slots || []);
        setDayLeave(day.leave || null);
      })
      .catch((err) => {
        if (cancelled) return;
        setSlots([]);
        setDayLeave(null);
        setSlotsError(apiMessage(err, 'Could not load available times.'));
      })
      .finally(() => {
        if (!cancelled) setSlotsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, step, selectedDoctor, selectedDate, excludeId]);

  const submit = async () => {
    if (!selectedDoctor || !selectedSlot) return;
    setIsSubmitting(true);
    setSubmitError(null);
    try {
      if (mode === 'reschedule' && appointment) {
        await appointmentService.reschedule(appointment.id, {
          scheduledAt: selectedSlot.scheduledAt,
          doctorId: selectedDoctor.id !== appointment.doctorId ? selectedDoctor.id : undefined,
          reason: reason.trim() || undefined,
        });
      } else if (mode === 'waitlist' && entry) {
        await schedulingService.bookWaitlist(entry.id, {
          scheduledAt: selectedSlot.scheduledAt,
          doctorId: selectedDoctor.id,
          reason: reason.trim() || undefined,
        });
      } else {
        await appointmentService.create({
          doctorId: selectedDoctor.id,
          scheduledAt: selectedSlot.scheduledAt,
          reason: reason.trim() || undefined,
        });
      }
      setStep('success');
      onDone();
    } catch (err) {
      setSubmitError(apiMessage(err, 'That time could not be booked. Please pick another slot.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const title =
    step === 'success'
      ? mode === 'reschedule'
        ? 'Appointment Rescheduled!'
        : mode === 'waitlist'
        ? 'Waitlist Patient Booked!'
        : 'Appointment Booked!'
      : {
          doctor: 'Select a Doctor',
          datetime: mode === 'reschedule' ? 'Pick a New Time' : 'Select Date & Time',
          reason: 'Reason for Visit',
          confirm: mode === 'reschedule' ? 'Confirm New Time' : 'Confirm Appointment',
        }[step];

  const goBack = () => {
    if (step === 'confirm') setStep('reason');
    else if (step === 'reason') setStep('datetime');
    else if (step === 'datetime' && hasDoctorStep) setStep('doctor');
  };
  const canGoBack = step === 'confirm' || step === 'reason' || (step === 'datetime' && hasDoctorStep);

  const today = toDateInput(new Date());
  const changedDoctor = mode === 'reschedule' && appointment ? selectedDoctor?.id !== appointment.doctorId : false;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={step !== 'success' ? onClose : undefined}
        >
          <motion.div
            className="bg-white dark:bg-neutral-900 rounded-2xl shadow-elevation-4 w-full max-w-lg border border-neutral-100 dark:border-neutral-800 overflow-hidden max-h-[92vh] flex flex-col"
            initial={{ opacity: 0, y: 30, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.97 }}
            transition={{ type: 'spring', stiffness: 320, damping: 28 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="h-1.5 bg-gradient-to-r from-blue-500 to-cyan-400" />
            <div className="p-6 border-b border-neutral-100 dark:border-neutral-800 flex items-center justify-between">
              <div>
                <h3 className="font-bold text-neutral-900 dark:text-white">{title}</h3>
                {step !== 'success' && (
                  <div className="flex items-center gap-1.5 mt-2">
                    {steps.map((s, i) => (
                      <motion.div
                        key={s}
                        layout
                        className={`h-1.5 rounded-full ${steps.indexOf(step) >= i ? 'bg-blue-500' : 'bg-neutral-200 dark:bg-neutral-700'}`}
                        animate={{ width: step === s ? 24 : 16 }}
                        transition={{ type: 'spring', stiffness: 400, damping: 30 }}
                      />
                    ))}
                  </div>
                )}
              </div>
              <button onClick={onClose} aria-label="Close" className="w-8 h-8 rounded-xl flex items-center justify-center text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-all">
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>

            <div className="p-6 overflow-y-auto">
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
                      <p className="text-sm font-semibold text-neutral-700 dark:text-neutral-300">
                        {mode === 'reschedule' ? 'New Date & Time' : 'Select Date & Time'}{' '}
                        <span className="font-normal text-neutral-400">with Dr. {fullName(selectedDoctor, 'Doctor')}</span>
                      </p>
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
                                  title={!slot.available && slot.reason ? UNAVAILABLE_LABEL[slot.reason] : slot.label}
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
                          {dayLeave && (
                            <motion.p initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} className="mt-3 text-xs px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 border border-amber-100 dark:border-amber-900/40">
                              🌴 Dr. {fullName(selectedDoctor, 'Doctor')} is on leave this day{dayLeave.reason ? ` — ${dayLeave.reason}` : ''}. Try another date.
                            </motion.p>
                          )}
                        </div>
                      )}
                      <div className="flex gap-3 pt-2">
                        {canGoBack && (
                          <button onClick={goBack} className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-neutral-600 dark:text-neutral-300 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-all">Back</button>
                        )}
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
                        <button onClick={goBack} className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-neutral-600 dark:text-neutral-300 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-all">Back</button>
                        <button onClick={() => setStep('confirm')} disabled={mode === 'book' && !reason.trim()} className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-blue-500 to-cyan-400 disabled:opacity-50 disabled:cursor-not-allowed transition-all">Review</button>
                      </div>
                    </div>
                  )}

                  {step === 'confirm' && (
                    <div className="space-y-4">
                      <p className="text-sm font-semibold text-neutral-700 dark:text-neutral-300">{title}</p>
                      <div className="bg-blue-50 dark:bg-blue-950/20 rounded-xl p-4 space-y-3 border border-blue-100 dark:border-blue-900/40">
                        {[
                          { label: 'Doctor', value: `Dr. ${fullName(selectedDoctor)}` },
                          { label: 'Specialty', value: selectedDoctor?.doctorProfile?.specialization || 'General Practice' },
                          { label: 'Date', value: formatDate(selectedSlot?.scheduledAt || selectedDate) },
                          { label: 'Time', value: selectedSlot?.label || '—' },
                          { label: 'Reason', value: reason.trim() || '—' },
                        ].map((row) => (
                          <div key={row.label} className="flex justify-between text-sm">
                            <span className="text-neutral-500 dark:text-neutral-400">{row.label}</span>
                            <span className="font-semibold text-neutral-800 dark:text-neutral-100 text-right max-w-[60%]">{row.value}</span>
                          </div>
                        ))}
                        {changedDoctor && (
                          <p className="text-xs text-amber-700 dark:text-amber-300 pt-1">You are also switching to Dr. {fullName(selectedDoctor)}.</p>
                        )}
                      </div>
                      {submitError && <p className="text-xs text-error-600 dark:text-error-400">{submitError}</p>}
                      <div className="flex gap-3">
                        <button onClick={goBack} disabled={isSubmitting} className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-neutral-600 dark:text-neutral-300 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-all">Back</button>
                        <button onClick={submit} disabled={isSubmitting} className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-blue-500 to-cyan-400 disabled:opacity-60 transition-all">
                          {isSubmitting ? (
                            <span className="flex items-center justify-center gap-2">
                              <svg className="animate-spin w-4 h-4" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" /></svg>
                              Saving...
                            </span>
                          ) : mode === 'reschedule' ? 'Confirm New Time' : 'Confirm Booking'}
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
                      <h3 className="text-lg font-bold text-neutral-900 dark:text-white mb-2">{title}</h3>
                      <p className="text-sm text-neutral-500 dark:text-neutral-400 mb-1">
                        {mode === 'reschedule' ? 'Your appointment with' : mode === 'waitlist' ? 'Appointment booked with' : 'Your appointment with'} <strong>Dr. {fullName(selectedDoctor)}</strong>
                      </p>
                      <p className="text-sm text-neutral-500 dark:text-neutral-400 mb-6">on <strong>{formatDate(selectedSlot?.scheduledAt || selectedDate)}</strong> at <strong>{selectedSlot?.label}</strong> {mode === 'reschedule' ? 'is confirmed' : 'is confirmed'}.</p>
                      <button onClick={onClose} className="px-6 py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-blue-500 to-cyan-400">Done</button>
                    </div>
                  )}
                </motion.div>
              </AnimatePresence>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
