import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useReducedMotion } from 'framer-motion';
import { useApi } from '../../hooks/useApi';
import { SystemMonitorData, SystemServiceStatus, apiMessage, systemService } from '../../services/emrService';
import { SectionHeader } from '../../components/dashboard/SectionHeader';
import { ToastContainer, useToast } from '../../components/Toast';
import { ConfirmActionModal } from '../../components/ConfirmActionModal';
import {
  AnimatePresence,
  AnimatedNumber,
  ErrorPanel,
  fadeUp,
  motion,
  PageLoader,
  PageTransition,
  Reveal,
  staggerContainer,
} from '../../components/motion';

const REFRESH_SECONDS = 30;

const statusDot: Record<string, string> = {
  operational: 'bg-green-500',
  degraded: 'bg-yellow-500',
  down: 'bg-red-500',
};

const statusLabel: Record<string, string> = {
  operational: 'Operational',
  degraded: 'Degraded',
  down: 'Down',
};

const statusBarColor: Record<string, string> = {
  operational: 'bg-green-500',
  degraded: 'bg-yellow-500',
  down: 'bg-red-500',
};

const statusBarWidth: Record<string, string> = {
  operational: '100%',
  degraded: '55%',
  down: '8%',
};

const overallTone: Record<string, { title: string; text: string; bg: string; icon: string; dot: string }> = {
  operational: {
    title: 'All Systems Operational',
    text: 'text-green-600 dark:text-green-400',
    bg: 'bg-green-100 dark:bg-green-900/40',
    icon: 'text-green-500',
    dot: 'bg-green-500',
  },
  degraded: {
    title: 'Some Systems Degraded',
    text: 'text-amber-600 dark:text-amber-400',
    bg: 'bg-amber-100 dark:bg-amber-900/40',
    icon: 'text-amber-500',
    dot: 'bg-amber-500',
  },
  down: {
    title: 'Systems Unavailable',
    text: 'text-red-600 dark:text-red-400',
    bg: 'bg-red-100 dark:bg-red-900/40',
    icon: 'text-red-500',
    dot: 'bg-red-500',
  },
};

const roleColors: Record<string, string> = {
  DOCTOR: 'bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300',
  NURSE: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300',
  ADMIN: 'bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-300',
  PATIENT: 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300',
};

const formatClock = (iso?: string): string => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

const formatDateTime = (iso?: string): string => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};

const formatHour = (iso: string): string => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

const num = (value: unknown, fallback = 0): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

