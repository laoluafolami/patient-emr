import React from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { LabOrderStatus, VisitStatus } from '../../services/emrService';

export const inputCls =
  'w-full px-3 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-sm text-neutral-900 dark:text-white placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-primary-500/40 focus:border-primary-400 transition-all';

export const Field: React.FC<{ label: string; hint?: string; required?: boolean; children: React.ReactNode; className?: string }> = ({
  label,
  hint,
  required,
  children,
  className = '',
}) => (
  <label className={`block ${className}`}>
    <span className="block text-xs font-semibold text-neutral-600 dark:text-neutral-300 mb-1.5">
      {label}
      {required && <span className="text-rose-500 ml-0.5">*</span>}
    </span>
    {children}
    {hint && <span className="block text-[11px] text-neutral-400 mt-1">{hint}</span>}
  </label>
);

export const initialsOf = (first?: string, last?: string) =>
  `${(first || '?')[0] || '?'}${(last || '')[0] || ''}`.toUpperCase();

export const PatientAvatar: React.FC<{ first?: string; last?: string; size?: 'sm' | 'md' | 'lg'; tone?: string }> = ({
  first,
  last,
  size = 'md',
  tone = 'from-sky-400 to-cyan-400',
}) => {
  const dim = size === 'sm' ? 'w-9 h-9 text-xs rounded-xl' : size === 'lg' ? 'w-14 h-14 text-lg rounded-2xl' : 'w-11 h-11 text-sm rounded-xl';
  return (
    <div className={`${dim} bg-gradient-to-br ${tone} text-white font-bold flex items-center justify-center flex-shrink-0 shadow-elevation-1`}>
      {initialsOf(first, last)}
    </div>
  );
};

export const STATUS_TONE: Record<string, string> = {
  WAITING: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/60',
  TRIAGED: 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800/60',
  ASSIGNED: 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-800/60',
  IN_CONSULTATION: 'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/40 dark:text-violet-300 dark:border-violet-800/60',
  IN_LAB: 'bg-fuchsia-50 text-fuchsia-700 border-fuchsia-200 dark:bg-fuchsia-950/40 dark:text-fuchsia-300 dark:border-fuchsia-800/60',
  AWAITING_REVIEW: 'bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-950/40 dark:text-orange-300 dark:border-orange-800/60',
  AWAITING_PHARMACY: 'bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/40 dark:text-teal-300 dark:border-teal-800/60',
  COMPLETED: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60',
  CANCELLED: 'bg-neutral-100 text-neutral-500 border-neutral-200 dark:bg-neutral-800 dark:text-neutral-400 dark:border-neutral-700',
  ORDERED: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/60',
  SAMPLE_COLLECTED: 'bg-fuchsia-50 text-fuchsia-700 border-fuchsia-200 dark:bg-fuchsia-950/40 dark:text-fuchsia-300 dark:border-fuchsia-800/60',
  RESULT_READY: 'bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-950/40 dark:text-orange-300 dark:border-orange-800/60',
  REVIEWED: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60',
  PENDING: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/60',
  COMPLETE: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60',
  PARTIAL: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/60',
  DISPENSED: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60',
};

