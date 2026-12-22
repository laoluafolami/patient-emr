import React, { useEffect, useState } from 'react';
import { apiMessage, formatDateTime, schedulingService, toDateInput } from '../../services/emrService';
import { AnimatePresence, motion } from '../motion';

interface Conflict { id: string; scheduledAt: string; status: string; patientName: string }

interface Props {
  open: boolean;
  doctorId?: string;
  doctorName?: string;
  onClose: () => void;
  onDone: (message: string) => void;
}

/** Records time off for a doctor. If booked appointments fall inside the range, shows them and asks before cancelling. */
export const LeaveDialog: React.FC<Props> = ({ open, doctorId, doctorName, onClose, onDone }) => {
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<Conflict[] | null>(null);

  useEffect(() => {
    if (!open) return;
    const t = toDateInput(new Date());
    setStartDate(t);
    setEndDate(t);
    setReason('');
    setError(null);
    setConflicts(null);
  }, [open]);

  const submit = async (replaceConflicts: boolean) => {
    if (!startDate) return;
    setBusy(true);
    setError(null);
    try {
      const res = await schedulingService.createLeave({
        doctorId,
        startDate,
        endDate: endDate || startDate,
        reason: reason.trim() || undefined,
        replaceConflicts,
      });
      const cancelled = res.data?.cancelledAppointments || 0;
      const offered = res.data?.offered?.length || 0;
      onDone(cancelled > 0
        ? `Time off recorded. ${cancelled} appointment${cancelled === 1 ? '' : 's'} cancelled${offered > 0 ? ` and offered to ${offered} waiting patient${offered === 1 ? '' : 's'}` : ''}.`
        : 'Time off recorded. Those days are now blocked on your schedule.');
    } catch (err: any) {
      const details = err?.response?.data?.details;
      if (details?.code === 'LEAVE_CONFLICTS' && Array.isArray(details.conflicts)) {
        setConflicts(details.conflicts);
        setError(null);
      } else {
        setError(apiMessage(err, 'Could not record time off.'));
      }
    } finally {
      setBusy(false);
    }
  };

  const field = 'w-full px-3 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-sm text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40 transition-all';

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 bg-black/50 backdrop-blur-sm z-[60] flex items-center justify-center p-4"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={busy ? undefined : onClose}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Record time off"
            className="bg-white dark:bg-neutral-900 rounded-2xl shadow-elevation-4 w-full max-w-md border border-neutral-100 dark:border-neutral-800 overflow-hidden"
            initial={{ opacity: 0, y: 24, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.97 }}
            transition={{ type: 'spring', stiffness: 340, damping: 28 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="h-1.5 bg-gradient-to-r from-primary-500 to-cyan-400" />
            <div className="p-6 space-y-4">
              {conflicts ? (
                <>
                  <div>
                    <h3 className="font-bold text-neutral-900 dark:text-white flex items-center gap-2">⚠️ Booked appointments in this period</h3>
                    <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-1">
                      {conflicts.length} appointment{conflicts.length === 1 ? '' : 's'} will be cancelled and the freed slot{conflicts.length === 1 ? '' : 's'} offered to patients on the waitlist.
                    </p>
                  </div>
                  <ul className="max-h-56 overflow-y-auto space-y-2 pr-1">
                    {conflicts.map((c, i) => {
                      const when = formatDateTime(c.scheduledAt);
                      return (
                        <motion.li
                          key={c.id}
                          initial={{ opacity: 0, x: -10 }}
                          animate={{ opacity: 1, x: 0 }}
                          transition={{ delay: i * 0.05 }}
                          className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl bg-accent-50 dark:bg-accent-950/20 border border-accent-100 dark:border-accent-900/40 text-sm"
                        >
                          <span className="font-semibold text-neutral-800 dark:text-neutral-100">{c.patientName}</span>
                          <span className="text-xs text-neutral-500 dark:text-neutral-400">{when.date} · {when.time}</span>
                        </motion.li>
                      );
                    })}
                  </ul>
                  {error && <p className="text-xs text-error-600 dark:text-error-400">{error}</p>}
                  <div className="flex gap-3">
                    <button onClick={() => { setConflicts(null); setError(null); }} disabled={busy} className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-neutral-600 dark:text-neutral-300 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-all disabled:opacity-50">Choose other dates</button>
                    <button
                      onClick={() => submit(true)}
                      disabled={busy}
                      className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-error-500 to-error-600 shadow-lg shadow-error-500/20 disabled:opacity-50 transition-all"
                    >
                      {busy ? 'Working…' : 'Cancel them & record leave'}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <h3 className="font-bold text-neutral-900 dark:text-white">Record time off{doctorName ? ` — Dr. ${doctorName}` : ''}</h3>
                    <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-1">Every slot on these days becomes unavailable for booking.</p>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="leave-start" className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1.5">From</label>
                      <input id="leave-start" type="date" min={toDateInput(new Date())} value={startDate} onChange={(e) => setStartDate(e.target.value)} className={field} />
                    </div>
                    <div>
                      <label htmlFor="leave-end" className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1.5">To</label>
                      <input id="leave-end" type="date" min={startDate || toDateInput(new Date())} value={endDate} onChange={(e) => setEndDate(e.target.value)} className={field} />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="leave-reason" className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1.5">Reason (optional)</label>
                    <input id="leave-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Annual leave, conference, sick day" className={field} />
                  </div>
                  {error && <p className="text-xs text-error-600 dark:text-error-400">{error}</p>}
                  <div className="flex gap-3 pt-1">
                    <button onClick={onClose} disabled={busy} className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-neutral-600 dark:text-neutral-300 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-all disabled:opacity-50">Cancel</button>
                    <button
                      onClick={() => submit(false)}
                      disabled={busy || !startDate}
                      className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-primary-500 to-cyan-400 shadow-lg shadow-primary-500/20 disabled:opacity-50 transition-all"
                    >
                      {busy ? 'Saving…' : 'Record time off'}
                    </button>
                  </div>
                </>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
