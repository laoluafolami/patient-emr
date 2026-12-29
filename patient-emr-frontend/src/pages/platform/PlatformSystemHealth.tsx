import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { apiErrorMessage, BackupDispatchResult, BackupHistory, formatDateTime, ObservabilityBusinessArea, ObservabilityPayload, ObservabilityRange, platformService } from '../../services/saasService';
import { useAuth } from '../../context/AuthContext';
import { CountUp, ErrorNote, Flyout, GlassCard, Skeleton, Stagger, buttonGhost, buttonPrimary, inputCls } from '../../components/platform/ui';
import { EASE_OUT } from '../../components/motion';
import { formatUptime, HealthState, Meter, PulseOrb, RadialGauge, STATE_META, TelemetryChart } from './systemHealthParts';

const RANGES: ObservabilityRange[] = ['1h', '6h', '24h'];

const AREAS: Array<{ key: ObservabilityBusinessArea; label: string; desc: string; color: string; icon: string; advice: string }> = [
  { key: 'login', label: 'Sign-in', desc: 'Clinic users signing in, including MFA and lockouts', color: '#14b8a6', icon: 'M15 3h4a2 2 0 012 2v14a2 2 0 01-2 2h-4M10 17l5-5-5-5M15 12H3', advice: 'Check failed-login counts, account lockouts and whether the database probe is healthy.' },
  { key: 'signup', label: 'Clinic sign-up', desc: 'New clinics creating an account and starting a trial', color: '#0ea5e9', icon: 'M12 5v14M5 12h14', advice: 'Look for validation errors from the sign-up form, or a database outage blocking organisation creation.' },
  { key: 'patient_registration', label: 'Patient registration', desc: 'Front-desk staff registering patients', color: '#84cc16', icon: 'M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8zm13 10v-2a4 4 0 00-3-3.9M16 3.1a4 4 0 010 7.8', advice: 'Review backend logs for this route; previously a missing chart-number sequence caused failures.' },
  { key: 'lab_upload', label: 'Lab result uploads', desc: 'Uploading a result file to a patient chart', color: '#a855f7', icon: 'M9 3h6M10 3v6l-5 9a2 2 0 002 3h10a2 2 0 002-3l-5-9V3', advice: 'Check storage quota, allowed file types and request size limits.' },
  { key: 'paystack_webhook', label: 'Paystack webhooks', desc: 'Subscription payment callbacks from Paystack', color: '#f59e0b', icon: 'M3 10h18M3 7a2 2 0 012-2h14a2 2 0 012 2v10a2 2 0 01-2 2H5a2 2 0 01-2-2V7z', advice: 'Confirm the webhook URL and signature secret match the Paystack dashboard. 4xx responses are ignored here by design.' },
  { key: 'email', label: 'Email delivery', desc: 'Invites, receipts, alerts and password resets', color: '#f43f5e', icon: 'M4 4h16a2 2 0 012 2v12a2 2 0 01-2 2H4a2 2 0 01-2-2V6a2 2 0 012-2zm18 2l-10 7L2 6', advice: 'Check the SMTP provider (Resend) status, sender domain verification and credentials.' },
  { key: 'background_job', label: 'Renewal job', desc: 'Hourly trial reminders and subscription renewals', color: '#6366f1', icon: 'M12 8v4l3 3M21 12a9 9 0 11-18 0 9 9 0 0118 0z', advice: 'Inspect the latest backend log for the renewal tick and confirm database connectivity.' },
  { key: 'backup', label: 'Backups', desc: 'Daily pg_dump to Azure Blob Storage', color: '#64748b', icon: 'M4 4h16v5H4zM6 9v11h12V9M10 13h4', advice: 'Run the Database backup workflow in GitHub Actions and check Azure Blob Storage; the dashboard reads the latest successful run.' },
];

const KPI: React.FC<{ label: string; value: React.ReactNode; hint: string; tone?: 'good' | 'warn' | 'bad' | 'neutral' }> = ({ label, value, hint, tone = 'neutral' }) => {
  const toneCls = tone === 'good' ? 'text-emerald-600 dark:text-emerald-300' : tone === 'warn' ? 'text-amber-600 dark:text-amber-300' : tone === 'bad' ? 'text-rose-600 dark:text-rose-300' : 'text-slate-900 dark:text-white';
  return (
    <div className="rounded-2xl border border-slate-200/70 dark:border-white/10 bg-white/60 dark:bg-white/[0.04] px-4 py-3 backdrop-blur">
      <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500">{label}</p>
      <p className={`mt-1 text-xl sm:text-2xl font-black tabular-nums tracking-tight ${toneCls}`}>{value}</p>
      <p className="mt-0.5 text-[11px] text-slate-500">{hint}</p>
    </div>
  );
};

const severityStyle = (s: string) => s === 'critical'
  ? 'border-rose-300/60 dark:border-rose-500/30 bg-rose-50/80 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300'
  : s === 'warning'
    ? 'border-amber-300/60 dark:border-amber-500/30 bg-amber-50/80 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300'
    : 'border-sky-300/60 dark:border-sky-500/30 bg-sky-50/80 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300';

const fmtMs = (n: number) => `${n >= 1000 ? (n / 1000).toFixed(2) + ' s' : Math.round(n) + ' ms'}`;

const fmtBytes = (n: number | null) => {
  if (n === null || n === undefined) return '—';
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
};

