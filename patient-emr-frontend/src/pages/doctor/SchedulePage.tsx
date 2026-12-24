import React, { useMemo, useState } from 'react';
import { ToastContainer, useToast } from '../../components/Toast';
import { EmptyState } from '../../components/dashboard/EmptyState';
import {
  AnimatedNumber,
  AnimatePresence,
  ErrorPanel,
  MotionCard,
  PageLoader,
  PageTransition,
  fadeUp,
  motion,
  staggerContainer,
} from '../../components/motion';
import { ConfirmActionModal } from '../../components/ConfirmActionModal';
import { BookingModal } from '../../components/scheduling/BookingModal';
import { LeaveDialog } from '../../components/scheduling/LeaveDialog';
import { WaitlistPanel } from '../../components/scheduling/WaitlistPanel';
import { useApi } from '../../hooks/useApi';
import {
  appointmentService,
  apiMessage,
  DoctorLeave,
  formatDate,
  fullName,
  Appointment,
  AppointmentDoctor,
  schedulingService,
  WaitlistEntry,
} from '../../services/emrService';

const DAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DAY_LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const HOURS = ['08:00', '09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00'];

const STATUS_OPTIONS = ['SCHEDULED', 'CONFIRMED', 'COMPLETED', 'CANCELLED', 'NO_SHOW'];

const statusColors: Record<string, string> = {
  CONFIRMED: 'bg-secondary-100 text-secondary-700 dark:bg-secondary-900/40 dark:text-secondary-300',
  SCHEDULED: 'bg-primary-100 text-primary-700 dark:bg-primary-900/40 dark:text-primary-300',
  COMPLETED: 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400',
  CANCELLED: 'bg-error-100 text-error-700 dark:bg-error-900/40 dark:text-error-300',
  NO_SHOW: 'bg-accent-100 text-accent-700 dark:bg-accent-900/40 dark:text-accent-300',
};

const startOfWeek = (d: Date) => {
  const copy = new Date(d);
  copy.setHours(0, 0, 0, 0);
  const day = (copy.getDay() + 6) % 7; // Monday = 0
  copy.setDate(copy.getDate() - day);
  return copy;
};

const dayKey = (d: Date) => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const fmtTime = (d: string) =>
  new Date(d).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });

const hourSlot = (d: string) => `${String(new Date(d).getHours()).padStart(2, '0')}:00`;

