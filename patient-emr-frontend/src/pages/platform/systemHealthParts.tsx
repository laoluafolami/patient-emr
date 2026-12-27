import React, { useId, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { EASE_OUT } from '../../components/motion';

export type HealthState = 'operational' | 'degraded' | 'critical';

export const STATE_META: Record<HealthState, { label: string; color: string; soft: string; text: string; ring: string }> = {
  operational: { label: 'All systems operational', color: '#34d399', soft: 'rgba(52,211,153,0.14)', text: 'text-emerald-600 dark:text-emerald-300', ring: 'from-emerald-400 via-lime-300 to-teal-400' },
  degraded: { label: 'Degraded — needs attention', color: '#fbbf24', soft: 'rgba(251,191,36,0.15)', text: 'text-amber-600 dark:text-amber-300', ring: 'from-amber-400 via-orange-300 to-yellow-300' },
  critical: { label: 'Critical incident in progress', color: '#fb7185', soft: 'rgba(251,113,133,0.16)', text: 'text-rose-600 dark:text-rose-300', ring: 'from-rose-500 via-red-400 to-orange-400' },
};

export const formatUptime = (seconds: number): string => {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m ${Math.floor(seconds % 60)}s`;
};

/* ── Animated status orb ───────────────────────────────────────────────── */

export const PulseOrb: React.FC<{ state: HealthState; activeAlerts: number }> = ({ state, activeAlerts }) => {
  const reduce = useReducedMotion();
  const meta = STATE_META[state];
  return (
    <div className="relative grid h-36 w-36 sm:h-40 sm:w-40 shrink-0 place-items-center" role="img" aria-label={meta.label}>
      {!reduce && [0, 1, 2].map((i) => (
        <motion.span
          key={i}
          className="absolute inset-0 rounded-full border"
          style={{ borderColor: meta.color }}
          initial={{ scale: 0.72, opacity: 0.55 }}
          animate={{ scale: [0.72, 1.18], opacity: [0.55, 0] }}
          transition={{ duration: 3, repeat: Infinity, delay: i * 1, ease: 'easeOut' }}
        />
      ))}
      <motion.div
        className={`absolute inset-3 rounded-full bg-gradient-to-br ${meta.ring} opacity-70 blur-xl`}
        animate={reduce ? undefined : { scale: [1, 1.12, 1], opacity: [0.55, 0.85, 0.55] }}
        transition={{ duration: 4, repeat: Infinity, ease: 'easeInOut' }}
      />
      <motion.div
        className={`absolute inset-4 rounded-full bg-gradient-to-br ${meta.ring} p-[2px]`}
        animate={reduce ? undefined : { rotate: 360 }}
        transition={{ duration: 14, repeat: Infinity, ease: 'linear' }}
      >
        <div className="h-full w-full rounded-full bg-white/95 dark:bg-slate-950/95 backdrop-blur-xl" />
      </motion.div>
      <div className="relative flex flex-col items-center justify-center text-center">
        <motion.svg
          key={state}
          initial={{ scale: 0.5, rotate: -25, opacity: 0 }}
          animate={{ scale: 1, rotate: 0, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 420, damping: 18 }}
          className="h-9 w-9 sm:h-10 sm:w-10"
          style={{ color: meta.color }}
          fill="none" stroke="currentColor" viewBox="0 0 24 24"
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d={state === 'operational' ? 'M5 13l4 4L19 7' : state === 'degraded' ? 'M12 9v4M12 17h.01M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z' : 'M12 8v4M12 16h.01M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z'} />
        </motion.svg>
        <span className="mt-1 text-2xl font-black tabular-nums text-slate-900 dark:text-white">{activeAlerts}</span>
        <span className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500">{activeAlerts === 1 ? 'active alert' : 'active alerts'}</span>
      </div>
    </div>
  );
};

/* ── Multi-series area chart with hover crosshair ──────────────────────── */

export interface TelemetryPoint { label: string; primary: number; secondary?: number }

const smoothPath = (pts: Array<[number, number]>): string => pts.map(([x, y], i) => {
  if (i === 0) return `M ${x} ${y}`;
  const [px, py] = pts[i - 1];
  const cx = (px + x) / 2;
  return `C ${cx} ${py}, ${cx} ${y}, ${x} ${y}`;
}).join(' ');

export const TelemetryChart: React.FC<{
  points: TelemetryPoint[];
  primaryLabel: string;
  secondaryLabel?: string;
  primaryColor?: string;
  secondaryColor?: string;
  height?: number;
  formatValue?: (n: number) => string;
  emptyLabel?: string;
}> = ({ points, primaryLabel, secondaryLabel, primaryColor = '#84cc16', secondaryColor = '#fb7185', height = 190, formatValue = (n) => n.toLocaleString(), emptyLabel = 'No traffic recorded in this window yet.' }) => {
  const id = useId().replace(/:/g, '');
  const reduce = useReducedMotion();
  const [hover, setHover] = useState<number | null>(null);
  const w = 680;
  const h = height;
  const pad = { t: 18, b: 26, l: 10, r: 46 };
  const max = Math.max(1, ...points.map((p) => Math.max(p.primary, p.secondary ?? 0)));
  const innerW = w - pad.l - pad.r;
  const innerH = h - pad.t - pad.b;
  const xAt = (i: number) => pad.l + (points.length <= 1 ? innerW / 2 : (i / (points.length - 1)) * innerW);
  const yAt = (v: number) => pad.t + innerH - (v / max) * innerH;
  const primaryPts = points.map((p, i) => [xAt(i), yAt(p.primary)] as [number, number]);
  const secondaryPts = points.map((p, i) => [xAt(i), yAt(p.secondary ?? 0)] as [number, number]);
  const line = smoothPath(primaryPts);
  const area = `${line} L ${pad.l + innerW} ${pad.t + innerH} L ${pad.l} ${pad.t + innerH} Z`;
  const baseline = pad.t + innerH;
  const hasTraffic = points.some((p) => p.primary > 0 || (p.secondary ?? 0) > 0);
  const labelEvery = Math.max(1, Math.ceil(points.length / 6));

  if (!points.length || !hasTraffic) {
    return (
      <div className="grid place-items-center rounded-xl border border-dashed border-slate-200 dark:border-white/10 bg-slate-50/60 dark:bg-white/[0.02]" style={{ height }} role="img" aria-label={emptyLabel}>
        <div className="text-center px-4">
          <motion.div animate={reduce ? undefined : { opacity: [0.35, 0.8, 0.35] }} transition={{ duration: 2.4, repeat: Infinity }} className="mx-auto mb-2 h-8 w-8 rounded-full border-2 border-dashed border-slate-300 dark:border-white/20" />
          <p className="text-xs text-slate-500">{emptyLabel}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="relative w-full">
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full" style={{ height }} role="img" aria-label={`${primaryLabel}${secondaryLabel ? ` and ${secondaryLabel}` : ''} over time`}>
        <defs>
          <linearGradient id={`grad-${id}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={primaryColor} stopOpacity="0.36" />
            <stop offset="100%" stopColor={primaryColor} stopOpacity="0" />
          </linearGradient>
          <linearGradient id={`grad2-${id}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={secondaryColor} stopOpacity="0.28" />
            <stop offset="100%" stopColor={secondaryColor} stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75, 1].map((f) => (
          <line key={f} x1={pad.l} x2={w - pad.r} y1={pad.t + innerH * f} y2={pad.t + innerH * f} stroke="currentColor" strokeOpacity="0.08" strokeDasharray="4 6" className="text-slate-500" />
        ))}
        {[0, 0.5, 1].map((f) => (
          <text key={`y-${f}`} x={w - pad.r + 6} y={pad.t + innerH * f + (f === 0 ? 4 : f === 1 ? 3 : 4)} textAnchor="start" className="fill-slate-500 dark:fill-slate-400" fontSize="10">{formatValue(Math.round(max * (1 - f)))}</text>
        ))}
        <motion.path d={area} fill={`url(#grad-${id})`} initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 1, delay: 0.25 }} />
        {secondaryLabel && (
          <motion.path d={`${smoothPath(secondaryPts)} L ${pad.l + innerW} ${baseline} L ${pad.l} ${baseline} Z`} fill={`url(#grad2-${id})`} initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 1, delay: 0.35 }} />
        )}
        {secondaryLabel && (
          <motion.path d={smoothPath(secondaryPts)} fill="none" stroke={secondaryColor} strokeWidth="1.8" strokeDasharray="5 4" strokeLinecap="round" initial={reduce ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 1.2, delay: 0.15, ease: EASE_OUT }} />
        )}
        <motion.path d={line} fill="none" stroke={primaryColor} strokeWidth="2.6" strokeLinecap="round" initial={reduce ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 1.3, ease: EASE_OUT }} />
        {points.map((p, i) => (
          <g key={`${p.label}-${i}`}>
            <rect
              x={xAt(i) - innerW / Math.max(1, points.length * 2)}
              y={pad.t}
              width={innerW / Math.max(1, points.length)}
              height={innerH}
              fill="transparent"
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover((cur) => (cur === i ? null : cur))}
            />
            {hover === i && (
              <line x1={xAt(i)} x2={xAt(i)} y1={pad.t} y2={baseline} stroke={primaryColor} strokeOpacity="0.35" strokeWidth="1" />
            )}
            <motion.circle cx={xAt(i)} cy={yAt(p.primary)} fill={primaryColor} stroke="#fff" strokeWidth="2" initial={false} animate={{ r: hover === i ? 5.5 : 0 }} transition={{ type: 'spring', stiffness: 400, damping: 22 }} />
            {i % labelEvery === 0 && (
              <text x={xAt(i)} y={h - 6} textAnchor="middle" className="fill-slate-500 dark:fill-slate-400" fontSize="10">{p.label}</text>
            )}
          </g>
        ))}
      </svg>
      <AnimatePresence>
        {hover !== null && points[hover] && (
          <motion.div
            key={hover}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="pointer-events-none absolute top-0 z-10 rounded-xl bg-slate-900/95 px-3 py-2 text-[11px] font-semibold text-white shadow-xl ring-1 ring-white/10"
            style={{ left: `${Math.min(78, Math.max(0, (hover / Math.max(1, points.length - 1)) * 86))}%` }}
          >
            <p className="text-slate-300 font-medium">{points[hover].label}</p>
            <p className="mt-0.5 flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: primaryColor }} />{primaryLabel}: {formatValue(points[hover].primary)}</p>
            {secondaryLabel && <p className="mt-0.5 flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: secondaryColor }} />{secondaryLabel}: {formatValue(points[hover].secondary ?? 0)}</p>}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

/* ── Radial gauge ──────────────────────────────────────────────────────── */

export const RadialGauge: React.FC<{ value: number; label: string; sublabel: string; color: string }> = ({ value, label, sublabel, color }) => {
  const reduce = useReducedMotion();
  const clamped = Math.max(0, Math.min(100, value));
  const radius = 40;
  const circumference = 2 * Math.PI * radius;
  return (
    <div className="flex items-center gap-4">
      <div className="relative h-24 w-24 shrink-0">
        <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
          <circle cx="50" cy="50" r={radius} fill="none" stroke="currentColor" strokeOpacity="0.1" strokeWidth="9" className="text-slate-500" />
          <motion.circle
            cx="50" cy="50" r={radius} fill="none" stroke={color} strokeWidth="9" strokeLinecap="round"
            strokeDasharray={circumference}
            initial={reduce ? false : { strokeDashoffset: circumference }}
            animate={{ strokeDashoffset: circumference * (1 - clamped / 100) }}
            transition={{ duration: 1.2, ease: EASE_OUT }}
          />
        </svg>
        <div className="absolute inset-0 grid place-items-center">
          <span className="text-lg font-black tabular-nums text-slate-900 dark:text-white">{clamped.toFixed(clamped < 10 ? 1 : 0)}%</span>
        </div>
      </div>
      <div className="min-w-0">
        <p className="text-sm font-bold text-slate-900 dark:text-white">{label}</p>
        <p className="mt-0.5 text-xs text-slate-500">{sublabel}</p>
      </div>
    </div>
  );
};

/* ── Thin animated meter ──────────────────────────────────────────────── */

export const Meter: React.FC<{ value: number; color?: string; className?: string }> = ({ value, color = '#84cc16', className = '' }) => (
  <div className={`h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-white/[0.07] ${className}`}>
    <motion.div
      className="h-full rounded-full"
      style={{ background: `linear-gradient(90deg, ${color}99, ${color})` }}
      initial={{ width: 0 }}
      animate={{ width: `${Math.max(0, Math.min(100, value))}%` }}
      transition={{ duration: 1, ease: EASE_OUT }}
    />
  </div>
);
