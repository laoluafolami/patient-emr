import React, { useMemo, useState } from 'react';
import { EmptyState } from '../../components/dashboard/EmptyState';
import { ErrorPanel, PageLoader, motion, staggerContainer } from '../../components/motion';
import { BookingModal, BookingMode } from '../../components/scheduling/BookingModal';
import { ConfirmActionModal } from '../../components/ConfirmActionModal';
import { WaitlistPanel } from '../../components/scheduling/WaitlistPanel';
import { useApi } from '../../hooks/useApi';
import {
  apiMessage,
  appointmentService,
  Appointment,
  AppointmentDoctor,
  formatDate,
  formatDateTime,
  fullName,
  schedulingService,
  toDateInput,
  WaitlistEntry,
} from '../../services/emrService';

const statusConfig: Record<string, { label: string; color: string; dot: string }> = {
  CONFIRMED: { label: 'Confirmed', color: 'bg-secondary-100 text-secondary-700 dark:bg-secondary-900/40 dark:text-secondary-300', dot: 'bg-secondary-500' },
  SCHEDULED: { label: 'Scheduled', color: 'bg-primary-100 text-primary-700 dark:bg-primary-900/40 dark:text-primary-300', dot: 'bg-primary-500' },
  CHECKED_IN: { label: 'Checked in', color: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300', dot: 'bg-indigo-500' },
  COMPLETED: { label: 'Completed', color: 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400', dot: 'bg-neutral-400' },
  CANCELLED: { label: 'Cancelled', color: 'bg-error-100 text-error-700 dark:bg-error-900/40 dark:text-error-300', dot: 'bg-error-500' },
  NO_SHOW: { label: 'No show', color: 'bg-accent-100 text-accent-700 dark:bg-accent-900/40 dark:text-accent-300', dot: 'bg-accent-500' },
};
const statusOf = (s: string) => statusConfig[s] || { label: s, color: 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400', dot: 'bg-neutral-400' };
const avatarFor = (doc?: AppointmentDoctor) => ((doc?.firstName || '').length % 2 === 0 ? '👨‍⚕️' : '👩‍⚕️');
const isActive = (s: string) => s === 'SCHEDULED' || s === 'CONFIRMED';

export const AppointmentsPage: React.FC = () => {
  const { data: appointments, loading, error, reload } = useApi<Appointment[]>(() => appointmentService.list(), []);
  const { data: doctorsData } = useApi<AppointmentDoctor[]>(() => appointmentService.doctors(), []);
  const { data: waitlistData, loading: waitlistLoading, reload: reloadWaitlist } = useApi<WaitlistEntry[]>(() => schedulingService.waitlist(), []);
  const doctors = useMemo(() => doctorsData || [], [doctorsData]);
  const waitlist = useMemo(() => (waitlistData || []).filter((e) => e.status === 'WAITING' || e.status === 'OFFERED'), [waitlistData]);

  const [activeTab, setActiveTab] = useState<'upcoming' | 'past'>('upcoming');
  const [bookingMode, setBookingMode] = useState<BookingMode | null>(null);
  const [bookingAppointment, setBookingAppointment] = useState<Appointment | null>(null);
  const [bookingEntry, setBookingEntry] = useState<WaitlistEntry | null>(null);

  const [cancelTarget, setCancelTarget] = useState<Appointment | null>(null);

  const [showJoinForm, setShowJoinForm] = useState(false);
  const [joinDoctorId, setJoinDoctorId] = useState('');
  const [joinDate, setJoinDate] = useState('');
  const [joinReason, setJoinReason] = useState('');
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [waitlistBusyId, setWaitlistBusyId] = useState<string | null>(null);
  const [leaveTarget, setLeaveTarget] = useState<WaitlistEntry | null>(null);

  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const list = useMemo(() => appointments || [], [appointments]);
  const now = Date.now();
  const upcoming = useMemo(
    () => list.filter((a) => isActive(a.status) && new Date(a.scheduledAt).getTime() >= now).sort((a, b) => +new Date(a.scheduledAt) - +new Date(b.scheduledAt)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [list]
  );
  const past = useMemo(
    () => list.filter((a) => !(isActive(a.status) && new Date(a.scheduledAt).getTime() >= now)).sort((a, b) => +new Date(b.scheduledAt) - +new Date(a.scheduledAt)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [list]
  );

  const refreshAll = () => {
    reload();
    reloadWaitlist();
  };

  const openBooking = (mode: BookingMode, appointment?: Appointment | null, entry?: WaitlistEntry | null) => {
    setActionError(null);
    setNotice(null);
    setBookingAppointment(appointment || null);
    setBookingEntry(entry || null);
    setBookingMode(mode);
  };
  const closeBooking = () => {
    setBookingMode(null);
    setBookingAppointment(null);
    setBookingEntry(null);
  };

  const confirmCancel = async (reason: string) => {
    if (!cancelTarget) return;
    const res = await appointmentService.cancel(cancelTarget.id, reason || undefined);
    const offered = res?.data?.offered?.length || 0;
    setNotice(offered > 0 ? `Appointment cancelled. The freed slot was offered to ${offered} waiting patient${offered === 1 ? '' : 's'}.` : 'Appointment cancelled.');
    setCancelTarget(null);
    refreshAll();
  };

  const handleLeaveWaitlist = async (entry: WaitlistEntry) => {
    setWaitlistBusyId(entry.id);
    try {
      await schedulingService.leaveWaitlist(entry.id);
      setLeaveTarget(null);
      setNotice('You have been removed from the waitlist.');
      reloadWaitlist();
    } finally {
      setWaitlistBusyId(null);
    }
  };

  const handleJoinWaitlist = async () => {
    if (!joinReason.trim()) return;
    setJoining(true);
    setJoinError(null);
    try {
      await schedulingService.joinWaitlist({
        doctorId: joinDoctorId || null,
        preferredDate: joinDate || null,
        reason: joinReason.trim(),
      });
      setNotice('Added to the waitlist. We will offer you the next freed slot — keep an eye on this page.');
      setShowJoinForm(false);
      setJoinDoctorId('');
      setJoinDate('');
      setJoinReason('');
      reloadWaitlist();
    } catch (err) {
      setJoinError(apiMessage(err, 'Could not join the waitlist.'));
    } finally {
      setJoining(false);
    }
  };

  const today = toDateInput(new Date());
  const visible = activeTab === 'upcoming' ? upcoming : past;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold font-headline text-neutral-900 dark:text-white">Appointments</h1>
          <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-0.5">Manage your healthcare consultations</p>
        </div>
        <motion.button
          whileHover={{ scale: 1.04 }}
          whileTap={{ scale: 0.97 }}
          onClick={() => openBooking('book')}
          className="flex items-center gap-2 px-5 py-2.5 rounded-xl font-semibold text-sm text-white bg-gradient-to-r from-blue-500 to-cyan-400 hover:from-blue-600 hover:to-cyan-500 shadow-elevation-2 hover:shadow-elevation-3 transition-all duration-300"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
          </svg>
          Book Appointment
        </motion.button>
      </div>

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

      {notice && (
        <motion.div
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-secondary-50 dark:bg-secondary-950/30 text-sm text-secondary-700 dark:text-secondary-300 border border-secondary-100 dark:border-secondary-900/40"
        >
          <span>{notice}</span>
          <button onClick={() => setNotice(null)} aria-label="Dismiss" className="text-secondary-500 hover:text-secondary-700 dark:hover:text-secondary-200">✕</button>
        </motion.div>
      )}
      {actionError && (
        <div className="px-4 py-3 rounded-xl bg-error-50 dark:bg-error-950/30 text-sm text-error-700 dark:text-error-300 border border-error-100 dark:border-error-900/40">
          {actionError}
        </div>
      )}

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
                    <button onClick={() => openBooking('book')} className="px-4 py-2 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-blue-500 to-cyan-400">Book Now</button>
                  ) : undefined
                }
              />
            </div>
          ) : (
            visible.map((apt) => {
              const sc = statusOf(apt.status);
              const when = formatDateTime(apt.scheduledAt);
              const canChange = isActive(apt.status) && new Date(apt.scheduledAt).getTime() > now;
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
                      {(apt.rescheduleCount || 0) > 0 && apt.rescheduledAt && (
                        <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-2">↻ Rescheduled{(apt.rescheduleCount || 0) > 1 ? ` ${apt.rescheduleCount} times` : ''} · last on {formatDate(apt.rescheduledAt)}</p>
                      )}
                      {apt.status === 'CANCELLED' && apt.cancelReason && (
                        <p className="text-xs text-error-600 dark:text-error-400 mt-2">Cancelled: {apt.cancelReason}</p>
                      )}
                    </div>
                    {canChange && (
                      <div className="flex flex-col gap-2 flex-shrink-0">
                        <motion.button
                          whileHover={{ scale: 1.03 }}
                          whileTap={{ scale: 0.97 }}
                          onClick={() => openBooking('reschedule', apt)}
                          className="px-3 py-1.5 rounded-xl text-xs font-semibold text-primary-700 dark:text-primary-300 bg-primary-50 dark:bg-primary-950/30 hover:bg-primary-100 dark:hover:bg-primary-900/40 transition-colors"
                        >
                          Reschedule
                        </motion.button>
                        <button
                          onClick={() => setCancelTarget(apt)}
                          className="px-3 py-1.5 rounded-xl text-xs font-semibold text-error-600 dark:text-error-400 bg-error-50 dark:bg-error-950/20 hover:bg-error-100 dark:hover:bg-error-950/40 transition-colors"
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                  </div>
                </motion.div>
              );
            })
          )}
        </motion.div>
      )}

      <motion.section
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.08 }}
        className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-5 shadow-elevation-1"
      >
        <div className="flex items-start justify-between gap-3 flex-wrap mb-4">
          <div>
            <h2 className="font-bold text-neutral-900 dark:text-white flex items-center gap-2">
              <span>🎟️</span> Waitlist
            </h2>
            <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-0.5">
              Can&apos;t find a slot? Join the waitlist and we&apos;ll offer you the next appointment that frees up.
            </p>
          </div>
          <motion.button
            whileHover={{ scale: 1.03 }}
            whileTap={{ scale: 0.97 }}
            onClick={() => { setJoinError(null); setShowJoinForm((v) => !v); }}
            className="px-4 py-2 rounded-xl text-sm font-semibold text-primary-700 dark:text-primary-300 bg-primary-50 dark:bg-primary-950/30 hover:bg-primary-100 dark:hover:bg-primary-900/40 transition-colors"
          >
            {showJoinForm ? 'Close' : 'Join waitlist'}
          </motion.button>
        </div>

        {showJoinForm && (
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} className="overflow-hidden mb-4">
            <div className="rounded-xl border border-primary-100 dark:border-primary-900/40 bg-primary-50/50 dark:bg-primary-950/10 p-4 space-y-3">
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1.5">Doctor</label>
                  <select
                    value={joinDoctorId}
                    onChange={(e) => setJoinDoctorId(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-sm text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                  >
                    <option value="">Any available doctor</option>
                    {doctors.map((doc) => (
                      <option key={doc.id} value={doc.id}>Dr. {fullName(doc)}{doc.doctorProfile?.specialization ? ` — ${doc.doctorProfile.specialization}` : ''}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1.5">Preferred date (optional)</label>
                  <input
                    type="date"
                    min={today}
                    value={joinDate}
                    onChange={(e) => setJoinDate(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-sm text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1.5">Why do you need an appointment?</label>
                <textarea
                  value={joinReason}
                  onChange={(e) => setJoinReason(e.target.value)}
                  rows={2}
                  placeholder="e.g. Persistent headache for 3 days, would like to be seen this week"
                  className="w-full px-3 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-sm text-neutral-900 dark:text-white placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40 resize-none"
                />
              </div>
              {joinError && <p className="text-xs text-error-600 dark:text-error-400">{joinError}</p>}
              <div className="flex justify-end">
                <motion.button
                  whileHover={{ scale: 1.03 }}
                  whileTap={{ scale: 0.97 }}
                  onClick={handleJoinWaitlist}
                  disabled={joining || !joinReason.trim()}
                  className="px-5 py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-blue-500 to-cyan-400 disabled:opacity-50 disabled:cursor-not-allowed shadow-elevation-1"
                >
                  {joining ? 'Joining…' : 'Join waitlist'}
                </motion.button>
              </div>
            </div>
          </motion.div>
        )}

        <WaitlistPanel
          entries={waitlist}
          loading={waitlistLoading && !waitlistData}
          busyId={waitlistBusyId}
          onBook={(entry) => openBooking('waitlist', null, entry)}
          onLeave={(entry) => setLeaveTarget(entry)}
        />
      </motion.section>

      <BookingModal
        open={bookingMode !== null}
        mode={bookingMode || 'book'}
        doctors={doctors}
        appointment={bookingAppointment}
        entry={bookingEntry}
        onClose={closeBooking}
        onDone={refreshAll}
      />

      <ConfirmActionModal
        open={leaveTarget !== null}
        tone="warning"
        title="Leave the waiting list?"
        subject={leaveTarget ? `${leaveTarget.doctor ? `Dr. ${fullName(leaveTarget.doctor)}` : 'Any doctor'}${leaveTarget.preferredDate ? ` · ${formatDateTime(leaveTarget.preferredDate).date}` : ''}` : undefined}
        description="Your waitlist request is removed and you will no longer be offered a freed slot for it."
        consequences={[
          'You are taken off the waiting list for this request.',
          'Any slot offer already sent to you is withdrawn.',
          'If you still want an appointment, you have to join the waitlist again.',
        ]}
        confirmLabel="Leave waitlist"
        busyLabel="Leaving…"
        cancelLabel="Stay on waitlist"
        errorFallback="Could not leave the waitlist."
        onClose={() => setLeaveTarget(null)}
        onConfirm={() => (leaveTarget ? handleLeaveWaitlist(leaveTarget) : Promise.resolve())}
      />

      <ConfirmActionModal
        open={cancelTarget !== null}
        title="Cancel this appointment?"
        subject={cancelTarget ? `Dr. ${fullName(cancelTarget.doctor, 'Doctor')} · ${formatDateTime(cancelTarget.scheduledAt).date} at ${formatDateTime(cancelTarget.scheduledAt).time}` : undefined}
        description="The appointment is released and the slot is offered to patients on the waiting list."
        consequences={[
          'Your appointment with the doctor is cancelled and the slot is freed.',
          'Patients on the waiting list are offered the slot automatically.',
          'If you still need to be seen, you will have to book a new appointment.',
        ]}
        reason={{ label: 'Reason for cancelling', placeholder: 'e.g. feeling better, schedule clash', maxLength: 200 }}
        confirmLabel="Cancel appointment"
        busyLabel="Cancelling…"
        cancelLabel="Keep appointment"
        errorFallback="Could not cancel the appointment."
        onClose={() => setCancelTarget(null)}
        onConfirm={confirmCancel}
      />
    </div>
  );
};
