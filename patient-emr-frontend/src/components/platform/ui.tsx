import React, { useEffect, useId, useRef, useState } from 'react';
import { AnimatePresence, motion, useInView, useReducedMotion } from 'framer-motion';
import { EASE_OUT, fadeUp, staggerContainer } from '../motion';

/* ── Glass surfaces ─────────────────────────────────────────────────────── */

export const GlassCard: React.FC<{ children: React.ReactNode; className?: string; delay?: number }> = ({ children, className = '', delay = 0 }) => (
  <motion.div
    variants={fadeUp}
    transition={{ delay }}
    className={`relative rounded-2xl border border-slate-200/70 dark:border-white/10 bg-white/80 dark:bg-slate-900/60 backdrop-blur-xl shadow-[0_8px_30px_rgba(15,23,42,0.06)] dark:shadow-[0_8px_40px_rgba(0,0,0,0.35)] ${className}`}
  >
    {children}
  </motion.div>
);

/* ── Count-up number ───────────────────────────────────────────────────── */

export const CountUp: React.FC<{ value: number; duration?: number; decimals?: number; className?: string }> = ({ value, duration = 1.1, decimals = 0, className = '' }) => {
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true, margin: '-40px' });
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(0);

  useEffect(() => {
    if (!inView || reduce) { setShown(value); return; }
    let raf = 0;
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / (duration * 1000));
      const eased = 1 - Math.pow(1 - t, 3);
      setShown(value * eased);
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [inView, value, duration, reduce]);

  return <span ref={ref} className={className}>{shown.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}</span>;
};

/* ── Area chart (animated draw + gradient fill) ────────────────────────── */

export interface SeriesPoint { label: string; value: number }

