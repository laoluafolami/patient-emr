import React from 'react';
import { formatDate, fullName, WaitlistEntry } from '../../services/emrService';
import { motion } from '../motion';

interface Props {
  entries: WaitlistEntry[];
  loading?: boolean;
  showPatient?: boolean;
  busyId?: string | null;
  onBook?: (entry: WaitlistEntry) => void;
  onLeave?: (entry: WaitlistEntry) => void;
}

const STATUS: Record<string, { label: string; className: string; dot: string; pulse?: boolean }> = {
  WAITING: { label: 'Waiting', className: 'bg-primary-100 text-primary-700 dark:bg-primary-900/40 dark:text-primary-300', dot: 'bg-primary-500' },
  OFFERED: { label: 'Slot offered', className: 'bg-accent-100 text-accent-700 dark:bg-accent-900/40 dark:text-accent-300', dot: 'bg-accent-500', pulse: true },
  BOOKED: { label: 'Booked', className: 'bg-secondary-100 text-secondary-700 dark:bg-secondary-900/40 dark:text-secondary-300', dot: 'bg-secondary-500' },
  CANCELLED: { label: 'Cancelled', className: 'bg-neutral-100 text-neutral-500 dark:bg-neutral-800 dark:text-neutral-400', dot: 'bg-neutral-400' },
};

export const WaitlistPanel: React.FC<Props> = ({ entries, loading, showPatient, busyId, onBook, onLeave }) => {
  if (loading) {
    return (
      <div className="space-y-2">
        {[0, 1].map((i) => <div key={i} className="h-16 rounded-xl bg-neutral-100 dark:bg-neutral-800 animate-pulse" />)}
      </div>
    );
  }
  if (entries.length === 0) {
    return <p className="text-sm text-neutral-500 dark:text-neutral-400">No one is waiting right now.</p>;
  }
  return (
    <motion.ul className="space-y-2" initial="hidden" animate="show" variants={{ hidden: {}, show: { transition: { staggerChildren: 0.05 } } }}>
      {entries.map((entry) => {
        const st = STATUS[entry.status] || STATUS.WAITING;
        const busy = busyId === entry.id;
        return (
          <motion.li
            key={entry.id}
            layout
            variants={{ hidden: { opacity: 0, y: 10 }, show: { opacity: 1, y: 0 } }}
            exit={{ opacity: 0, x: -16 }}
            className={`flex items-center gap-3 flex-wrap p-3.5 rounded-xl border transition-colors ${
              entry.status === 'OFFERED'
                ? 'border-accent-200 dark:border-accent-900/50 bg-accent-50/60 dark:bg-accent-950/20'
                : 'border-neutral-100 dark:border-neutral-800 bg-neutral-50/60 dark:bg-neutral-800/30'
            }`}
          >
            <div className="flex-1 min-w-[160px]">
              <p className="text-sm font-semibold text-neutral-800 dark:text-neutral-100">
                {showPatient && entry.patient ? fullName(entry.patient) : entry.doctor ? `Dr. ${fullName(entry.doctor)}` : 'Any available doctor'}
              </p>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                {entry.preferredDate ? `Prefers ${formatDate(entry.preferredDate)}` : 'No preferred date'}
                {entry.reason ? ` · ${entry.reason}` : ''}
              </p>
            </div>
            <span className={`inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-1 rounded-full ${st.className}`}>
              <motion.span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} animate={st.pulse ? { scale: [1, 1.5, 1], opacity: [1, 0.5, 1] } : undefined} transition={{ duration: 1.4, repeat: Infinity }} />
              {st.label}
            </span>
            <div className="flex items-center gap-2">
              {onBook && (entry.status === 'OFFERED' || entry.status === 'WAITING') && (
                <motion.button
                  whileHover={{ scale: 1.04 }}
                  whileTap={{ scale: 0.96 }}
                  disabled={busy}
                  onClick={() => onBook(entry)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all disabled:opacity-50 ${
                    entry.status === 'OFFERED'
                      ? 'text-white bg-gradient-to-r from-accent-500 to-accent-400 shadow-elevation-1'
                      : 'text-primary-700 dark:text-primary-300 bg-primary-50 dark:bg-primary-950/40 hover:bg-primary-100 dark:hover:bg-primary-900/40'
                  }`}
                >
                  {entry.status === 'OFFERED' ? 'Book now' : 'Book'}
                </motion.button>
              )}
              {onLeave && (entry.status === 'WAITING' || entry.status === 'OFFERED') && (
                <button disabled={busy} onClick={() => onLeave(entry)} className="px-3 py-1.5 rounded-xl text-xs font-semibold text-neutral-500 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-50 transition-colors">
                  Leave
                </button>
              )}
            </div>
          </motion.li>
        );
      })}
    </motion.ul>
  );
};