export const SchedulePage: React.FC = () => {
  const { toasts, success, error: toastError, removeToast } = useToast();
  const [view, setView] = useState<'week' | 'list'>('list');
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const { data, loading, error, reload } = useApi<Appointment[]>(() => appointmentService.list({ limit: 200 }), []);
  const { data: leaves, reload: reloadLeaves } = useApi<DoctorLeave[]>(() => schedulingService.leaves(), []);
  const { data: waitlist, loading: waitlistLoading, reload: reloadWaitlist } = useApi<WaitlistEntry[]>(() => schedulingService.waitlist(), []);
  const { data: doctorsData } = useApi<AppointmentDoctor[]>(() => appointmentService.doctors(), []);
  const [showLeave, setShowLeave] = useState(false);
  const [leaveBusyId, setLeaveBusyId] = useState<string | null>(null);
  const [leaveTarget, setLeaveTarget] = useState<DoctorLeave | null>(null);
  const [waitlistBooking, setWaitlistBooking] = useState<WaitlistEntry | null>(null);

  const today = useMemo(() => new Date(), []);
  const weekStart = useMemo(() => startOfWeek(today), [today]);
  const weekDays = useMemo(
    () => Array.from({ length: 7 }, (_, i) => {
      const d = new Date(weekStart);
      d.setDate(weekStart.getDate() + i);
      return d;
    }),
    [weekStart]
  );
  const weekKeys = useMemo(() => new Set(weekDays.map(dayKey)), [weekDays]);

  const weekAppointments = useMemo(
    () =>
      (data || [])
        .filter((a) => a.status !== 'CANCELLED' && weekKeys.has(dayKey(new Date(a.scheduledAt))))
        .sort((a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime()),
    [data, weekKeys]
  );

  if (loading) return <PageLoader label="Loading schedule…" />;
  if (error || !data) return <ErrorPanel message={error || 'Schedule unavailable.'} onRetry={reload} />;

  const confirmed = weekAppointments.filter((a) => a.status === 'CONFIRMED').length;
  const scheduled = weekAppointments.filter((a) => a.status === 'SCHEDULED').length;

  const handleStatusChange = async (apt: Appointment, status: string) => {
    if (status === apt.status) return;
    setUpdatingId(apt.id);
    try {
      await appointmentService.update(apt.id, { status });
      success(`Appointment marked as ${status.toLowerCase().replace('_', ' ')}.`);
      await reload();
    } catch (err) {
      toastError(apiMessage(err, 'Failed to update appointment status.'));
    } finally {
      setUpdatingId(null);
    }
  };

  const handleCancelLeave = async (leave: DoctorLeave) => {
    setLeaveBusyId(leave.id);
    try {
      await schedulingService.cancelLeave(leave.id);
      setLeaveTarget(null);
      success('Time off cancelled — those days are open for booking again.');
      await reloadLeaves();
    } finally {
      setLeaveBusyId(null);
    }
  };

  const stats = [
    { label: 'This Week', value: weekAppointments.length, icon: '📅', color: 'from-purple-500 to-indigo-400' },
    { label: 'Confirmed', value: confirmed, icon: '✅', color: 'from-secondary-500 to-green-400' },
    { label: 'Scheduled', value: scheduled, icon: '🕐', color: 'from-primary-500 to-blue-400' },
  ];

  const todayKey = dayKey(today);

  return (
    <PageTransition>
      <div className="space-y-6">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="text-2xl font-bold font-headline text-neutral-900 dark:text-white">Schedule</h1>
            <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-0.5">
              {today.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
            </p>
          </div>
          <div className="flex gap-1 p-1 bg-neutral-100 dark:bg-neutral-800 rounded-xl">
            {(['list', 'week'] as const).map((v) => (
              <button
                key={v}
                onClick={() => setView(v)}
                className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition-all capitalize ${view === v ? 'bg-white dark:bg-neutral-700 text-neutral-900 dark:text-white shadow-elevation-1' : 'text-neutral-500 dark:text-neutral-400'}`}
              >
                {v === 'list' ? '📋 List' : '📅 Week'}
              </button>
            ))}
          </div>
        </div>

        {/* Stats */}
        <motion.div variants={staggerContainer} initial="hidden" animate="show" className="grid grid-cols-3 gap-4">
          {stats.map((s) => (
            <MotionCard key={s.label} className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-4 shadow-elevation-1">
              <div className={`w-10 h-10 rounded-xl bg-gradient-to-br ${s.color} flex items-center justify-center text-lg mb-3`}>{s.icon}</div>
              <p className="text-2xl font-bold text-neutral-900 dark:text-white">
                <AnimatedNumber value={s.value} />
              </p>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">{s.label}</p>
            </MotionCard>
          ))}
        </motion.div>

        <AnimatePresence mode="wait">
          {view === 'list' ? (
            <motion.div key="list" variants={fadeUp} initial="hidden" animate="show" exit="exit" className="space-y-3">
              {weekAppointments.length === 0 ? (
                <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 shadow-elevation-1 p-8">
                  <EmptyState icon="📅" title="No appointments this week" description="Appointments booked for you this week will appear here." />
                </div>
              ) : (
                weekDays.map((day, idx) => {
                  const key = dayKey(day);
                  const dayApts = weekAppointments.filter((a) => dayKey(new Date(a.scheduledAt)) === key);
                  if (dayApts.length === 0) return null;
                  return (
                    <motion.div
                      key={key}
                      layout
                      className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 shadow-elevation-1 overflow-hidden"
                    >
                      <div className="px-5 py-3 bg-neutral-50 dark:bg-neutral-800/50 border-b border-neutral-100 dark:border-neutral-800 flex items-center gap-2">
                        <p className="text-sm font-bold text-neutral-700 dark:text-neutral-200">{DAY_LONG[idx]}</p>
                        <span className="text-xs text-neutral-400">
                          {day.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                        </span>
                        {key === todayKey && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300">Today</span>
                        )}
                      </div>
                      <div className="divide-y divide-neutral-50 dark:divide-neutral-800">
                        {dayApts.map((apt) => (
                          <div key={apt.id} className="flex items-center gap-4 px-5 py-3.5 hover:bg-purple-50/40 dark:hover:bg-purple-950/10 transition-colors flex-wrap">
                            <div className="text-right w-14 flex-shrink-0">
                              <p className="text-sm font-bold text-neutral-700 dark:text-neutral-200">{fmtTime(apt.scheduledAt)}</p>
                              <p className="text-[10px] text-neutral-400">{apt.duration}min</p>
                            </div>
                            <div className={`w-1 self-stretch rounded-full flex-shrink-0 min-h-[36px] ${apt.status === 'CONFIRMED' ? 'bg-secondary-400' : apt.status === 'COMPLETED' ? 'bg-neutral-300 dark:bg-neutral-600' : 'bg-primary-400'}`} />
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-semibold text-neutral-800 dark:text-neutral-100 truncate">{fullName(apt.patient, 'Patient')}</p>
                              <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate">{apt.reason || 'Consultation'}</p>
                            </div>
                            <span className={`text-[10px] font-bold px-2.5 py-1 rounded-full flex-shrink-0 ${statusColors[apt.status] || statusColors.SCHEDULED}`}>
                              {apt.status.toLowerCase().replace('_', ' ')}
                            </span>
                            <select
                              aria-label="Update appointment status"
                              value={apt.status}
                              disabled={updatingId === apt.id}
                              onChange={(e) => void handleStatusChange(apt, e.target.value)}
                              className="text-[11px] font-semibold rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-purple-500/40 disabled:opacity-50"
                            >
                              {STATUS_OPTIONS.map((s) => (
                                <option key={s} value={s}>{s.charAt(0) + s.slice(1).toLowerCase().replace('_', ' ')}</option>
                              ))}
                            </select>
                          </div>
                        ))}
                      </div>
                    </motion.div>
                  );
                })
              )}
            </motion.div>
          ) : (
            /* Week grid view */
            <motion.div
              key="week"
              variants={fadeUp}
              initial="hidden"
              animate="show"
              exit="exit"
              className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 shadow-elevation-1 overflow-hidden"
            >
              <div className="overflow-x-auto">
                <table className="w-full min-w-[700px]">
                  <thead>
                    <tr className="border-b border-neutral-100 dark:border-neutral-800">
                      <th className="w-16 px-3 py-3 text-xs font-semibold text-neutral-400 text-left">Time</th>
                      {weekDays.map((d, i) => (
                        <th
                          key={DAY_SHORT[i]}
                          className={`px-2 py-3 text-xs font-semibold text-center ${dayKey(d) === todayKey ? 'text-purple-600 dark:text-purple-400' : 'text-neutral-600 dark:text-neutral-300'}`}
                        >
                          {DAY_SHORT[i]}
                          <span className="block text-[10px] font-normal text-neutral-400">{d.getDate()}</span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-50 dark:divide-neutral-800">
                    {HOURS.map((hour) => (
                      <tr key={hour} className="hover:bg-neutral-50/50 dark:hover:bg-neutral-800/30 transition-colors">
                        <td className="px-3 py-2 text-xs font-mono text-neutral-400">{hour}</td>
                        {weekDays.map((day, i) => {
                          const apt = weekAppointments.find(
                            (a) => dayKey(new Date(a.scheduledAt)) === dayKey(day) && hourSlot(a.scheduledAt) === hour
                          );
                          return (
                            <td key={DAY_SHORT[i]} className="px-1 py-1 text-center align-top">
                              {apt && (
                                <div className={`rounded-lg px-2 py-1.5 text-[10px] font-semibold text-left ${statusColors[apt.status] || statusColors.SCHEDULED}`}>
                                  <p className="truncate">{fullName(apt.patient, 'Patient')}</p>
                                  <p className="opacity-70 truncate">{apt.reason || fmtTime(apt.scheduledAt)}</p>
                                </div>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </motion.div>
          )}
        </AnimatePresence>


        {/* Time off + waitlist */}
        <div className="grid lg:grid-cols-2 gap-4">
          <motion.section
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 shadow-elevation-1 p-5"
          >
            <div className="flex items-start justify-between gap-3 mb-4">
              <div>
                <h2 className="font-bold text-neutral-900 dark:text-white flex items-center gap-2"><span>🌴</span> Time off</h2>
                <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-0.5">Block dates so patients can&apos;t book you.</p>
              </div>
              <motion.button
                whileHover={{ scale: 1.03 }}
                whileTap={{ scale: 0.97 }}
                onClick={() => setShowLeave(true)}
                className="px-4 py-2 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-purple-500 to-indigo-500 shadow-elevation-1 flex-shrink-0"
              >
                Record time off
              </motion.button>
            </div>
            {(leaves || []).length === 0 ? (
              <p className="text-sm text-neutral-500 dark:text-neutral-400">No upcoming time off.</p>
            ) : (
              <ul className="space-y-2">
                {(leaves || []).map((leave) => (
                  <motion.li
                    key={leave.id}
                    layout
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="flex items-center justify-between gap-3 p-3.5 rounded-xl border border-purple-100 dark:border-purple-900/40 bg-purple-50/50 dark:bg-purple-950/10"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-neutral-800 dark:text-neutral-100">
                        {formatDate(leave.startDate)}{leave.endDate && formatDate(leave.endDate) !== formatDate(leave.startDate) ? ` – ${formatDate(leave.endDate)}` : ''}
                      </p>
                      {leave.reason && <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate">{leave.reason}</p>}
                    </div>
                    <button
                      disabled={leaveBusyId === leave.id}
                      onClick={() => setLeaveTarget(leave)}
                      className="px-3 py-1.5 rounded-xl text-xs font-semibold text-error-600 dark:text-error-400 bg-error-50 dark:bg-error-950/20 hover:bg-error-100 dark:hover:bg-error-950/40 disabled:opacity-50 transition-colors flex-shrink-0"
                    >
                      {leaveBusyId === leave.id ? 'Cancelling…' : 'Cancel leave'}
                    </button>
                  </motion.li>
                ))}
              </ul>
            )}
          </motion.section>

          <motion.section
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.05 }}
            className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 shadow-elevation-1 p-5"
          >
            <div className="mb-4">
              <h2 className="font-bold text-neutral-900 dark:text-white flex items-center gap-2"><span>🎟️</span> Waitlist requests</h2>
              <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-0.5">Patients waiting for a slot with you or any doctor. Offered entries have a freed slot ready to book.</p>
            </div>
            <WaitlistPanel
              entries={waitlist || []}
              loading={waitlistLoading && !waitlist}
              showPatient
              onBook={(entry) => setWaitlistBooking(entry)}
            />
          </motion.section>
        </div>

        <LeaveDialog
          open={showLeave}
          onClose={() => setShowLeave(false)}
          onDone={async (message) => {
            setShowLeave(false);
            success(message);
            await Promise.all([reloadLeaves(), reload(), reloadWaitlist()]);
          }}
        />

        <BookingModal
          open={waitlistBooking !== null}
          mode="waitlist"
          doctors={doctorsData || []}
          entry={waitlistBooking}
          onClose={() => setWaitlistBooking(null)}
          onDone={() => { void reloadWaitlist(); void reload(); }}
        />

        <ConfirmActionModal
          open={leaveTarget !== null}
          title="Cancel this time off?"
          subject={leaveTarget ? `${formatDate(leaveTarget.startDate)}${leaveTarget.endDate && formatDate(leaveTarget.endDate) !== formatDate(leaveTarget.startDate) ? ` – ${formatDate(leaveTarget.endDate)}` : ''}${leaveTarget.reason ? ` · ${leaveTarget.reason}` : ''}` : undefined}
          description="The leave is removed from your schedule and those days can be booked with patients again."
          consequences={[
            'Your availability reopens for those dates immediately.',
            'The leave entry is deleted and cannot be restored.',
            'Appointments already booked are not affected.',
          ]}
          confirmLabel="Cancel time off"
          busyLabel="Cancelling…"
          cancelLabel="Keep time off"
          errorFallback="Could not cancel time off."
          onClose={() => setLeaveTarget(null)}
          onConfirm={() => (leaveTarget ? handleCancelLeave(leaveTarget) : Promise.resolve())}
        />

        <ToastContainer toasts={toasts} onClose={removeToast} />
      </div>
    </PageTransition>
  );
};
