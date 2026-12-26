import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion, Variants, useMotionValue, useReducedMotion, animate, useTransform } from 'framer-motion';

export const EASE_OUT = [0.22, 1, 0.36, 1] as const;

export const fadeUp: Variants = {
  hidden: { opacity: 0, y: 18 },
  show: { opacity: 1, y: 0, transition: { duration: 0.45, ease: EASE_OUT } },
  exit: { opacity: 0, y: -10, transition: { duration: 0.2 } },
};

export const fadeIn: Variants = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: { duration: 0.35 } },
  exit: { opacity: 0, transition: { duration: 0.15 } },
};

export const scaleIn: Variants = {
  hidden: { opacity: 0, scale: 0.94 },
  show: { opacity: 1, scale: 1, transition: { duration: 0.4, ease: EASE_OUT } },
  exit: { opacity: 0, scale: 0.96, transition: { duration: 0.15 } },
};

export const slideInRight: Variants = {
  hidden: { opacity: 0, x: 32 },
  show: { opacity: 1, x: 0, transition: { duration: 0.4, ease: EASE_OUT } },
  exit: { opacity: 0, x: 32, transition: { duration: 0.2 } },
};

export const staggerContainer: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.07, delayChildren: 0.04 } },
};

/**
 * Animates the incoming route without holding the old page on screen while it exits.
 * Exit-gated transitions (AnimatePresence mode="wait") can leave a blank outlet when an exit
 * animation never finishes, so navigation must mount the new page immediately.
 */
export const RouteTransition: React.FC<{ routeKey: string; children: React.ReactNode }> = ({ routeKey, children }) => {
  const reduce = useReducedMotion();
  if (reduce) return <>{children}</>;
  return (
    <motion.div
      key={routeKey}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, ease: EASE_OUT }}
    >
      {children}
    </motion.div>
  );
};