export const PlatformSystemHealth: React.FC = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const isOwner = user?.role === 'PLATFORM_OWNER';
  const [data, setData] = useState<ObservabilityPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [range, setRange] = useState<ObservabilityRange>('1h');
  const [reloadKey, setReloadKey] = useState(0);
  const [selectedArea, setSelectedArea] = useState<ObservabilityBusinessArea | null>(null);
  const [testOpen, setTestOpen] = useState(false);
  const [recipient, setRecipient] = useState('');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<Awaited<ReturnType<typeof platformService.testAlert>> | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const [backupHistory, setBackupHistory] = useState<BackupHistory | null>(null);
  const [backupOpen, setBackupOpen] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [backupNotice, setBackupNotice] = useState<BackupDispatchResult | null>(null);

  const loadBackups = useCallback(async () => {
    try {
      setBackupHistory(await platformService.backups());
    } catch {
      // History is supplementary; keep the main health view usable if it fails.
    }
  }, []);

  useEffect(() => {
    if (isOwner) void loadBackups();
  }, [isOwner, reloadKey, loadBackups]);

  const triggerBackup = useCallback(async () => {
    setBackupBusy(true); setBackupError(null); setBackupNotice(null);
    try {
      const result = await platformService.runBackup();
      setBackupNotice(result);
      await loadBackups();
      // The workflow takes a minute or two; refresh again so the new run appears.
      window.setTimeout(() => { void loadBackups(); }, 45_000);
    } catch (e) {
      setBackupError(apiErrorMessage(e, 'The backup could not be started.'));
    } finally {
      setBackupBusy(false);
    }
  }, [loadBackups]);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    const fetchData = (silent: boolean) => platformService.observability(range).then((d) => {
      if (cancelled) return;
      setData(d);
      setLoading(false);
    }).catch((e) => {
      if (cancelled) return;
      if (!silent) setError(apiErrorMessage(e, 'Could not load system health. Please try again.'));
      setLoading(false);
    });
    if (!data) setLoading(true);
    void fetchData(false);
    const id = window.setInterval(() => { void fetchData(true); }, 30_000);
    return () => { cancelled = true; window.clearInterval(id); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range, reloadKey]);

  const sendTest = useCallback(async () => {
    const trimmed = recipient.trim();
    if (trimmed && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setTestError('Enter a valid email address, or leave the field blank.');
      return;
    }
    setTesting(true); setTestError(null); setTestResult(null);
    try {
      const result = await platformService.testAlert(trimmed || undefined);
      setTestResult(result);
      setReloadKey((k) => k + 1);
    } catch (e) {
      setTestError(apiErrorMessage(e, 'The test alert could not be sent.'));
    } finally {
      setTesting(false);
    }
  }, [recipient]);

  const series = useMemo(() => (data?.snapshot.series ?? []).map((p) => ({
    label: new Date(p.time).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }),
    primary: p.requests,
    secondary: p.errors,
    avgMs: p.avgMs,
    p95Ms: p.p95Ms,
  })), [data]);

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-56" />
        <div className="grid gap-4 lg:grid-cols-2"><Skeleton className="h-72" /><Skeleton className="h-72" /></div>
      </div>
    );
  }
  if (error && !data) return <ErrorNote message={error} onRetry={() => setReloadKey((k) => k + 1)} />;
  if (!data) return null;

  const { snapshot, database, backup, alerts, connectors, alertHistory } = data;
  const state: HealthState = !database.ok || alerts.some((a) => a.severity === 'critical') ? 'critical' : alerts.length > 0 || backup.stale ? 'degraded' : 'operational';
  const meta = STATE_META[state];
  const s5 = snapshot.summary.last5m;
  const routeMax = Math.max(1, ...snapshot.routes.map((r) => r.count));
  const areas = [...AREAS].sort((a, b) => {
    const fa = snapshot.business[a.key].last1h.fail;
    const fb = snapshot.business[b.key].last1h.fail;
    return fb - fa;
  });
  const selectedMeta = selectedArea ? AREAS.find((a) => a.key === selectedArea) : null;
  const selectedWindow = selectedArea ? snapshot.business[selectedArea] : null;
  const textTone = s5.errors > 0 ? 'bad' : s5.requests > 0 ? 'good' : 'neutral';

  return (
    <Stagger className="space-y-5">
      {/* Header */}
      <motion.div variants={{ hidden: { opacity: 0, y: 12 }, show: { opacity: 1, y: 0 } }} className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-lime-600 dark:text-lime-400">Owner console · Observability</p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-black tracking-tight">System health</h1>
          <p className="mt-1 text-sm text-slate-500">Live operational view · updated {formatDateTime(data.generatedAt)} · auto-refreshes every 30s</p>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900 p-1 text-xs font-bold" role="group" aria-label="Time range">
            {RANGES.map((r) => (
              <button key={r} onClick={() => setRange(r)} aria-pressed={range === r} className={`relative rounded-lg px-3.5 py-2 transition ${range === r ? 'text-slate-950' : 'text-slate-500 hover:text-slate-800 dark:hover:text-white'}`}>
                {range === r && <motion.span layoutId="health-range-pill" className="absolute inset-0 rounded-lg bg-lime-300" transition={{ type: 'spring', stiffness: 420, damping: 32 }} />}
                <span className="relative">{r}</span>
              </button>
            ))}
          </div>
          <button onClick={() => setReloadKey((k) => k + 1)} aria-label="Refresh health data" title="Refresh" className="rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900 p-2.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5">
            <motion.svg animate={loading ? { rotate: 360 } : {}} transition={loading ? { repeat: Infinity, duration: 0.9, ease: 'linear' } : {}} className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h5M20 20v-5h-5M5.5 9A7 7 0 0118 7.5M18.5 15A7 7 0 016 16.5" /></motion.svg>
          </button>
        </div>
      </motion.div>

      {error && <ErrorNote message={error} onRetry={() => setReloadKey((k) => k + 1)} />}

      {/* Hero pulse */}
      <GlassCard delay={0.04} className="overflow-hidden p-0">
        <div className="relative grid gap-6 p-6 sm:p-8 lg:grid-cols-[auto_1fr] lg:items-center">
          <motion.div className="pointer-events-none absolute -right-20 -top-24 h-80 w-80 rounded-full blur-3xl" style={{ background: meta.soft }} animate={{ scale: [1, 1.12, 1], opacity: [0.8, 1, 0.8] }} transition={{ duration: 6, repeat: Infinity, ease: 'easeInOut' }} />
          <motion.div className="pointer-events-none absolute bottom-0 left-1/3 h-40 w-72 rounded-full bg-lime-300/10 blur-3xl" animate={{ x: [0, 40, 0] }} transition={{ duration: 12, repeat: Infinity, ease: 'easeInOut' }} />
          <div className="relative mx-auto lg:mx-0"><PulseOrb state={state} activeAlerts={alerts.length} /></div>
          <div className="relative min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-black uppercase tracking-wider ${severityStyle(state === 'critical' ? 'critical' : state === 'degraded' ? 'warning' : 'info')}`}>
                <span className="relative flex h-1.5 w-1.5"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-current opacity-70" /><span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-current" /></span>
                {state === 'operational' ? 'Operational' : state === 'degraded' ? 'Degraded' : 'Critical'}
              </span>
              <span className="text-[11px] text-slate-500">Last checked {formatDateTime(database.checkedAt)}</span>
            </div>
            <h2 className="mt-3 text-2xl sm:text-[30px] font-black tracking-tight text-slate-900 dark:text-white">{meta.label}</h2>
            <p className="mt-1.5 max-w-2xl text-sm text-slate-500 dark:text-slate-400">
              {state === 'operational' ? 'Every clinic journey is succeeding and the database is answering readiness probes. There is nothing for you to do.' : alerts.length ? `${alerts.length} rule${alerts.length === 1 ? '' : 's'} firing. Review the guidance below — each alert includes the next action.` : 'The backup heartbeat is stale. Confirm your backup job is still running.'}
            </p>
            <div className="mt-4 grid grid-cols-2 gap-3 xl:grid-cols-4">
              <KPI label="Requests · 5 min" value={<CountUp value={s5.requests} />} hint={`${snapshot.requestsSinceStart.total.toLocaleString()} since restart`} />
              <KPI label="5xx error rate" value={`${s5.errorRate.toFixed(1)}%`} hint={`${s5.errors} server error${s5.errors === 1 ? '' : 's'}`} tone={textTone} />
              <KPI label="p95 latency" value={fmtMs(s5.p95Ms)} hint={`avg ${fmtMs(s5.avgMs)} · max ${fmtMs(s5.maxMs)}`} tone={s5.p95Ms >= 1500 ? 'warn' : 'neutral'} />
              <KPI label="Event loop lag" value={`${snapshot.system.eventLoopLagMs.toFixed(1)} ms`} hint={`DB probe ${fmtMs(database.latencyMs)}`} tone={snapshot.system.eventLoopLagMs >= 250 ? 'warn' : 'neutral'} />
            </div>
          </div>
        </div>
      </GlassCard>

      {/* Charts */}
      <div className="grid gap-4 lg:grid-cols-2">
        <GlassCard delay={0.08} className="p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-bold text-slate-900 dark:text-white">Traffic &amp; server errors</h2>
              <p className="mt-0.5 text-xs text-slate-500">Requests vs 5xx responses per bucket · {range}</p>
            </div>
            <div className="flex items-center gap-3 text-[11px] font-semibold text-slate-500">
              <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-lime-500" />Requests</span>
              <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-rose-400" />5xx</span>
            </div>
          </div>
          <div className="mt-4"><TelemetryChart points={series} primaryLabel="Requests" secondaryLabel="5xx" emptyLabel="No API traffic recorded in this window yet." /></div>
        </GlassCard>
        <GlassCard delay={0.12} className="p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-bold text-slate-900 dark:text-white">Response latency</h2>
              <p className="mt-0.5 text-xs text-slate-500">95th percentile vs average response time · {range}</p>
            </div>
            <div className="flex items-center gap-3 text-[11px] font-semibold text-slate-500">
              <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-teal-500" />p95</span>
              <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-sky-400" />Average</span>
            </div>
          </div>
          <div className="mt-4">
            <TelemetryChart
              points={series.map((p) => ({ label: p.label, primary: p.p95Ms, secondary: p.avgMs }))}
              primaryLabel="p95" secondaryLabel="Average" primaryColor="#14b8a6" secondaryColor="#38bdf8"
              formatValue={fmtMs} emptyLabel="Latency samples will appear once requests arrive."
            />
          </div>
        </GlassCard>
      </div>

      {/* Clinic-critical journeys */}
      <GlassCard delay={0.12} className="p-5">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="font-bold text-slate-900 dark:text-white">Clinic-critical journeys · last hour</h2>
            <p className="mt-0.5 text-xs text-slate-500">Select a journey to see failure detail and what to do next.</p>
          </div>
          <span className="rounded-full bg-slate-100 dark:bg-white/[0.06] px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">Click any tile</span>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {areas.map((a, i) => {
            const w = snapshot.business[a.key].last1h;
            const total = w.ok + w.fail;
            const healthy = w.fail === 0;
            return (
              <motion.button
                key={a.key}
                type="button"
                onClick={() => setSelectedArea(a.key)}
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.05 + i * 0.04, ease: EASE_OUT }}
                whileHover={{ y: -3 }}
                whileTap={{ scale: 0.98 }}
                className="group relative overflow-hidden rounded-2xl border border-slate-200/70 dark:border-white/10 bg-slate-50/70 dark:bg-white/[0.03] p-4 text-left transition hover:border-lime-400/50 hover:shadow-lg hover:shadow-lime-500/10"
              >
                <span className="pointer-events-none absolute -right-8 -top-8 h-24 w-24 rounded-full opacity-15 blur-2xl transition group-hover:opacity-35" style={{ background: a.color }} />
                <div className="relative flex items-start justify-between gap-2">
                  <span className="grid h-9 w-9 place-items-center rounded-xl" style={{ background: `${a.color}20`, color: a.color }}>
                    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.9} d={a.icon} /></svg>
                  </span>
                  {w.fail > 0 ? (
                    <span className="rounded-full bg-rose-100 dark:bg-rose-500/15 px-2 py-0.5 text-[10px] font-black text-rose-700 dark:text-rose-300">{w.failRate}% failing</span>
                  ) : total === 0 ? (
                    <span className="rounded-full bg-slate-200/70 dark:bg-white/10 px-2 py-0.5 text-[10px] font-black uppercase text-slate-500">Quiet</span>
                  ) : (
                    <span className="rounded-full bg-emerald-100 dark:bg-emerald-500/15 px-2 py-0.5 text-[10px] font-black text-emerald-700 dark:text-emerald-300">Healthy</span>
                  )}
                </div>
                <p className="relative mt-3 text-sm font-bold text-slate-900 dark:text-white">{a.label}</p>
                <p className="relative mt-0.5 text-[11px] text-slate-500 line-clamp-2">{a.desc}</p>
                <div className="relative mt-3 flex items-baseline gap-3 text-xs tabular-nums">
                  <span className="font-bold text-slate-800 dark:text-slate-100">{w.ok.toLocaleString()} <span className="font-medium text-slate-500">ok</span></span>
                  <span className={w.fail ? 'font-bold text-rose-600 dark:text-rose-400' : 'text-slate-500'}>{w.fail.toLocaleString()} <span className="font-medium">failed</span></span>
                </div>
                <Meter value={total ? (w.ok / total) * 100 : 0} color={w.fail ? '#fb7185' : a.color} className="relative mt-2.5 h-1.5" />
                {!healthy && total > 0 && <span className="sr-only">Failures recorded</span>}
              </motion.button>
            );
          })}
        </div>
      </GlassCard>

      {/* Alerts + infrastructure */}
      <div className="grid gap-4 lg:grid-cols-5">
        <GlassCard delay={0.12} className="p-5 lg:col-span-2">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="font-bold text-slate-900 dark:text-white">Active alerts</h2>
              <p className="mt-0.5 text-xs text-slate-500">Evaluated live with suggested next actions.</p>
            </div>
            {connectors.azureMonitorUrl && (
              <a href={connectors.azureMonitorUrl} target="_blank" rel="noopener noreferrer" className="rounded-lg border border-slate-200 dark:border-white/10 px-2.5 py-1.5 text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5">Azure Monitor ↗</a>
            )}
          </div>
          <AnimatePresence mode="popLayout">
            {alerts.length === 0 ? (
              <motion.div key="clear" initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} className="relative overflow-hidden rounded-2xl border border-emerald-200/70 dark:border-emerald-500/20 bg-gradient-to-br from-emerald-50 via-white to-lime-50 dark:from-emerald-500/10 dark:via-slate-900/40 dark:to-lime-500/5 p-5 text-center">
                <motion.div className="pointer-events-none absolute -right-10 -top-10 h-32 w-32 rounded-full bg-emerald-300/30 blur-2xl" animate={{ scale: [1, 1.25, 1], opacity: [0.5, 0.9, 0.5] }} transition={{ duration: 4, repeat: Infinity }} />
                <motion.div initial={{ scale: 0, rotate: -30 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: 'spring', stiffness: 300, damping: 16, delay: 0.1 }} className="relative mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-gradient-to-br from-emerald-400 to-lime-400 text-slate-950 shadow-lg shadow-emerald-500/30">
                  <svg className="h-7 w-7" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.4} d="M12 3l7 3v5c0 4.5-3 8.4-7 10-4-1.6-7-5.5-7-10V6l7-3zM9 12l2 2 4-4" /></svg>
                </motion.div>
                <p className="relative mt-3 text-sm font-bold text-slate-900 dark:text-white">All clear</p>
                <p className="relative mx-auto mt-1 max-w-xs text-xs text-slate-500">No alert rules are firing. You will be notified by {connectors.alertEmail ? 'email' : connectors.alertWebhook ? 'webhook' : 'no channel yet — configure one below'} if anything changes.</p>
              </motion.div>
            ) : alerts.map((a, i) => (
              <motion.div
                key={a.id}
                layout
                initial={{ opacity: 0, x: 18 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 18 }}
                transition={{ delay: i * 0.04, ease: EASE_OUT }}
                className={`mb-3 rounded-2xl border p-4 ${severityStyle(a.severity)}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm font-black">{a.title}</p>
                  <span className="rounded-full bg-white/70 dark:bg-black/20 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider">{a.severity}</span>
                </div>
                <p className="mt-1 text-xs leading-relaxed opacity-90">{a.message}</p>
                <div className="mt-2.5 flex flex-wrap gap-1.5 text-[10px] font-bold">
                  <span className="rounded-md bg-white/70 dark:bg-black/20 px-2 py-0.5">Now: {a.value}</span>
                  <span className="rounded-md bg-white/70 dark:bg-black/20 px-2 py-0.5">Threshold: {a.threshold}</span>
                </div>
                <p className="mt-2.5 flex items-start gap-1.5 text-[11px] leading-relaxed opacity-90">
                  <svg className="mt-0.5 h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M13 7l5 5m0 0l-5 5m5-5H6" /></svg>
                  <span><strong>Next:</strong> {a.suggestedAction}</span>
                </p>
              </motion.div>
            ))}
          </AnimatePresence>
        </GlassCard>

        <div className="grid gap-4 lg:col-span-3 sm:grid-cols-2">
          <GlassCard delay={0.14} className="relative overflow-hidden p-5">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900 dark:text-white">Database</h3>
              <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-black uppercase ${database.ok ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300' : 'bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300'}`}>
                <motion.span className="h-1.5 w-1.5 rounded-full bg-current" animate={{ opacity: [1, 0.3, 1] }} transition={{ duration: 1.6, repeat: Infinity }} />{database.ok ? 'Online' : 'Down'}
              </span>
            </div>
            <p className="mt-3 text-3xl font-black tabular-nums text-slate-900 dark:text-white">{fmtMs(database.latencyMs)}</p>
            <p className="mt-0.5 text-xs text-slate-500">Readiness probe latency · checked {formatDateTime(database.checkedAt)}</p>
            {!database.ok && <p className="mt-2 rounded-lg bg-rose-50 dark:bg-rose-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-rose-700 dark:text-rose-300">Error code: {database.errorCode ?? 'unreachable'}</p>}
            <Meter value={database.ok ? Math.min(100, 100 - database.latencyMs / 4) : 0} color={database.ok ? '#14b8a6' : '#fb7185'} className="mt-4" />
            <p className="mt-1.5 text-[11px] text-slate-500">Probe budget: 4,000 ms</p>
          </GlassCard>

          <GlassCard delay={0.16} className="relative overflow-hidden p-5">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900 dark:text-white">Backup heartbeat</h3>
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-black uppercase ${!backup.configured ? 'bg-slate-200 text-slate-600 dark:bg-white/10 dark:text-slate-300' : backup.stale ? 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300' : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'}`}>
                {!backup.configured ? 'Not reporting' : backup.stale ? 'Stale' : 'Fresh'}
              </span>
            </div>
            <p className="mt-3 text-3xl font-black tabular-nums text-slate-900 dark:text-white">{backup.ageHours !== null ? `${backup.ageHours.toFixed(1)}h` : '—'}</p>
            <p className="mt-0.5 text-xs text-slate-500">{backup.lastSuccessAt ? `Last success ${formatDateTime(backup.lastSuccessAt)} · Azure Blob Storage, 30-day retention` : 'No successful backup heartbeat has been recorded yet.'}</p>
            <Meter value={backup.ageHours !== null ? Math.min(100, (backup.ageHours / backup.maxAgeHours) * 100) : 0} color={backup.stale ? '#fbbf24' : '#84cc16'} className="mt-4" />
            <p className="mt-1.5 text-[11px] text-slate-500">Alert when older than {backup.maxAgeHours}h</p>
            {isOwner && (
              <button
                type="button"
                onClick={() => { setBackupError(null); setBackupNotice(null); setBackupOpen(true); if (!backupHistory) void loadBackups(); }}
                className={`${buttonGhost} mt-4 w-full justify-center`}
              >
                <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M7 10l5 5 5-5M12 15V3" /></svg>
                Backups &amp; run now
              </button>
            )}
          </GlassCard>

          <GlassCard delay={0.18} className="p-5">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900 dark:text-white">Runtime headroom</h3>
              <span className="text-[11px] text-slate-500">{snapshot.system.environment} · Node {snapshot.system.nodeVersion}</span>
            </div>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <RadialGauge value={snapshot.system.memory.heapUsedPct} label="Heap used" sublabel={`${snapshot.system.memory.heapUsedMb} MB of ${snapshot.system.memory.heapLimitMb} MB`} color={snapshot.system.memory.heapUsedPct > 85 ? '#fb7185' : '#84cc16'} />
              <RadialGauge value={snapshot.system.memory.systemUsedPct} label="Host memory" sublabel={`${Math.round((snapshot.system.memory.systemUsedPct / 100) * snapshot.system.memory.systemTotalMb)} MB of ${snapshot.system.memory.systemTotalMb} MB`} color={snapshot.system.memory.systemUsedPct > 85 ? '#fb7185' : '#14b8a6'} />
            </div>
            <div className="mt-4 grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-slate-50 dark:bg-white/[0.04] py-2"><p className="text-[10px] uppercase tracking-wider text-slate-500">Uptime</p><p className="mt-0.5 text-sm font-black">{formatUptime(snapshot.system.uptimeSeconds)}</p></div>
              <div className="rounded-xl bg-slate-50 dark:bg-white/[0.04] py-2"><p className="text-[10px] uppercase tracking-wider text-slate-500">Event loop</p><p className="mt-0.5 text-sm font-black tabular-nums">{snapshot.system.eventLoopLagMs.toFixed(1)} ms</p></div>
              <div className="rounded-xl bg-slate-50 dark:bg-white/[0.04] py-2"><p className="text-[10px] uppercase tracking-wider text-slate-500">vCPU</p><p className="mt-0.5 text-sm font-black">{snapshot.system.cpus}</p></div>
            </div>
          </GlassCard>

          <GlassCard delay={0.2} className="p-5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-bold text-slate-900 dark:text-white">Alert delivery</h3>
              <span className="text-[11px] text-slate-500">Cooldown {connectors.cooldownMinutes}m</span>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-1.5">
              {[
                { ok: connectors.appInsights, label: 'App Insights' },
                { ok: connectors.metricsToken, label: '/metrics token' },
                { ok: connectors.alertEmail, label: 'Alert email' },
                { ok: connectors.alertWebhook, label: 'Webhook' },
                { ok: connectors.alertWebhookSecret, label: 'Webhook signature' },
                { ok: connectors.backupHeartbeat, label: 'Backup heartbeat' },
              ].map((c) => (
                <span key={c.label} className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[11px] font-semibold ${c.ok ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300' : 'bg-slate-100 text-slate-500 dark:bg-white/[0.04]'}`}>
                  <span className={`h-1.5 w-1.5 rounded-full ${c.ok ? 'bg-emerald-400' : 'bg-slate-400/60'}`} />{c.label}
                </span>
              ))}
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              {isOwner && (
                <button type="button" onClick={() => { setTestOpen(true); setTestResult(null); setTestError(null); }} className={buttonPrimary}>
                  <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 17h5l-1.4-1.4A2 2 0 0118 14.2V11a6 6 0 00-4-5.7V5a2 2 0 10-4 0v.3A6 6 0 006 11v3.2c0 .5-.2 1-.6 1.4L4 17h11zm-4 4a2 2 0 004 0" /></svg>
                  Send test alert
                </button>
              )}
              {!isOwner && <p className="text-[11px] text-slate-500">Only the platform owner can send test alerts.</p>}
            </div>
          </GlassCard>
        </div>
      </div>

      {/* Routes + history */}
      <div className="grid gap-4 lg:grid-cols-2">
        <GlassCard delay={0.16} className="p-5">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="font-bold text-slate-900 dark:text-white">Busiest API routes</h2>
              <p className="mt-0.5 text-xs text-slate-500">Since the last backend restart · no patient identifiers recorded</p>
            </div>
            <span className="text-[11px] text-slate-500">{snapshot.requestsSinceStart.total.toLocaleString()} requests</span>
          </div>
          {snapshot.routes.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">No routes have served requests since the last restart.</p>
          ) : (
            <ul className="space-y-2.5">
              {snapshot.routes.slice(0, 8).map((r, i) => (
                <motion.li key={`${r.method} ${r.route}`} initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.05 + i * 0.04 }} className="grid grid-cols-[auto_1fr_auto] items-center gap-3">
                  <span className={`w-12 rounded-md px-1.5 py-0.5 text-center text-[10px] font-black ${r.method === 'GET' ? 'bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300' : r.method === 'POST' ? 'bg-lime-100 text-lime-700 dark:bg-lime-500/15 dark:text-lime-300' : 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300'}`}>{r.method}</span>
                  <div className="min-w-0">
                    <p className="truncate font-mono text-[11px] text-slate-700 dark:text-slate-200">{r.route}</p>
                    <Meter value={(r.count / routeMax) * 100} color={r.errors > 0 ? '#fb7185' : '#84cc16'} className="mt-1 h-1.5" />
                  </div>
                  <div className="text-right text-[11px] tabular-nums">
                    <p className="font-bold text-slate-800 dark:text-slate-100">{r.count.toLocaleString()}</p>
                    <p className={r.errors > 0 ? 'text-rose-500 font-semibold' : 'text-slate-500'}>{r.errors > 0 ? `${r.errors} err` : fmtMs(r.avgMs)}</p>
                  </div>
                </motion.li>
              ))}
            </ul>
          )}
        </GlassCard>

        <GlassCard delay={0.18} className="p-5">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="font-bold text-slate-900 dark:text-white">Alert history</h2>
              <p className="mt-0.5 text-xs text-slate-500">Notifications and recoveries from this backend instance.</p>
            </div>
          </div>
          {alertHistory.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">No alerts have fired since the last restart. That is a good thing.</p>
          ) : (
            <ol className="relative max-h-80 space-y-3 overflow-y-auto pr-1 before:absolute before:left-[7px] before:top-2 before:bottom-2 before:w-px before:bg-slate-200 dark:before:bg-white/10">
              <AnimatePresence initial={false}>
                {alertHistory.map((h, i) => (
                  <motion.li key={h.id} layout initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ delay: Math.min(i * 0.03, 0.25) }} className="relative pl-6">
                    <span className={`absolute left-0 top-1.5 h-[15px] w-[15px] rounded-full border-[3px] border-white dark:border-slate-900 ${h.status === 'resolved' ? 'bg-emerald-400' : h.status === 'test' ? 'bg-sky-400' : h.severity === 'critical' ? 'bg-rose-500' : 'bg-amber-400'}`} />
                    <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">{h.title}</p>
                    <p className="text-[11px] text-slate-500">{h.status} · {formatDateTime(h.at)}{h.channels.length ? ` · via ${h.channels.join(', ')}` : ' · not delivered (no channel)'}</p>
                  </motion.li>
                ))}
              </AnimatePresence>
            </ol>
          )}
        </GlassCard>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 px-1 pb-2 text-[11px] text-slate-500">
        <span>Operational metadata only — patient names, clinical notes and identifiers never appear here.</span>
        <button type="button" onClick={() => navigate('/platform')} className="font-semibold text-lime-700 dark:text-lime-400 hover:underline">← Back to overview</button>
      </div>

      {/* Journey detail fly-out */}
      <Flyout
        open={Boolean(selectedArea && selectedWindow && selectedMeta)}
        onClose={() => setSelectedArea(null)}
        title={selectedMeta?.label ?? 'Journey'}
        subtitle={selectedMeta?.desc}
      >
        {selectedArea && selectedWindow && selectedMeta && (
          <div className="space-y-5">
            <div className="rounded-2xl p-4" style={{ background: `${selectedMeta.color}14` }}>
              <div className="flex items-center gap-3">
                <span className="grid h-11 w-11 place-items-center rounded-xl text-white shadow-lg" style={{ background: selectedMeta.color }}>
                  <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={selectedMeta.icon} /></svg>
                </span>
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Last hour</p>
                  <p className="text-2xl font-black tabular-nums text-slate-900 dark:text-white">{selectedWindow.last1h.ok.toLocaleString()} ok · <span className={selectedWindow.last1h.fail ? 'text-rose-600 dark:text-rose-400' : ''}>{selectedWindow.last1h.fail.toLocaleString()} failed</span></p>
                </div>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
                <div className="rounded-xl bg-white/70 dark:bg-black/20 p-3"><p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Failure rate</p><p className="mt-1 text-lg font-black tabular-nums">{selectedWindow.last1h.failRate}%</p></div>
                <div className="rounded-xl bg-white/70 dark:bg-black/20 p-3"><p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Average duration</p><p className="mt-1 text-lg font-black tabular-nums">{fmtMs(selectedWindow.last1h.avgMs)}</p></div>
              </div>
            </div>
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">Last 15 minutes</h3>
              <div className="mt-2 grid grid-cols-3 gap-2 text-center">
                <div className="rounded-xl border border-slate-200 dark:border-white/10 py-2.5"><p className="text-lg font-black tabular-nums">{selectedWindow.last15m.ok}</p><p className="text-[10px] text-slate-500">Succeeded</p></div>
                <div className="rounded-xl border border-slate-200 dark:border-white/10 py-2.5"><p className={`text-lg font-black tabular-nums ${selectedWindow.last15m.fail ? 'text-rose-600 dark:text-rose-400' : ''}`}>{selectedWindow.last15m.fail}</p><p className="text-[10px] text-slate-500">Failed</p></div>
                <div className="rounded-xl border border-slate-200 dark:border-white/10 py-2.5"><p className="text-lg font-black tabular-nums">{selectedWindow.last15m.failRate}%</p><p className="text-[10px] text-slate-500">Fail rate</p></div>
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200 dark:border-white/10 p-4">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">Most recent failure</h3>
              {selectedWindow.last1h.lastFailureAt ? (
                <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
                  <span className="inline-flex items-center gap-1.5"><svg className="h-3.5 w-3.5 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 2m6-2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>{formatDateTime(selectedWindow.last1h.lastFailureAt)}</span>
                  {selectedWindow.last1h.lastFailureCode && <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">Error code <span className="rounded-md bg-slate-100 dark:bg-white/10 px-1.5 py-0.5 font-mono font-semibold text-slate-700 dark:text-slate-200">{selectedWindow.last1h.lastFailureCode}</span></span>}
                </div>
              ) : <p className="mt-1.5 text-sm text-slate-500">No failure recorded since the backend restarted.</p>}
            </div>
            <div className="rounded-2xl border border-lime-300/50 dark:border-lime-400/20 bg-lime-50/70 dark:bg-lime-400/5 p-4">
              <h3 className="text-xs font-bold uppercase tracking-wider text-lime-700 dark:text-lime-300">What to do if this fails</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-700 dark:text-slate-300">{selectedMeta.advice}</p>
            </div>
            {selectedArea === 'patient_registration' && (
              <div className="flex items-start gap-2.5 rounded-2xl bg-slate-50 dark:bg-white/[0.03] px-4 py-3 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                <svg className="mt-0.5 h-4 w-4 shrink-0 text-lime-600 dark:text-lime-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                <span>Registration failures caused by the chart-number sequence were fixed with migration <span className="font-mono font-semibold text-slate-800 dark:text-slate-100">20261231000003_ensure_number_sequences</span>.</span>
              </div>
            )}
          </div>
        )}
      </Flyout>

      {/* Test alert fly-out */}
      <Flyout open={testOpen} onClose={() => setTestOpen(false)} title="Send a test alert" subtitle="Verify that alerts reach you before you need them." width="max-w-md">
        <div className="space-y-4">
          <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">We will send a harmless “Test alert from MediCore EMR” through every configured channel. It is also written to the alert history.</p>
          <label className="block">
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">Email recipient <span className="font-normal text-slate-400">(optional — defaults to your alert email)</span></span>
            <input type="email" value={recipient} onChange={(e) => setRecipient(e.target.value)} placeholder="owner@clinic.example" className={`${inputCls} mt-1`} autoComplete="email" />
          </label>
          {testError && <ErrorNote message={testError} />}
          {testResult && (
            <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="rounded-2xl border border-slate-200 dark:border-white/10 p-4">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-500">Delivery result</p>
              <div className="mt-2 grid grid-cols-2 gap-2 text-sm">
                <div className={`rounded-xl px-3 py-2 font-semibold ${testResult.email === 'sent' ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300' : testResult.email === 'failed' ? 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300' : 'bg-slate-100 text-slate-500 dark:bg-white/5'}`}>Email: {testResult.email}</div>
                <div className={`rounded-xl px-3 py-2 font-semibold ${testResult.webhook === 'sent' ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300' : testResult.webhook === 'failed' ? 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300' : 'bg-slate-100 text-slate-500 dark:bg-white/5'}`}>Webhook: {testResult.webhook}</div>
              </div>
              {testResult.detail && <p className="mt-2 text-xs text-rose-600 dark:text-rose-300">{testResult.detail}</p>}
              {(testResult.email === 'skipped' && testResult.webhook === 'skipped') && <p className="mt-2 text-xs text-slate-500">No channel is configured yet. Add ALERT_EMAIL (with SMTP) or ALERT_WEBHOOK_URL to the backend app settings.</p>}
            </motion.div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setTestOpen(false)} className={buttonGhost}>Close</button>
            <button type="button" onClick={() => { void sendTest(); }} disabled={testing} className={buttonPrimary}>
              {testing ? <><span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />Sending…</> : 'Send test alert'}
            </button>
          </div>
        </div>
      </Flyout>

      {/* Database backups fly-out */}
      <Flyout open={backupOpen} onClose={() => setBackupOpen(false)} title="Database backups" subtitle="Daily pg_dump to Azure Blob Storage · platform owner only" width="max-w-lg">
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200 dark:border-white/10 p-4">
            <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              A backup dumps the entire MediCore database and uploads it privately to Azure Blob Storage over an encrypted connection. Only the platform owner can start or restore backups, and every manual run is recorded in the audit log.
            </p>
            {backupHistory && !backupHistory.configured && (
              <p className="mt-3 rounded-xl bg-amber-50 dark:bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-800 dark:text-amber-200">
                Manual backups are not configured yet. {backupHistory.missingSetting ? <>Missing app setting: <span className="font-mono font-semibold">{backupHistory.missingSetting}</span>.</> : 'Backup settings are missing.'} Scheduled backups still run in GitHub Actions.
              </p>
            )}
            {backupHistory?.configured && (
              <p className="mt-3 text-[11px] text-slate-500">
                Runs the workflow <span className="font-mono">{backupHistory.ref}</span> branch · {backupHistory.cooldownMinutes}-minute cooldown between manual runs
                {backupHistory.nextAllowedAt && new Date(backupHistory.nextAllowedAt).getTime() > Date.now() && <> · next allowed {formatDateTime(backupHistory.nextAllowedAt)}</>}
              </p>
            )}
            {backupError && <div className="mt-3"><ErrorNote message={backupError} /></div>}
            {backupNotice && (
              <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="mt-3 rounded-xl border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 p-3 text-xs text-emerald-800 dark:text-emerald-200">
                <p className="font-bold">Backup workflow started.</p>
                <p className="mt-1">It usually finishes in one to two minutes. This page will list the new run shortly.</p>
                <a href={backupNotice.actionsUrl} target="_blank" rel="noreferrer" className="mt-1.5 inline-block font-bold underline underline-offset-2">Watch progress on GitHub Actions →</a>
              </motion.div>
            )}
            <button
              type="button"
              onClick={() => { void triggerBackup(); }}
              disabled={backupBusy || !backupHistory?.configured}
              className={`${buttonPrimary} mt-4 w-full justify-center disabled:cursor-not-allowed disabled:opacity-50`}
            >
              {backupBusy ? <><span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />Starting backup…</> : 'Run backup now'}
            </button>
          </div>

          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">Recent backup runs</h3>
            {!backupHistory && <div className="mt-2 space-y-2"><Skeleton className="h-14" /><Skeleton className="h-14" /></div>}
            {backupHistory && backupHistory.runs.length === 0 && <p className="mt-2 text-sm text-slate-500">No backup runs recorded yet.</p>}
            <div className="mt-2 space-y-2">
              {backupHistory?.runs.map((run, i) => {
                const ok = /success/i.test(run.status);
                const bad = /fail|error|cancel/i.test(run.status);
                return (
                  <motion.div
                    key={run.id}
                    initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.04 }}
                    className="rounded-xl border border-slate-200 dark:border-white/10 px-3.5 py-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-black uppercase ${ok ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300' : bad ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300' : 'bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300'}`}>
                        <span className={`h-1.5 w-1.5 rounded-full ${ok ? 'bg-emerald-500' : bad ? 'bg-rose-500' : 'bg-sky-500'}`} />
                        {run.status}
                      </span>
                      <span className="text-[11px] tabular-nums text-slate-500">{run.durationSeconds}s</span>
                    </div>
                    <p className="mt-1.5 text-sm font-semibold text-slate-800 dark:text-slate-100">{formatDateTime(run.startedAt)}</p>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      {run.fileName ? <span className="font-mono">{run.fileName}</span> : 'No file recorded'} · {fmtBytes(run.sizeBytes)}
                    </p>
                    {run.checksumSha256 && <p className="mt-1 truncate font-mono text-[10px] text-slate-400" title={run.checksumSha256}>sha256 {run.checksumSha256.slice(0, 16)}…</p>}
                    {run.errorMessage && <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-300">{run.errorMessage}</p>}
                  </motion.div>
                );
              })}
            </div>
          </div>
        </div>
      </Flyout>
    </Stagger>
  );
};

export default PlatformSystemHealth;