export const StatusPill: React.FC<{ status: string; label: string; pulse?: boolean }> = ({ status, label, pulse }) => (
  <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${STATUS_TONE[status] || STATUS_TONE.CANCELLED}`}>
    {pulse && (
      <motion.span
        className="w-1.5 h-1.5 rounded-full bg-current"
        animate={{ opacity: [1, 0.3, 1] }}
        transition={{ duration: 1.4, repeat: Infinity }}
      />
    )}
    {label}
  </span>
);

/** The patient's journey through the clinic, mirrored by the VisitStatus machine. */
export const JOURNEY: Array<{ key: string; label: string; icon: string; states: VisitStatus[]; gradient: string }> = [
  { key: 'checkin', label: 'Check-in', icon: '🛎️', states: ['WAITING'], gradient: 'from-sky-400 to-cyan-400' },
  { key: 'vitals', label: 'Vitals', icon: '🩺', states: [], gradient: 'from-emerald-400 to-teal-400' },
  { key: 'doctor', label: 'Doctor assigned', icon: '👨‍⚕️', states: ['TRIAGED', 'ASSIGNED'], gradient: 'from-indigo-400 to-violet-400' },
  { key: 'consult', label: 'Consultation', icon: '💬', states: ['IN_CONSULTATION'], gradient: 'from-violet-400 to-purple-400' },
  { key: 'lab', label: 'Laboratory', icon: '🧪', states: ['IN_LAB'], gradient: 'from-fuchsia-400 to-rose-400' },
  { key: 'review', label: 'Review', icon: '🩻', states: ['AWAITING_REVIEW'], gradient: 'from-amber-400 to-orange-400' },
  { key: 'pharmacy', label: 'Pharmacy', icon: '💊', states: ['AWAITING_PHARMACY'], gradient: 'from-teal-400 to-emerald-400' },
];

export const journeyIndex = (status: VisitStatus): number => {
  if (status === 'WAITING') return 0;
  if (status === 'TRIAGED' || status === 'ASSIGNED') return 2;
  if (status === 'IN_CONSULTATION') return 3;
  if (status === 'IN_LAB') return 4;
  if (status === 'AWAITING_REVIEW') return 5;
  if (status === 'AWAITING_PHARMACY') return 6;
  if (status === 'COMPLETED') return 6;
  return -1;
};

/** Animated horizontal pipeline showing where a patient is in their visit. */
export const JourneyRail: React.FC<{ status: VisitStatus; compact?: boolean }> = ({ status, compact }) => {
  const reduce = useReducedMotion();
  const current = journeyIndex(status);
  const pct = current <= 0 ? 0 : (current / (JOURNEY.length - 1)) * 100;

  if (compact) {
    return (
      <div className="flex items-center gap-1">
        {JOURNEY.map((step, i) => (
          <div
            key={step.key}
            className={`h-1.5 rounded-full transition-all duration-500 ${
              i <= current ? `bg-gradient-to-r ${step.gradient}` : 'bg-neutral-200 dark:bg-neutral-700'
            } ${i === current ? 'w-7' : 'w-3'}`}
          />
        ))}
      </div>
    );
  }

  return (
    <div className="relative">
      <div className="absolute left-[8%] right-[8%] top-6 h-1 rounded-full bg-neutral-200 dark:bg-neutral-800" />
      <motion.div
        className="absolute left-[8%] top-6 h-1 rounded-full bg-gradient-to-r from-sky-400 via-fuchsia-400 to-emerald-400 origin-left"
        initial={{ width: 0 }}
        animate={{ width: `${pct * 0.84}%` }}
        transition={{ duration: reduce ? 0 : 0.9, ease: [0.22, 1, 0.36, 1] }}
      />
      <div className="relative grid gap-1" style={{ gridTemplateColumns: `repeat(${JOURNEY.length}, minmax(0, 1fr))` }}>
        {JOURNEY.map((step, i) => {
          const done = i < current;
          const active = i === current;
          return (
            <div key={step.key} className="flex flex-col items-center text-center">
              <div className="relative">
                {active && !reduce && status !== 'COMPLETED' && (
                  <motion.span
                    className={`absolute inset-0 rounded-2xl bg-gradient-to-br ${step.gradient}`}
                    animate={{ scale: [1, 1.45, 1], opacity: [0.5, 0, 0.5] }}
                    transition={{ duration: 1.8, repeat: Infinity, ease: 'easeInOut' }}
                  />
                )}
                <motion.div
                  animate={active && !reduce ? { y: [0, -4, 0] } : { y: 0 }}
                  transition={{ duration: 1.8, repeat: active && !reduce ? Infinity : 0, ease: 'easeInOut' }}
                  className={`relative w-12 h-12 rounded-2xl flex items-center justify-center text-lg border transition-all duration-500 ${
                    i <= current
                      ? `bg-gradient-to-br ${step.gradient} text-white border-transparent shadow-elevation-2`
                      : 'bg-white dark:bg-neutral-900 border-neutral-200 dark:border-neutral-700 grayscale opacity-60'
                  }`}
                >
                  {done ? (
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <motion.path
                        initial={{ pathLength: 0 }}
                        animate={{ pathLength: 1 }}
                        transition={{ duration: 0.5, delay: 0.1 * i }}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={3}
                        d="M5 13l4 4L19 7"
                      />
                    </svg>
                  ) : (
                    <span>{step.icon}</span>
                  )}
                </motion.div>
              </div>
              <span
                className={`mt-2 text-[11px] leading-tight font-semibold ${
                  i <= current ? 'text-neutral-800 dark:text-neutral-100' : 'text-neutral-400 dark:text-neutral-500'
                }`}
              >
                {step.label}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

/** One-shot confetti burst for success states. */
export const Confetti: React.FC<{ seed?: number }> = ({ seed = 1 }) => {
  const reduce = useReducedMotion();
  if (reduce) return null;
  const colors = ['#38bdf8', '#a78bfa', '#f472b6', '#34d399', '#fbbf24', '#fb7185'];
  const pieces = Array.from({ length: 26 }, (_, i) => ({
    id: i,
    x: ((i * 37 + seed * 13) % 200) - 100,
    y: -(((i * 53 + seed * 7) % 120) + 40),
    rot: ((i * 71) % 360) - 180,
    color: colors[i % colors.length],
    delay: (i % 5) * 0.03,
    size: 6 + (i % 3) * 3,
  }));
  return (
    <div className="pointer-events-none absolute inset-0 overflow-visible" aria-hidden="true">
      {pieces.map((p) => (
        <motion.span
          key={p.id}
          className="absolute left-1/2 top-1/2 rounded-sm"
          style={{ width: p.size, height: p.size * 0.6, backgroundColor: p.color }}
          initial={{ x: 0, y: 0, opacity: 1, rotate: 0, scale: 1 }}
          animate={{ x: p.x, y: p.y, opacity: [1, 1, 0], rotate: p.rot, scale: [1, 0.9] }}
          transition={{ duration: 1.4, delay: p.delay, ease: 'easeOut' }}
        />
      ))}
    </div>
  );
};

export const isActiveLabStatus = (s: LabOrderStatus) => s === 'ORDERED' || s === 'SAMPLE_COLLECTED';
export const isActiveVisitStatus = (s: VisitStatus) => !['COMPLETED', 'CANCELLED'].includes(s);

export const ageFrom = (dob?: string | null) =>
  dob ? Math.max(0, Math.floor((Date.now() - new Date(dob).getTime()) / 31557600000)) : null;

export const whenTime = (value?: string | null) => {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
};