/** Wraps every route page in a soft enter/exit transition. */
export const PageTransition: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className = '' }) => {
  const reduce = useReducedMotion();
  return (
    <motion.div
      className={className}
      initial={reduce ? false : { opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      exit={reduce ? undefined : { opacity: 0, y: -8 }}
      transition={{ duration: 0.4, ease: EASE_OUT }}
    >
      {children}
    </motion.div>
  );
};

/** Reveals children when they scroll into view. */
export const Reveal: React.FC<{ children: React.ReactNode; delay?: number; className?: string; y?: number }> = ({
  children,
  delay = 0,
  className = '',
  y = 20,
}) => {
  const reduce = useReducedMotion();
  return (
    <motion.div
      className={className}
      initial={reduce ? false : { opacity: 0, y }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-40px' }}
      transition={{ duration: 0.5, ease: EASE_OUT, delay }}
    >
      {children}
    </motion.div>
  );
};

/** Card with a subtle lift and glow on hover. */
export const MotionCard: React.FC<{
  children: React.ReactNode;
  className?: string;
  onClick?: () => void;
  delay?: number;
}> = ({ children, className = '', onClick, delay = 0 }) => {
  const reduce = useReducedMotion();
  return (
    <motion.div
      layout
      variants={fadeUp}
      initial="hidden"
      animate="show"
      exit="exit"
      transition={{ delay }}
      whileHover={reduce || !onClick ? undefined : { y: -3, transition: { duration: 0.18 } }}
      whileTap={reduce || !onClick ? undefined : { scale: 0.985 }}
      onClick={onClick}
      className={className}
    >
      {children}
    </motion.div>
  );
};

/** Animated count-up number, settles on the real value. */
export const AnimatedNumber: React.FC<{ value: number; duration?: number; className?: string; suffix?: string; prefix?: string; decimals?: number }> = ({
  value,
  duration = 0.9,
  className = '',
  suffix = '',
  prefix = '',
  decimals = 0,
}) => {
  const reduce = useReducedMotion();
  const mv = useMotionValue(reduce ? value : 0);
  const text = useTransform(mv, (v) => `${prefix}${v.toFixed(decimals)}${suffix}`);
  const [display, setDisplay] = useState(reduce ? value : 0);

  useEffect(() => {
    if (reduce) {
      setDisplay(value);
      return;
    }
    const controls = animate(mv, value, { duration, ease: EASE_OUT });
    const unsub = mv.on('change', (v) => setDisplay(Number(v.toFixed(decimals))));
    return () => {
      controls.stop();
      unsub();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, reduce]);

  // `text` keeps the transform live for consumers; render numeric state for accessibility.
  void text;
  return (
    <span className={className} aria-label={`${prefix}${value}${suffix}`}>
      {prefix}
      {display.toFixed(decimals)}
      {suffix}
    </span>
  );
};

/** Right-hand fly-out drawer used for detail views. */
export const Flyout: React.FC<{
  open: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  widthClass?: string;
}> = ({ open, onClose, title, subtitle, children, widthClass = 'max-w-md' }) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-50 flex justify-end" initial="hidden" animate="show" exit="hidden">
          <motion.div
            className="absolute inset-0 bg-neutral-950/40 backdrop-blur-[2px]"
            variants={{ hidden: { opacity: 0 }, show: { opacity: 1 } }}
            transition={{ duration: 0.25 }}
            onClick={onClose}
          />
          <motion.aside
            role="dialog"
            aria-modal="true"
            className={`relative h-full w-full ${widthClass} bg-white dark:bg-neutral-900 shadow-2xl border-l border-neutral-100 dark:border-neutral-800 flex flex-col`}
            variants={{ hidden: { x: '100%' }, show: { x: 0 } }}
            transition={{ type: 'spring', stiffness: 320, damping: 34 }}
          >
            <div className="flex items-start justify-between gap-4 px-6 py-5 border-b border-neutral-100 dark:border-neutral-800">
              <div className="min-w-0">
                {title && <h2 className="text-lg font-bold text-neutral-900 dark:text-white font-headline truncate">{title}</h2>}
                {subtitle && <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">{subtitle}</p>}
              </div>
              <button
                onClick={onClose}
                aria-label="Close panel"
                className="p-2 rounded-xl text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800 hover:text-neutral-900 dark:hover:text-white transition-colors"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
          </motion.aside>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

/** Shimmering skeleton block for loading states. */
export const Skeleton: React.FC<{ className?: string }> = ({ className = 'h-4 w-full' }) => (
  <div className={`animate-pulse rounded-lg bg-neutral-200/70 dark:bg-neutral-800 ${className}`} />
);

/** Full-section loading placeholder. */
export const PageLoader: React.FC<{ label?: string }> = ({ label = 'Loading your data…' }) => (
  <div className="space-y-4 animate-fade-in" aria-busy="true" aria-live="polite">
    <div className="flex items-center gap-3 text-sm text-neutral-500 dark:text-neutral-400">
      <span className="w-4 h-4 rounded-full border-2 border-orange-500 border-t-transparent animate-spin" />
      {label}
    </div>
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      {[0, 1, 2, 3].map((i) => (
        <Skeleton key={i} className="h-28 rounded-2xl" />
      ))}
    </div>
    <Skeleton className="h-64 rounded-2xl" />
  </div>
);

/** Error banner with retry, shown instead of fake data. */
export const ErrorPanel: React.FC<{ message: string; onRetry?: () => void }> = ({ message, onRetry }) => (
  <div className="rounded-2xl border border-error-200 dark:border-error-900/60 bg-error-50 dark:bg-error-950/30 p-5 flex items-center justify-between gap-4">
    <div className="flex items-start gap-3">
      <span className="text-xl">⚠️</span>
      <div>
        <p className="text-sm font-semibold text-error-700 dark:text-error-300">Could not load data</p>
        <p className="text-xs text-error-600/80 dark:text-error-400/80 mt-0.5">{message}</p>
      </div>
    </div>
    {onRetry && (
      <button onClick={onRetry} className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-white dark:bg-neutral-900 border border-error-200 dark:border-error-800 text-error-700 dark:text-error-300 hover:bg-error-50 transition-colors">
        Retry
      </button>
    )}
  </div>
);

/** Decorative animated gradient orbs for hero/header areas. */
export const AmbientOrbs: React.FC<{ className?: string }> = ({ className = '' }) => {
  const reduce = useReducedMotion();
  return (
    <div className={`pointer-events-none absolute inset-0 overflow-hidden ${className}`} aria-hidden="true">
      <motion.div
        className="absolute -top-16 -right-10 w-56 h-56 rounded-full bg-white/15 blur-3xl"
        animate={reduce ? undefined : { x: [0, 18, -8, 0], y: [0, 12, 0], scale: [1, 1.08, 0.96, 1] }}
        transition={{ duration: 14, repeat: Infinity, ease: 'easeInOut' }}
      />
      <motion.div
        className="absolute -bottom-20 left-1/4 w-48 h-48 rounded-full bg-white/10 blur-3xl"
        animate={reduce ? undefined : { x: [0, -20, 10, 0], y: [0, -10, 6, 0] }}
        transition={{ duration: 18, repeat: Infinity, ease: 'easeInOut' }}
      />
    </div>
  );
};

export { motion, AnimatePresence };