const MetricCard: React.FC<{
  title: string;
  value: React.ReactNode;
  subtitle?: string;
  icon: React.ReactNode;
  gradient: string;
}> = ({ title, value, subtitle, icon, gradient }) => (
  <div className="group relative overflow-hidden rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-100 dark:border-neutral-800 p-5 shadow-elevation-1 hover:shadow-elevation-3 transition-all duration-300 hover:-translate-y-0.5">
    <div className={`absolute -top-6 -right-6 w-24 h-24 rounded-full bg-gradient-to-br ${gradient} opacity-10 group-hover:opacity-20 transition-opacity duration-300`} />
    <div className="relative flex items-start justify-between">
      <div className="flex-1 min-w-0">
        <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide mb-1">{title}</p>
        <p className="text-2xl font-bold text-neutral-900 dark:text-white font-headline truncate">{value}</p>
        {subtitle && <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 truncate">{subtitle}</p>}
      </div>
      <div className={`w-11 h-11 rounded-2xl bg-gradient-to-br ${gradient} flex items-center justify-center shadow-elevation-2 flex-shrink-0 group-hover:scale-110 transition-transform duration-300`}>
        <span className="text-white w-5 h-5 flex items-center justify-center">{icon}</span>
      </div>
    </div>
  </div>
);

const ServiceCard: React.FC<{ svc: SystemServiceStatus; reduce: boolean }> = ({ svc, reduce }) => {
  const tone = statusBarColor[svc.status] ?? 'bg-neutral-400';
  const width = statusBarWidth[svc.status] ?? '8%';
  const dot = statusDot[svc.status] ?? 'bg-neutral-400';
  return (
    <motion.div
      variants={fadeUp}
      className="p-4 rounded-xl bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-100 dark:border-neutral-700"
    >
      <div className="flex items-center justify-between mb-3">
        <span className="text-2xl">{svc.icon || '⚙️'}</span>
        <div className="flex items-center gap-1.5">
          <span className={`w-2.5 h-2.5 rounded-full ${dot} ${reduce ? '' : 'animate-pulse'}`} />
          <span className="text-[10px] font-semibold text-neutral-600 dark:text-neutral-400">{statusLabel[svc.status] ?? svc.status}</span>
        </div>
      </div>
      <p className="text-sm font-bold text-neutral-800 dark:text-neutral-100 mb-2">{svc.name}</p>
      <div className="space-y-1">
        <div className="flex justify-between text-xs">
          <span className="text-neutral-500 dark:text-neutral-400">Uptime</span>
          <span className="font-semibold text-green-600 dark:text-green-400">{svc.uptime || '—'}</span>
        </div>
        <div className="flex justify-between text-xs">
          <span className="text-neutral-500 dark:text-neutral-400">Response</span>
          <span className="font-semibold text-neutral-700 dark:text-neutral-300">{svc.responseTime || '—'}</span>
        </div>
      </div>
      {/* Health bar */}
      <div className="mt-3 h-1.5 rounded-full bg-neutral-200 dark:bg-neutral-700 overflow-hidden">
        <motion.div
          className={`h-full rounded-full ${tone}`}
          initial={reduce ? false : { width: 0 }}
          animate={{ width }}
          transition={reduce ? { duration: 0 } : { duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
        />
      </div>
      {svc.detail && (
        <p className="text-[10px] text-neutral-500 dark:text-neutral-400 mt-2 truncate" title={svc.detail}>{svc.detail}</p>
      )}
    </motion.div>
  );
};

export const SystemMonitorPage: React.FC = () => {
  const reduce = useReducedMotion();
  const toast = useToast();
  const { data, loading, error, reload } = useApi<SystemMonitorData>(() => systemService.monitor(), []);
  const [countdown, setCountdown] = useState(REFRESH_SECONDS);
  const [refreshing, setRefreshing] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<{ id: string; user: string; ip: string } | null>(null);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    setCountdown(REFRESH_SECONDS);
    try {
      await reload();
    } finally {
      setRefreshing(false);
    }
  }, [reload]);

  // Auto-refresh every REFRESH_SECONDS; pauses while a revoke request is in flight.
  useEffect(() => {
    if (revokingId) return;
    const timer = window.setInterval(() => {
      setCountdown((c) => {
        if (c <= 1) {
          void reload();
          return REFRESH_SECONDS;
        }
        return c - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [reload, revokingId]);

  const handleRevoke = async (id: string, user: string) => {
    if (revokingId) return;
    setRevokingId(id);
    try {
      const res = await systemService.revokeSession(id);
      setRevokeTarget(null);
      toast.success(res?.message || `Session for ${user} revoked.`);
      await reload();
    } finally {
      setRevokingId(null);
    }
  };

  const services = data?.services ?? [];
  const sessions = data?.sessions ?? [];
  const metrics = data?.metrics ?? {};
  const series = data?.responseSeries ?? [];

  const operationalCount = useMemo(
    () => services.filter((s) => s.status === 'operational').length,
    [services],
  );
  const attentionCount = services.length - operationalCount;
  const overall = data ? (overallTone[data.overall] ?? overallTone.degraded) : overallTone.degraded;
  const isHealthy = data?.overall === 'operational';

  const maxBar = Math.max(1, ...series.map((p) => num(p.avgMs)));
  const axisHours = useMemo(() => {
    if (series.length === 0) return [] as string[];
    const idxs = Array.from(new Set([0, Math.floor(series.length / 4), Math.floor(series.length / 2), Math.floor((series.length * 3) / 4), series.length - 1]));
    return idxs.map((i) => formatHour(series[i].hour));
  }, [series]);

  const dbConnected = metrics.dbStatus === 'operational' || metrics.dbStatus === undefined;
  const dbStatusText = metrics.dbStatus === 'operational' ? 'Connected' : metrics.dbStatus === 'down' ? 'Unavailable' : String(metrics.dbStatus ?? '—');
  const storagePercent = num(metrics.storagePercent);
  const memoryText = metrics.memoryTotalMb
    ? `${num(metrics.memoryRssMb)} MB / ${num(metrics.memoryTotalMb)} MB`
    : '—';

  if (loading && !data) {
    return (
      <PageTransition>
        <PageLoader label="Loading live system health…" />
      </PageTransition>
    );
  }

  if (error && !data) {
    return (
      <PageTransition>
        <ErrorPanel message={error} onRetry={() => { void reload(); }} />
      </PageTransition>
    );
  }

  if (!data) return null;

  return (
    <PageTransition className="space-y-6">
      {/* Header */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-orange-500 to-amber-400 p-6 text-white shadow-elevation-3">
        <div className="absolute -top-8 -right-8 w-40 h-40 rounded-full bg-white/10 blur-2xl" />
        <div className="relative flex items-center justify-between flex-wrap gap-4">
          <div>
            <p className="text-orange-100 text-sm font-medium mb-1">Admin Portal ⚙️</p>
            <h1 className="text-2xl font-bold font-headline">System Monitor</h1>
            <p className="text-orange-100 text-sm mt-1">Last updated: {data.generatedAt ? new Date(data.generatedAt).toLocaleTimeString() : '—'}</p>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-white/20 backdrop-blur-sm text-sm font-medium">
              <svg className={`w-4 h-4 ${refreshing || reduce ? '' : 'animate-spin'}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              Refreshes in {countdown}s
            </div>
            <button
              onClick={() => { void refresh(); }}
              disabled={refreshing}
              className="flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-semibold text-orange-600 bg-white hover:bg-orange-50 shadow-elevation-2 transition-all hover:scale-[1.03] disabled:opacity-60 disabled:cursor-not-allowed"
            >
              <svg className={`w-4 h-4 ${refreshing && !reduce ? 'animate-spin' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              {refreshing ? 'Refreshing…' : 'Refresh'}
            </button>
          </div>
        </div>
      </div>

      {error && <ErrorPanel message={error} onRetry={() => { void reload(); }} />}

      {/* Overall Health */}
      <Reveal>
        <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-6 shadow-elevation-1">
          <div className="flex items-center gap-4">
            <div className={`w-14 h-14 rounded-2xl ${overall.bg} flex items-center justify-center flex-shrink-0`}>
              <svg className={`w-7 h-7 ${overall.icon}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
              </svg>
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className={`w-3 h-3 rounded-full ${overall.dot} ${reduce ? '' : 'animate-pulse'}`} />
                <h2 className={`text-xl font-bold ${overall.text}`}>{overall.title}</h2>
              </div>
              <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-0.5">
                {services.length === 0
                  ? 'No service status reported'
                  : isHealthy
                    ? `All ${services.length} services running normally · No incidents reported`
                    : `${operationalCount} of ${services.length} services running normally · ${attentionCount} need attention`}
              </p>
              {/* Overall health bar */}
              <div className="mt-3 h-1.5 rounded-full bg-neutral-200 dark:bg-neutral-700 overflow-hidden max-w-md">
                <motion.div
                  className={`h-full rounded-full ${overall.dot}`}
                  initial={reduce ? false : { width: 0 }}
                  animate={{ width: services.length ? `${Math.round((operationalCount / services.length) * 100)}%` : '0%' }}
                  transition={reduce ? { duration: 0 } : { duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
                />
              </div>
            </div>
          </div>
        </div>
      </Reveal>

      {/* Metric Cards */}
      <motion.div
        variants={staggerContainer}
        initial="hidden"
        animate="show"
        className="grid grid-cols-2 lg:grid-cols-4 gap-4"
      >
        <motion.div variants={fadeUp}>
          <MetricCard
            title="API Response Time"
            value={<AnimatedNumber value={num(metrics.apiAvgMs)} suffix="ms" decimals={1} />}
            subtitle="Avg last hour"
            gradient="from-orange-500 to-amber-400"
            icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" /></svg>}
          />
        </motion.div>
        <motion.div variants={fadeUp}>
          <MetricCard
            title="Database Status"
            value={dbStatusText}
            subtitle={`${num(metrics.dbQueryMs)}ms query time`}
            gradient={dbConnected ? 'from-green-500 to-emerald-400' : 'from-red-500 to-rose-400'}
            icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 7v10c0 2.21 3.582 4 8 4s8-1.79 8-4V7M4 7c0 2.21 3.582 4 8 4s8-1.79 8-4M4 7c0-2.21 3.582-4 8-4s8 1.79 8 4" /></svg>}
          />
        </motion.div>
        <motion.div variants={fadeUp}>
          <MetricCard
            title="Storage Usage"
            value={<AnimatedNumber value={storagePercent} suffix="%" decimals={1} />}
            subtitle={metrics.dbSize ? `${metrics.dbSize} of 1 GB` : '—'}
            gradient="from-blue-500 to-cyan-400"
            icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 8h14M5 8a2 2 0 110-4h14a2 2 0 110 4M5 8v10a2 2 0 002 2h10a2 2 0 002-2V8m-9 4h4" /></svg>}
          />
        </motion.div>
        <motion.div variants={fadeUp}>
          <MetricCard
            title="Active Sessions"
            value={<AnimatedNumber value={sessions.length} />}
            subtitle="Logged in now"
            gradient="from-purple-500 to-violet-400"
            icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" /></svg>}
          />
        </motion.div>
      </motion.div>

      {/* Services Grid */}
      <Reveal>
        <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-5 shadow-elevation-1">
          <SectionHeader title="Service Status" subtitle="Real-time health of all services" />
          {services.length === 0 ? (
            <div className="py-8 text-center text-sm text-neutral-500 dark:text-neutral-400">No services reported</div>
          ) : (
            <motion.div
              variants={staggerContainer}
              initial="hidden"
              animate="show"
              className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4"
            >
              {services.map((svc) => (
                <ServiceCard key={svc.key} svc={svc} reduce={!!reduce} />
              ))}
            </motion.div>
          )}
        </div>
      </Reveal>

      {/* Performance Chart */}
      <Reveal>
        <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-5 shadow-elevation-1">
          <SectionHeader title="API Response Time" subtitle="Last 24 hours (ms)" />
          {series.every((p) => num(p.avgMs) === 0 && num(p.count) === 0) ? (
            <div className="py-10 text-center text-sm text-neutral-500 dark:text-neutral-400">
              No request samples recorded yet — the chart fills in as traffic arrives.
            </div>
          ) : (
            <>
              <div className="flex items-end gap-1 h-32 mt-2">
                {series.map((point, i) => {
                  const val = num(point.avgMs);
                  const count = num(point.count);
                  const pct = Math.max(0, Math.min(100, (val / maxBar) * 100));
                  const color = val > 100 ? 'bg-orange-400' : val > 80 ? 'bg-amber-400' : 'bg-green-400';
                  return (
                    <div key={`${point.hour}-${i}`} className="flex-1 h-full flex flex-col justify-end items-center group relative">
                      <div className="absolute -top-7 left-1/2 -translate-x-1/2 bg-neutral-800 text-white text-[9px] px-1.5 py-0.5 rounded opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap z-10">
                        {val}ms · {count} req
                      </div>
                      <motion.div
                        className={`w-full rounded-t-sm ${color}`}
                        initial={reduce ? false : { height: 0 }}
                        animate={{ height: `${pct}%` }}
                        transition={reduce ? { duration: 0 } : { duration: 0.5, ease: [0.22, 1, 0.36, 1], delay: i * 0.015 }}
                        style={{ minHeight: count > 0 ? '4px' : '1px', opacity: count > 0 ? 1 : 0.25 }}
                      />
                    </div>
                  );
                })}
              </div>
              <div className="flex justify-between mt-2 text-[10px] text-neutral-400">
                {axisHours.map((label, i) => (
                  <span key={`${label}-${i}`}>{label}</span>
                ))}
              </div>
            </>
          )}
          <div className="flex items-center gap-4 mt-3">
            {[['bg-green-400', '≤80ms'], ['bg-amber-400', '81–100ms'], ['bg-orange-400', '>100ms']].map(([c, l]) => (
              <div key={l} className="flex items-center gap-1.5">
                <span className={`w-3 h-3 rounded-sm ${c}`} />
                <span className="text-xs text-neutral-500 dark:text-neutral-400">{l}</span>
              </div>
            ))}
            <span className="ml-auto text-[10px] text-neutral-400">{data.sampleCount} sample(s) in memory</span>
          </div>
        </div>
      </Reveal>

      {/* Active Sessions */}
      <Reveal>
        <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-5 shadow-elevation-1">
          <SectionHeader title="Active Sessions" subtitle={`${sessions.length} user${sessions.length === 1 ? '' : 's'} currently logged in`} />
          {sessions.length === 0 ? (
            <div className="py-8 text-center text-sm text-neutral-500 dark:text-neutral-400">No active sessions</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-neutral-100 dark:border-neutral-800">
                    <th className="text-left py-2 px-3 text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">User</th>
                    <th className="text-left py-2 px-3 text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide hidden sm:table-cell">Login Time</th>
                    <th className="text-left py-2 px-3 text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide hidden md:table-cell">Expires</th>
                    <th className="text-left py-2 px-3 text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide hidden lg:table-cell">IP Address</th>
                    <th className="text-right py-2 px-3 text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-50 dark:divide-neutral-800">
                  <AnimatePresence initial={false}>
                    {sessions.map((s) => (
                      <motion.tr
                        key={s.id}
                        layout={!reduce}
                        initial={reduce ? false : { opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={reduce ? undefined : { opacity: 0, x: -24 }}
                        className="hover:bg-orange-50/40 dark:hover:bg-orange-950/10 transition-colors"
                      >
                        <td className="py-3 px-3">
                          <div className="flex items-center gap-2">
                            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-orange-400 to-amber-300 flex items-center justify-center text-white font-bold text-xs flex-shrink-0">
                              {(s.user || '?').split(' ').map((n: string) => n[0]).join('').slice(0, 2).toUpperCase()}
                            </div>
                            <div>
                              <p className="text-sm font-semibold text-neutral-800 dark:text-neutral-100">{s.user}</p>
                              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${roleColors[s.role] ?? 'bg-neutral-100 text-neutral-600'}`}>{s.role}</span>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-3 hidden sm:table-cell">
                          <span className="text-xs font-mono text-neutral-600 dark:text-neutral-400">{formatClock(s.loginTime)}</span>
                        </td>
                        <td className="py-3 px-3 hidden md:table-cell">
                          <span className="text-xs text-neutral-600 dark:text-neutral-400">{formatDateTime(s.expiresAt)}</span>
                        </td>
                        <td className="py-3 px-3 hidden lg:table-cell">
                          <span className="text-xs font-mono text-neutral-500 dark:text-neutral-400">{s.ip || '—'}</span>
                        </td>
                        <td className="py-3 px-3 text-right">
                          <button
                            onClick={() => setRevokeTarget({ id: s.id, user: s.user, ip: s.ip || '' })}
                            disabled={revokingId !== null}
                            className="px-3 py-1.5 rounded-lg text-xs font-semibold text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/20 hover:bg-red-100 dark:hover:bg-red-950/40 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            {revokingId === s.id ? 'Revoking…' : 'Logout'}
                          </button>
                        </td>
                      </motion.tr>
                    ))}
                  </AnimatePresence>
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Reveal>

      {/* System Info */}
      <Reveal>
        <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-5 shadow-elevation-1">
          <SectionHeader title="System Information" subtitle="Runtime environment details" />
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { label: 'Node.js Version', value: String(metrics.nodeVersion || '—'), icon: '🟢' },
              { label: 'Database', value: String(metrics.databaseVersion || '—'), icon: '🗄️' },
              { label: 'System Uptime', value: String(metrics.processUptime || '—'), icon: '⏱️' },
              { label: 'Memory Usage', value: memoryText, icon: '💻' },
            ].map((item) => (
              <div key={item.label} className="p-4 rounded-xl bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-100 dark:border-neutral-700">
                <div className="flex items-center gap-2 mb-1">
                  <span className="text-lg">{item.icon}</span>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400">{item.label}</p>
                </div>
                <p className="text-sm font-bold text-neutral-800 dark:text-neutral-100 font-mono truncate" title={item.value}>{item.value}</p>
              </div>
            ))}
          </div>
        </div>
      </Reveal>

      <ConfirmActionModal
        open={revokeTarget !== null}
        tone="warning"
        title="Sign out this session?"
        subject={revokeTarget ? `${revokeTarget.user}${revokeTarget.ip ? ` · ${revokeTarget.ip}` : ''}` : undefined}
        description="The user is signed out of that browser right away and has to sign in again to continue."
        consequences={[
          'That browser loses access to the clinic workspace immediately.',
          'The session cannot be resumed — the user signs in again.',
          'Other sessions for the same user are not affected.',
        ]}
        confirmLabel="Sign out session"
        busyLabel="Signing out…"
        cancelLabel="Keep session"
        errorFallback="Failed to revoke session."
        onClose={() => setRevokeTarget(null)}
        onConfirm={() => (revokeTarget ? handleRevoke(revokeTarget.id, revokeTarget.user) : Promise.resolve())}
      />

      <ToastContainer toasts={toast.toasts} onClose={toast.removeToast} />
    </PageTransition>
  );
};

export default SystemMonitorPage;