export const AreaChart: React.FC<{ points: SeriesPoint[]; height?: number; color?: string; formatValue?: (n: number) => string }> = ({
  points, height = 170, color = '#84cc16', formatValue = (n) => n.toLocaleString(),
}) => {
  const id = useId().replace(/:/g, '');
  const reduce = useReducedMotion();
  const [hover, setHover] = useState<number | null>(null);
  const w = 640;
  const h = height;
  const pad = { t: 14, b: 24, l: 8, r: 8 };
  const max = Math.max(1, ...points.map((p) => p.value));
  const innerW = w - pad.l - pad.r;
  const innerH = h - pad.t - pad.b;
  const xy = (i: number, v: number): [number, number] => [
    pad.l + (points.length <= 1 ? innerW / 2 : (i / (points.length - 1)) * innerW),
    pad.t + innerH - (v / max) * innerH,
  ];
  // Smooth cubic path through the points.
  const line = points.map((p, i) => {
    const [x, y] = xy(i, p.value);
    if (i === 0) return `M ${x} ${y}`;
    const [px, py] = xy(i - 1, points[i - 1].value);
    const cx = (px + x) / 2;
    return `C ${cx} ${py}, ${cx} ${y}, ${x} ${y}`;
  }).join(' ');
  const area = `${line} L ${pad.l + innerW} ${pad.t + innerH} L ${pad.l} ${pad.t + innerH} Z`;

  return (
    <div className="relative w-full">
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full" style={{ height }} role="img" aria-label="Revenue over time">
        <defs>
          <linearGradient id={`fill-${id}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.38" />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75, 1].map((f) => (
          <line key={f} x1={pad.l} x2={w - pad.r} y1={pad.t + innerH * f} y2={pad.t + innerH * f} stroke="currentColor" strokeOpacity="0.08" strokeDasharray="4 6" className="text-slate-500" />
        ))}
        <motion.path
          d={area}
          fill={`url(#fill-${id})`}
          initial={reduce ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 1.1, delay: 0.35 }}
        />
        <motion.path
          d={line}
          fill="none"
          stroke={color}
          strokeWidth="2.5"
          strokeLinecap="round"
          initial={reduce ? false : { pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 1.4, ease: EASE_OUT }}
        />
        {points.map((p, i) => {
          const [x, y] = xy(i, p.value);
          return (
            <g key={p.label}>
              <rect
                x={x - innerW / Math.max(1, points.length * 2)}
                y={pad.t}
                width={innerW / points.length}
                height={innerH}
                fill="transparent"
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover((cur) => (cur === i ? null : cur))}
              />
              <motion.circle
                cx={x}
                cy={y}
                r={hover === i ? 5.5 : 0}
                fill={color}
                stroke="#fff"
                strokeWidth="2"
                initial={false}
                animate={{ r: hover === i ? 5.5 : 0 }}
                transition={{ type: 'spring', stiffness: 400, damping: 22 }}
              />
              <text x={x} y={h - 6} textAnchor="middle" className="fill-slate-500 dark:fill-slate-400" fontSize="10">{p.label}</text>
            </g>
          );
        })}
      </svg>
      <AnimatePresence>
        {hover !== null && points[hover] && (
          <motion.div
            key={hover}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="pointer-events-none absolute top-0 rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white shadow-lg"
            style={{ left: `${(hover / Math.max(1, points.length - 1)) * 88 + 4}%` }}
          >
            {points[hover].label} · {formatValue(points[hover].value)}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

/* ── Donut chart ───────────────────────────────────────────────────────── */

export const Donut: React.FC<{ slices: Array<{ label: string; value: number; color: string }>; size?: number; centerLabel?: string; centerValue?: string }> = ({
  slices, size = 148, centerLabel, centerValue,
}) => {
  const total = slices.reduce((s, x) => s + x.value, 0) || 1;
  const r = 54;
  const c = 2 * Math.PI * r;
  let offset = 0;
  return (
    <div className="flex items-center gap-5">
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg viewBox="0 0 140 140" className="w-full h-full -rotate-90">
          <circle cx="70" cy="70" r={r} fill="none" stroke="currentColor" strokeOpacity="0.08" strokeWidth="16" className="text-slate-500" />
          {slices.map((s) => {
            const frac = s.value / total;
            const dash = frac * c;
            const el = (
              <motion.circle
                key={s.label}
                cx="70" cy="70" r={r} fill="none" stroke={s.color} strokeWidth="16" strokeLinecap="butt"
                strokeDasharray={`${dash} ${c - dash}`}
                initial={{ strokeDashoffset: -offset + c * 0.05, opacity: 0 }}
                animate={{ strokeDashoffset: -offset, opacity: 1 }}
                transition={{ duration: 0.9, ease: EASE_OUT }}
              />
            );
            offset += dash;
            return el;
          })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-2xl font-black text-slate-900 dark:text-white">{centerValue}</span>
          <span className="text-[10px] uppercase tracking-wider text-slate-500">{centerLabel}</span>
        </div>
      </div>
      <ul className="space-y-1.5 text-sm">
        {slices.map((s) => (
          <li key={s.label} className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
            <span className="w-2.5 h-2.5 rounded-full" style={{ background: s.color }} />
            <span className="min-w-[86px]">{s.label}</span>
            <span className="font-bold text-slate-900 dark:text-white tabular-nums">{s.value}</span>
          </li>
        ))}
      </ul>
    </div>
  );
};

/* ── Status badge ──────────────────────────────────────────────────────── */

const STATUS_STYLES: Record<string, string> = {
  TRIALING: 'bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300',
  ACTIVE: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
  PAST_DUE: 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
  SUSPENDED: 'bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300',
  CANCELLED: 'bg-slate-200 text-slate-600 dark:bg-slate-500/20 dark:text-slate-300',
  PENDING: 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
  SUCCESS: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
  FAILED: 'bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300',
  INACTIVE: 'bg-slate-200 text-slate-600 dark:bg-slate-500/20 dark:text-slate-300',
};

export const StatusPill: React.FC<{ status: string }> = ({ status }) => (
  <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide ${STATUS_STYLES[status] ?? STATUS_STYLES.CANCELLED}`}>
    <motion.span
      className="w-1.5 h-1.5 rounded-full bg-current"
      animate={status === 'ACTIVE' || status === 'TRIALING' ? { opacity: [1, 0.35, 1] } : undefined}
      transition={{ repeat: Infinity, duration: 1.8 }}
    />
    {status.replace('_', ' ')}
  </span>
);

/* ── Fly-out drawer ────────────────────────────────────────────────────── */

export const Flyout: React.FC<{ open: boolean; onClose: () => void; title: React.ReactNode; subtitle?: React.ReactNode; width?: string; children: React.ReactNode }> = ({
  open, onClose, title, subtitle, width = 'max-w-2xl', children,
}) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    if (open) window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[60] flex justify-end">
          <motion.div
            className="absolute inset-0 bg-slate-950/45 backdrop-blur-sm"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            onClick={onClose}
          />
          <motion.aside
            role="dialog" aria-modal="true"
            className={`relative w-full ${width} h-full overflow-y-auto bg-white dark:bg-slate-950 border-l border-slate-200 dark:border-white/10 shadow-2xl`}
            initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }}
            transition={{ type: 'spring', stiffness: 320, damping: 34 }}
          >
            <div className="sticky top-0 z-10 flex items-start justify-between gap-4 px-6 py-4 bg-white/85 dark:bg-slate-950/85 backdrop-blur border-b border-slate-200 dark:border-white/10">
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">{title}</h2>
                {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
              </div>
              <button onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-white/10">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>
            <div className="px-6 py-5">{children}</div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
};

/* ── Small helpers ─────────────────────────────────────────────────────── */

export const Stagger: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className = '' }) => (
  <motion.div variants={staggerContainer} initial="hidden" animate="show" className={className}>{children}</motion.div>
);

export const Field: React.FC<{ label: string; children: React.ReactNode; hint?: string }> = ({ label, children, hint }) => (
  <label className="block">
    <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">{label}</span>
    <div className="mt-1">{children}</div>
    {hint && <span className="text-[11px] text-slate-500 mt-1 block">{hint}</span>}
  </label>
);

export const inputCls = 'w-full rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-lime-500';

export const buttonPrimary = 'inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 dark:bg-lime-400 px-4 py-2 text-sm font-semibold text-white dark:text-slate-950 hover:opacity-90 disabled:opacity-50 transition';
export const buttonGhost = 'inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-white/15 px-4 py-2 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/5 disabled:opacity-50 transition';

export const Skeleton: React.FC<{ className?: string }> = ({ className = 'h-24' }) => (
  <div className={`animate-pulse rounded-2xl bg-slate-200/70 dark:bg-slate-800/60 ${className}`} />
);

export const ErrorNote: React.FC<{ message: string; onRetry?: () => void }> = ({ message, onRetry }) => (
  <div className="rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300 flex items-center justify-between gap-3">
    <span>{message}</span>
    {onRetry && <button onClick={onRetry} className="font-semibold underline">Retry</button>}
  </div>
);

export const Pagination: React.FC<{ page: number; pages: number; onPage: (p: number) => void }> = ({ page, pages, onPage }) => {
  if (pages <= 1) return null;
  return (
    <div className="flex items-center justify-end gap-2 pt-3 text-sm">
      <button disabled={page <= 1} onClick={() => onPage(page - 1)} className={buttonGhost}>Prev</button>
      <span className="text-slate-500">Page {page} of {pages}</span>
      <button disabled={page >= pages} onClick={() => onPage(page + 1)} className={buttonGhost}>Next</button>
    </div>
  );
};
