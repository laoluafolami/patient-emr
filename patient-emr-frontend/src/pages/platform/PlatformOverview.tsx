import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { platformService, formatMoney, formatDate, formatDateTime, apiErrorMessage, Currency, ObservabilityPayload } from '../../services/saasService';
import { AreaChart, CountUp, Donut, ErrorNote, GlassCard, Skeleton, Stagger, StatusPill } from '../../components/platform/ui';

const PLAN_COLORS: Record<string, string> = { STARTER: '#38bdf8', GROWTH: '#a3e635', PRO: '#f59e0b', ENTERPRISE: '#a855f7', PLATFORM: '#64748b' };

const StatTile: React.FC<{ label: string; value: React.ReactNode; hint?: React.ReactNode; accent: string; icon: string; delay?: number }> = ({ label, value, hint, accent, icon, delay = 0 }) => (
  <GlassCard delay={delay} className="overflow-hidden p-5">
    <div className="absolute -right-6 -top-6 h-24 w-24 rounded-full opacity-20 blur-2xl" style={{ background: accent }} />
    <div className="relative flex items-start justify-between gap-3">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">{label}</p>
        <p className="mt-2 text-2xl sm:text-[28px] font-black tracking-tight text-slate-900 dark:text-white">{value}</p>
        {hint && <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">{hint}</p>}
      </div>
      <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-white shadow-lg" style={{ background: `linear-gradient(135deg, ${accent}, ${accent}aa)`, boxShadow: `0 10px 24px -8px ${accent}` }}>
        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={icon} /></svg>
      </div>
    </div>
  </GlassCard>
);

export const PlatformOverview: React.FC = () => {
  const navigate = useNavigate();
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [currency, setCurrency] = useState<Currency>('NGN');
  const [health, setHealth] = useState<ObservabilityPayload | null>(null);
  const [healthFailed, setHealthFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const fetchHealth = () => platformService.observability('1h')
      .then((d) => { if (!cancelled) { setHealth(d); setHealthFailed(false); } })
      .catch(() => { if (!cancelled) setHealthFailed(true); });
    void fetchHealth();
    const id = window.setInterval(() => { void fetchHealth(); }, 60_000);
    return () => { cancelled = true; window.clearInterval(id); };
  }, []);

  const load = useCallback(() => {
    setLoading(true); setError(null);
    platformService.overview().then((d) => setData(d)).catch((e) => setError(apiErrorMessage(e, 'Could not load the platform overview.'))).finally(() => setLoading(false));
  }, []);
  useEffect(() => { load(); }, [load]);
  // Keep the dashboard live while it is open.
  useEffect(() => {
    const id = window.setInterval(() => { platformService.overview().then(setData).catch(() => undefined); }, 60_000);
    return () => window.clearInterval(id);
  }, []);

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-72" />
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-32" />)}</div>
        <div className="grid gap-4 lg:grid-cols-3"><Skeleton className="h-80 lg:col-span-2" /><Skeleton className="h-80" /></div>
      </div>
    );
  }
  if (error && !data) return <ErrorNote message={error} onRetry={load} />;
  if (!data) return null;

  const { clinics, revenue, usage, planDistribution, recentClinics, recentPayments, recentAudit } = data;
  const rate: number = data.settings.usdRateNgn || 1600;
  const toDisplay = (ngn: number, usd: number) => (currency === 'NGN' ? ngn : Math.round(usd * 100));
  const mrrCombined = currency === 'NGN' ? revenue.mrrCombinedNgn : Math.round(revenue.mrrCombinedNgn / rate);
  const series = revenue.series.map((m: any) => ({ label: m.label, value: currency === 'NGN' ? m.ngn : m.usd }));
  const donutSlices = [
    ...planDistribution.map((p: any) => ({ label: p.name, value: p.count, color: PLAN_COLORS[p.code] ?? '#94a3b8' })),
  ];
  const statusRows = [
    { key: 'ACTIVE', label: 'Active', color: '#10b981' },
    { key: 'TRIALING', label: 'Trialing', color: '#0ea5e9' },
    { key: 'PAST_DUE', label: 'Past due', color: '#f59e0b' },
    { key: 'SUSPENDED', label: 'Suspended', color: '#f43f5e' },
    { key: 'CANCELLED', label: 'Cancelled', color: '#94a3b8' },
  ];
  const statusMax = Math.max(1, ...statusRows.map((s) => clinics.byStatus[s.key] ?? 0));
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  return (
    <Stagger className="space-y-5">
      {/* Header */}
      <motion.div variants={{ hidden: { opacity: 0, y: 12 }, show: { opacity: 1, y: 0 } }} className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-lime-600 dark:text-lime-400">Owner console</p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-black tracking-tight">{greeting}. Here is {data.settings.platformName} at a glance.</h1>
          <p className="mt-1 text-sm text-slate-500">Updated {formatDateTime(data.generatedAt)} · auto-refreshes every minute</p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900 p-1 text-xs font-bold">
            {(['NGN', 'USD'] as Currency[]).map((c) => (
              <button key={c} onClick={() => setCurrency(c)} className={`relative rounded-lg px-3 py-1.5 transition ${currency === c ? 'text-slate-950' : 'text-slate-500 hover:text-slate-800 dark:hover:text-white'}`}>
                {currency === c && <motion.span layoutId="currency-pill" className="absolute inset-0 rounded-lg bg-lime-300" transition={{ type: 'spring', stiffness: 420, damping: 32 }} />}
                <span className="relative">{c}</span>
              </button>
            ))}
          </div>
          <button onClick={load} className="rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900 p-2.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5" title="Refresh" aria-label="Refresh">
            <motion.svg animate={loading ? { rotate: 360 } : {}} transition={loading ? { repeat: Infinity, duration: 0.9, ease: 'linear' } : {}} className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h5M20 20v-5h-5M5.5 9A7 7 0 0118 7.5M18.5 15A7 7 0 016 16.5" /></motion.svg>
          </button>
        </div>
      </motion.div>

      {/* System health summary strip */}
      {(() => {
        const state = !health ? (healthFailed ? 'critical' : 'pending') : (!health.database.ok || health.alerts.some((a) => a.severity === 'critical')) ? 'critical' : (health.alerts.length > 0 || health.backup.stale) ? 'degraded' : 'operational';
        const tone = state === 'operational' ? '#10b981' : state === 'degraded' ? '#f59e0b' : state === 'critical' ? '#f43f5e' : '#94a3b8';
        const label = !health ? (healthFailed ? 'Health data unavailable' : 'Checking system health…') : state === 'operational' ? 'All systems operational' : state === 'degraded' ? 'System degraded — attention recommended' : 'Critical incident — action needed';
        const s1h = health?.snapshot.summary.last1h;
        const chip = (title: string, value: string, sub: string, dot = '#84cc16') => (
          <div className="flex min-w-0 items-center gap-2.5 rounded-xl border border-slate-200/70 dark:border-white/10 bg-white/60 dark:bg-white/[0.03] px-3 py-2">
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: dot }} />
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">{title}</p>
              <p className="truncate text-sm font-black tabular-nums text-slate-900 dark:text-white">{value} <span className="text-[11px] font-medium text-slate-500">{sub}</span></p>
            </div>
          </div>
        );
        return (
          <motion.button
            type="button"
            variants={{ hidden: { opacity: 0, y: 12 }, show: { opacity: 1, y: 0 } }}
            whileHover={{ y: -2 }}
            whileTap={{ scale: 0.995 }}
            onClick={() => navigate('/platform/system-health')}
            className="group relative w-full overflow-hidden rounded-2xl border border-slate-200/80 dark:border-white/10 bg-white/70 dark:bg-slate-900/60 p-4 text-left shadow-sm backdrop-blur-xl transition hover:shadow-lg sm:p-5"
          >
            <motion.span className="pointer-events-none absolute -left-16 -top-16 h-48 w-48 rounded-full blur-3xl" style={{ background: tone }} animate={{ opacity: [0.12, 0.28, 0.12] }} transition={{ duration: 4, repeat: Infinity, ease: 'easeInOut' }} />
            <div className="relative flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="relative flex h-3 w-3">
                  {state !== 'pending' && <span className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-70" style={{ background: tone }} />}
                  <span className="relative inline-flex h-3 w-3 rounded-full" style={{ background: tone }} />
                </span>
                <div>
                  <p className="text-sm font-black text-slate-900 dark:text-white sm:text-base">{label}</p>
                  <p className="text-[11px] text-slate-500">{healthFailed ? 'Open the dashboard to retry' : health ? `Live · checked ${formatDateTime(health.generatedAt)}` : 'Fetching the latest health snapshot'}</p>
                </div>
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-900 dark:bg-lime-400 px-3.5 py-1.5 text-xs font-bold text-white dark:text-slate-950 transition group-hover:gap-2.5">
                Open system health <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.4} d="M5 12h14m0 0l-6-6m6 6l-6 6" /></svg>
              </span>
            </div>
            {health && s1h && (
              <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }} className="relative mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                {chip('API · last hour', `${s1h.errorRate.toFixed(1)}%`, `5xx · ${s1h.requests.toLocaleString()} requests`, s1h.errors > 0 ? '#f59e0b' : '#10b981')}
                {chip('Database', health.database.ok ? `${Math.round(health.database.latencyMs)} ms` : 'Down', health.database.ok ? 'readiness probe' : (health.database.errorCode ?? 'unreachable'), health.database.ok ? '#10b981' : '#f43f5e')}
                {chip('Active alerts', String(health.alerts.length), health.alerts.length ? 'firing now' : 'all clear', health.alerts.length ? '#f59e0b' : '#10b981')}
                {chip('Journey failures · 1h', String(Object.values(health.snapshot.business).reduce((sum, b) => sum + b.last1h.fail, 0).toLocaleString()), 'across 8 journeys', Object.values(health.snapshot.business).some((b) => b.last1h.fail > 0) ? '#f59e0b' : '#10b981')}
              </motion.div>
            )}
          </motion.button>
        );
      })()}

      {/* KPI tiles */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile delay={0.02} label="Monthly recurring revenue" accent="#84cc16"
          icon="M12 2v20M17 5H9.5a3.5 3.5 0 000 7h5a3.5 3.5 0 010 7H6"
          value={<><span className="text-base font-bold mr-1">{currency}</span><CountUp value={mrrCombined / 100} className="tabular-nums" /></>}
          hint={<>ARR ≈ {formatMoney((currency === 'NGN' ? revenue.arrCombinedNgn : Math.round(revenue.arrCombinedNgn / rate)), currency)}</>} />
        <StatTile delay={0.06} label="Clinics on the platform" accent="#14b8a6"
          icon="M3 21h18M5 21V7l7-4 7 4v14M9 9h2M13 9h2M9 13h2M13 13h2M10 21v-4h4v4"
          value={<CountUp value={clinics.total} />}
          hint={<>{clinics.byStatus.ACTIVE ?? 0} paying · {clinics.byStatus.TRIALING ?? 0} on trial</>} />
        <StatTile delay={0.1} label="New clinics this month" accent="#0ea5e9"
          icon="M12 5v14M5 12h14"
          value={<><span className="text-lime-600 dark:text-lime-400">+</span><CountUp value={clinics.newThisMonth} /></>}
          hint={`${clinics.trialEndingSoon} trial${clinics.trialEndingSoon === 1 ? '' : 's'} ending within 7 days`} />
        <StatTile delay={0.14} label="Collected this month" accent="#f59e0b"
          icon="M3 10h18M3 7a2 2 0 012-2h14a2 2 0 012 2v10a2 2 0 01-2 2H5a2 2 0 01-2-2V7z"
          value={<><span className="text-base font-bold mr-1">{currency}</span><CountUp value={toDisplay(revenue.thisMonthNgn, revenue.thisMonthUsd) / 100} className="tabular-nums" /></>}
          hint={<>All time: {formatMoney(currency === 'NGN' ? revenue.totalNgn : revenue.totalUsd, currency)} · {currency === 'NGN' ? revenue.totalUsd / 100 >= 0.01 ? `+ ${formatMoney(revenue.totalUsd, 'USD')}` : 'card only' : `${formatMoney(revenue.totalNgn, 'NGN')} in Naira`}</>} />
      </div>

      {/* Chart + donut */}
      <div className="grid gap-4 lg:grid-cols-3">
        <GlassCard delay={0.1} className="p-5 lg:col-span-2">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-bold text-slate-900 dark:text-white">Revenue · last 12 months</h2>
              <p className="text-xs text-slate-500 mt-0.5">Successful card and manual payments, in {currency}{currency === 'USD' ? ` (indicative ₦${rate.toLocaleString()}/$)` : ''}</p>
            </div>
            <span className="rounded-full bg-lime-100 dark:bg-lime-400/15 px-2.5 py-1 text-[11px] font-bold text-lime-700 dark:text-lime-300">{currency}</span>
          </div>
          <div className="mt-4">
            <AreaChart points={series} color={currency === 'NGN' ? '#84cc16' : '#14b8a6'} formatValue={(n) => formatMoney(n, currency)} />
          </div>
        </GlassCard>
        <GlassCard delay={0.16} className="p-5">
          <h2 className="font-bold text-slate-900 dark:text-white">Plan mix</h2>
          <p className="text-xs text-slate-500 mt-0.5 mb-4">Clinics by subscription plan</p>
          {donutSlices.length ? (
            <Donut slices={donutSlices} centerValue={String(clinics.total)} centerLabel="clinics" />
          ) : (
            <p className="text-sm text-slate-500 py-10 text-center">No clinics yet.</p>
          )}
          <div className="mt-6 space-y-2.5">
            {statusRows.map((s, i) => {
              const v = clinics.byStatus[s.key] ?? 0;
              return (
                <div key={s.key} className="flex items-center gap-3 text-xs">
                  <span className="w-16 text-slate-500">{s.label}</span>
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100 dark:bg-white/5">
                    <motion.div className="h-full rounded-full" style={{ background: s.color }}
                      initial={{ width: 0 }} animate={{ width: `${(v / statusMax) * 100}%` }} transition={{ duration: 0.9, delay: 0.2 + i * 0.07, ease: [0.22, 1, 0.36, 1] }} />
                  </div>
                  <span className="w-6 text-right font-bold tabular-nums text-slate-700 dark:text-slate-200">{v}</span>
                </div>
              );
            })}
          </div>
        </GlassCard>
      </div>

      {/* Usage strip */}
      <GlassCard delay={0.12} className="p-5">
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-bold text-slate-900 dark:text-white">Across every clinic</h2>
          <span className="text-[11px] uppercase tracking-wider text-slate-500">Platform usage</span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          {[
            { label: 'Patients', v: usage.patients, c: '#0ea5e9', icon: 'M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8zm13 10v-2a4 4 0 00-3-3.9M16 3.1a4 4 0 010 7.8' },
            { label: 'Users', v: usage.users, c: '#14b8a6', icon: 'M17 21v-2a4 4 0 00-4-4H7a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8z' },
            { label: 'Visits', v: usage.visits, c: '#84cc16', icon: 'M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 012 2v14a2 2 0 01-2 2H5a2 2 0 01-2-2V6a2 2 0 012-2z' },
            { label: 'Consultations', v: usage.consultations, c: '#f59e0b', icon: 'M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2v10z' },
            { label: 'Invoices', v: usage.invoices, c: '#a855f7', icon: 'M6 2h9l5 5v15l-3-2-3 2-3-2-3 2V4a2 2 0 012-2zM9 12h6M9 16h6' },
          ].map((m, i) => (
            <motion.div key={m.label} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 + i * 0.05 }}
              className="rounded-xl border border-slate-200/70 dark:border-white/5 bg-slate-50/70 dark:bg-white/[0.03] p-3.5 flex items-center gap-3">
              <span className="grid h-9 w-9 place-items-center rounded-lg" style={{ background: `${m.c}1f`, color: m.c }}>
                <svg className="w-4.5 h-4.5" width="18" height="18" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.9} d={m.icon} /></svg>
              </span>
              <div>
                <p className="text-lg font-black leading-none tabular-nums"><CountUp value={m.v} /></p>
                <p className="text-[11px] text-slate-500 mt-1">{m.label}</p>
              </div>
            </motion.div>
          ))}
        </div>
      </GlassCard>

      {/* Lists */}
      <div className="grid gap-4 lg:grid-cols-3">
        <GlassCard delay={0.14} className="p-5 lg:col-span-1">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-bold text-slate-900 dark:text-white">Newest clinics</h2>
            <button onClick={() => navigate('/platform/clinics')} className="text-xs font-semibold text-lime-700 dark:text-lime-400 hover:underline">View all →</button>
          </div>
          {recentClinics.length === 0 && <p className="text-sm text-slate-500 py-8 text-center">No clinics have signed up yet.</p>}
          <ul className="divide-y divide-slate-100 dark:divide-white/5">
            {recentClinics.map((c: any, i: number) => (
              <motion.li key={c.id} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.2 + i * 0.05 }}>
                <button onClick={() => navigate(`/platform/clinics?clinic=${c.id}`)} className="group flex w-full items-center gap-3 py-3 text-left hover:bg-slate-50 dark:hover:bg-white/[0.03] rounded-lg px-1.5 -mx-1.5 transition">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-sm font-black text-white" style={{ background: c.primaryColor || '#3A7BC8' }}>{c.name?.[0]?.toUpperCase() ?? 'C'}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-slate-900 dark:text-white">{c.name}</span>
                    <span className="block truncate text-[11px] text-slate-500">{c.owner ? `${c.owner.firstName} ${c.owner.lastName} · ${c.plan}` : c.plan} · joined {formatDate(c.createdAt)}</span>
                  </span>
                  <StatusPill status={c.status} />
                </button>
              </motion.li>
            ))}
          </ul>
        </GlassCard>

        <GlassCard delay={0.18} className="p-5">
          <h2 className="font-bold text-slate-900 dark:text-white mb-3">Recent payments</h2>
          {recentPayments.length === 0 && <p className="text-sm text-slate-500 py-8 text-center">No subscription payments yet.</p>}
          <ul className="space-y-2.5">
            {recentPayments.map((p: any, i: number) => (
              <motion.li key={p.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.22 + i * 0.05 }}
                className="flex items-center gap-3 rounded-xl border border-slate-100 dark:border-white/5 px-3 py-2.5">
                <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full ${p.status === 'SUCCESS' ? 'bg-emerald-100 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400' : p.status === 'FAILED' ? 'bg-rose-100 text-rose-600 dark:bg-rose-500/15 dark:text-rose-400' : 'bg-amber-100 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400'}`}>
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d={p.status === 'SUCCESS' ? 'M5 13l4 4L19 7' : p.status === 'FAILED' ? 'M6 6l12 12M6 18L18 6' : 'M12 8v4l3 3'} /></svg>
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">{p.organisation?.displayName || p.organisation?.name || 'Clinic'}</p>
                  <p className="text-[11px] text-slate-500">{formatDateTime(p.paidAt ?? p.createdAt)} · {p.provider}</p>
                </div>
                <span className="text-sm font-bold tabular-nums">{formatMoney(p.amount, p.currency as Currency)}</span>
              </motion.li>
            ))}
          </ul>
        </GlassCard>

        <GlassCard delay={0.22} className="p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-bold text-slate-900 dark:text-white">Activity feed</h2>
            <button onClick={() => navigate('/platform/audit')} className="text-xs font-semibold text-lime-700 dark:text-lime-400 hover:underline">Audit trail →</button>
          </div>
          {recentAudit.length === 0 && <p className="text-sm text-slate-500 py-8 text-center">Platform actions will show up here.</p>}
          <ol className="relative space-y-4 before:absolute before:left-[7px] before:top-2 before:bottom-2 before:w-px before:bg-slate-200 dark:before:bg-white/10">
            {recentAudit.map((a: any, i: number) => (
              <motion.li key={a.id} initial={{ opacity: 0, x: 8 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.25 + i * 0.05 }} className="relative pl-6">
                <span className="absolute left-0 top-1.5 h-[15px] w-[15px] rounded-full border-[3px] border-white dark:border-slate-900 bg-lime-400" />
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">{a.action.replace(/_/g, ' ').toLowerCase()}</p>
                <p className="text-[11px] text-slate-500">{a.actorEmail || 'system'} · {formatDateTime(a.createdAt)}</p>
              </motion.li>
            ))}
          </ol>
        </GlassCard>
      </div>
    </Stagger>
  );
};

export default PlatformOverview;
