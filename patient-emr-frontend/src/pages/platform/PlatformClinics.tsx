import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { platformService, formatMoney, formatDate, formatDateTime, apiErrorMessage, Currency } from '../../services/saasService';
import { useAuth } from '../../context/AuthContext';
import { buttonGhost, buttonPrimary, ErrorNote, Field, Flyout, GlassCard, inputCls, Pagination, Skeleton, StatusPill } from '../../components/platform/ui';

const retentionOptions = [30, 60, 90];

const ClinicDetail: React.FC<{ id: string; isOwner: boolean; onChanged: () => void }> = ({ id, isOwner, onChanged }) => {
  const [detail, setDetail] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [days, setDays] = useState('7');
  const [reason, setReason] = useState('');
  const [planCode, setPlanCode] = useState('');
  const [cycle, setCycle] = useState<'MONTHLY' | 'YEARLY'>('MONTHLY');

  const load = useCallback(() => {
    setError(null);
    platformService.clinic(id).then((d) => { setDetail(d); setPlanCode((cur) => cur || d.clinic.plan); }).catch((e) => setError(apiErrorMessage(e, 'Could not load this clinic.')));
  }, [id]);
  useEffect(() => { setDetail(null); setNotice(null); setActionError(null); load(); }, [load]);

  const run = async (key: string, fn: () => Promise<unknown>, success: string) => {
    setBusy(key); setActionError(null); setNotice(null);
    try {
      await fn();
      setNotice(success);
      onChanged();
      load();
    } catch (e) {
      setActionError(apiErrorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  if (error) return <ErrorNote message={error} onRetry={load} />;
  if (!detail) return <div className="space-y-3"><Skeleton className="h-24" /><Skeleton className="h-40" /><Skeleton className="h-40" /></div>;

  const { clinic, stats, subscriptions, payments, staff, audit } = detail;
  const sub = subscriptions[0] ?? null;

  return (
    <div className="space-y-5">
      {notice && <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} className="rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 px-4 py-2.5 text-sm text-emerald-700 dark:text-emerald-300">{notice}</motion.div>}
      {actionError && <ErrorNote message={actionError} />}

      {/* Identity card */}
      <div className="rounded-2xl p-5 text-white relative overflow-hidden" style={{ background: `linear-gradient(135deg, ${clinic.primaryColor || '#3A7BC8'}, #0f172a)` }}>
        <motion.div className="absolute -right-10 -top-10 h-40 w-40 rounded-full bg-white/15 blur-2xl" animate={{ scale: [1, 1.2, 1] }} transition={{ duration: 5, repeat: Infinity }} />
        <div className="relative flex items-center gap-4">
          <div className="grid h-14 w-14 place-items-center rounded-2xl bg-white/20 text-2xl font-black backdrop-blur">{clinic.displayName?.[0]?.toUpperCase() ?? clinic.name[0]?.toUpperCase()}</div>
          <div className="min-w-0">
            <h3 className="text-xl font-black truncate">{clinic.displayName || clinic.name}</h3>
            <p className="text-sm text-white/75 truncate">{clinic.slug}.medicore.health · {clinic.planName} plan · {clinic.currency}</p>
          </div>
          <div className="ml-auto"><StatusPill status={clinic.status} /></div>
        </div>
        <div className="relative mt-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
          <div><p className="text-white/60 text-[11px] uppercase tracking-wider">Trial ends</p><p className="font-semibold">{formatDate(clinic.trialEndsAt)}</p></div>
          <div><p className="text-white/60 text-[11px] uppercase tracking-wider">Period ends</p><p className="font-semibold">{formatDate(sub?.periodEnd)}</p></div>
          <div><p className="text-white/60 text-[11px] uppercase tracking-wider">Retention</p><p className="font-semibold">{clinic.dataRetentionDays} days</p></div>
          <div><p className="text-white/60 text-[11px] uppercase tracking-wider">Joined</p><p className="font-semibold">{formatDate(clinic.createdAt)}</p></div>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-3 gap-3">
        {[
          { l: 'Doctors', v: stats.doctors }, { l: 'Staff', v: stats.staffAccounts }, { l: 'Patient accounts', v: stats.patientAccounts },
          { l: 'Visits', v: stats.visits }, { l: 'Consultations', v: stats.consultations }, { l: 'Invoices', v: stats.invoices },
        ].map((s) => (
          <div key={s.l} className="rounded-xl border border-slate-200 dark:border-white/10 px-3 py-2.5">
            <p className="text-lg font-black tabular-nums">{s.v.toLocaleString()}</p>
            <p className="text-[11px] text-slate-500">{s.l}</p>
          </div>
        ))}
      </div>
      <p className="text-xs text-slate-500">Clinic billing: {formatMoney(stats.collectedKobo, 'NGN')} collected of {formatMoney(stats.invoicedKobo, 'NGN')} invoiced (informational only).</p>

      {/* Owner actions */}
      {isOwner ? (
        <section className="rounded-2xl border border-slate-200 dark:border-white/10 p-4 space-y-4">
          <h4 className="text-sm font-bold">Platform controls <span className="text-[11px] font-normal text-slate-500">(owner only)</span></h4>

          {clinic.status === 'TRIALING' && (
            <div className="flex flex-wrap items-end gap-2">
              <Field label="Extend trial by (days, 1–90)"><input type="number" min={1} max={90} className={`${inputCls} w-28`} value={days} onChange={(e) => setDays(e.target.value)} /></Field>
              <button disabled={busy !== null} className={buttonPrimary} onClick={() => run('trial', () => platformService.extendTrial(id, Number(days)), `Trial extended by ${days} days.`)}>{busy === 'trial' ? 'Extending…' : 'Extend trial'}</button>
            </div>
          )}

          {clinic.status !== 'SUSPENDED' ? (
            <div className="flex flex-wrap items-end gap-2">
              <div className="flex-1 min-w-[200px]"><Field label="Suspend reason"><input className={inputCls} placeholder="e.g. Non-payment after grace period" value={reason} onChange={(e) => setReason(e.target.value)} /></Field></div>
              <button disabled={busy !== null} className="inline-flex items-center rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50" onClick={() => { if (window.confirm(`Suspend ${clinic.displayName || clinic.name}? Everyone at this clinic will be locked out until reactivated.`)) void run('suspend', () => platformService.suspend(id, reason || 'Suspended by platform administrator'), 'Clinic suspended.'); }}>{busy === 'suspend' ? 'Suspending…' : 'Suspend clinic'}</button>
            </div>
          ) : (
            <button disabled={busy !== null} className={buttonPrimary} onClick={() => run('reactivate', () => platformService.reactivate(id), 'Clinic reactivated.')}>{busy === 'reactivate' ? 'Reactivating…' : 'Reactivate clinic'}</button>
          )}

          <div className="flex flex-wrap items-end gap-2">
            <Field label="Data retention (days, 30–90)" hint="How long this clinic's records are kept before removal.">
              <select className={`${inputCls} w-36`} value={clinic.dataRetentionDays} onChange={(e) => run('retention', () => platformService.setRetention(id, Number(e.target.value)), `Retention set to ${e.target.value} days.`)}>
                {[...new Set([...retentionOptions, clinic.dataRetentionDays])].sort((a, b) => a - b).map((d) => <option key={d} value={d}>{d} days</option>)}
              </select>
            </Field>
            <Field label="Change plan"><select className={`${inputCls} w-36`} value={planCode} onChange={(e) => setPlanCode(e.target.value)}>{(detail.plan ? [detail.plan] : []).map((p: any) => <option key={p.code} value={p.code}>{p.name}</option>)}</select></Field>
            <Field label="Cycle"><select className={`${inputCls} w-32`} value={cycle} onChange={(e) => setCycle(e.target.value as 'MONTHLY' | 'YEARLY')}><option value="MONTHLY">Monthly</option><option value="YEARLY">Yearly</option></select></Field>
            <button disabled={busy !== null} className={buttonGhost} onClick={() => { if (window.confirm(`Move ${clinic.displayName || clinic.name} to ${planCode} (${cycle.toLowerCase()})? This starts a new billing period now.`)) void run('plan', () => platformService.changePlan(id, planCode, cycle, (clinic.currency as Currency) || 'NGN'), 'Plan updated.'); }}>{busy === 'plan' ? 'Updating…' : 'Apply plan'}</button>
          </div>
        </section>
      ) : (
        <p className="text-xs text-slate-500 rounded-xl bg-slate-100 dark:bg-white/5 px-3 py-2">Support role: you can view this clinic and extend trials or suspend/reactivate, but plan changes and payments are owner-only.</p>
      )}

      {/* Staff */}
      <section>
        <h4 className="text-sm font-bold mb-2">People ({staff.length})</h4>
        <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-200 dark:border-white/10 divide-y divide-slate-100 dark:divide-white/5">
          {staff.length === 0 && <p className="p-3 text-sm text-slate-500">No staff accounts.</p>}
          {staff.map((u: any) => (
            <div key={u.id} className="flex items-center gap-3 px-3 py-2 text-sm">
              <span className="grid h-7 w-7 place-items-center rounded-full bg-slate-200 dark:bg-white/10 text-[11px] font-bold">{u.firstName?.[0]}{u.lastName?.[0]}</span>
              <div className="min-w-0 flex-1"><p className="truncate font-medium">{u.firstName} {u.lastName}</p><p className="truncate text-[11px] text-slate-500">{u.email}</p></div>
              <span className="text-[11px] font-semibold text-slate-500">{u.role.replace('_', ' ')}</span>
            </div>
          ))}
        </div>
      </section>

      {/* Subscriptions & payments */}
      <section className="grid gap-4 sm:grid-cols-2">
        <div>
          <h4 className="text-sm font-bold mb-2">Subscriptions</h4>
          <ul className="space-y-2 text-sm">
            {subscriptions.length === 0 && <li className="text-slate-500">None yet.</li>}
            {subscriptions.map((s: any) => (
              <li key={s.id} className="rounded-xl border border-slate-200 dark:border-white/10 p-3">
                <div className="flex items-center justify-between gap-2"><span className="font-semibold">{s.planCode} · {s.cycle.toLowerCase()}</span><StatusPill status={s.status} /></div>
                <p className="text-xs text-slate-500 mt-1">{formatMoney(s.amount, s.currency)} · {formatDate(s.periodStart)} → {formatDate(s.periodEnd)}</p>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h4 className="text-sm font-bold mb-2">Subscription payments</h4>
          <ul className="space-y-2 text-sm">
            {payments.length === 0 && <li className="text-slate-500">None yet.</li>}
            {payments.map((p: any) => (
              <li key={p.id} className="rounded-xl border border-slate-200 dark:border-white/10 p-3">
                <div className="flex items-center justify-between gap-2"><span className="font-semibold tabular-nums">{formatMoney(p.amount, p.currency)}</span><StatusPill status={p.status} /></div>
                <p className="text-xs text-slate-500 mt-1">{formatDateTime(p.paidAt ?? p.createdAt)} · {p.provider}{p.channel ? ` · ${p.channel}` : ''}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Audit */}
      <section>
        <h4 className="text-sm font-bold mb-2">Platform actions on this clinic</h4>
        <ul className="space-y-1.5 text-sm">
          {audit.length === 0 && <li className="text-slate-500">No platform actions recorded.</li>}
          {audit.map((a: any) => (
            <li key={a.id} className="flex items-start justify-between gap-3 rounded-lg bg-slate-50 dark:bg-white/[0.03] px-3 py-2">
              <div><p className="font-medium">{a.action.replace(/_/g, ' ').toLowerCase()}</p><p className="text-[11px] text-slate-500">{a.actorEmail} · {formatDateTime(a.createdAt)}</p></div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
};

export const PlatformClinics: React.FC = () => {
  const { user } = useAuth();
  const isOwner = user?.role === 'PLATFORM_OWNER';
  const [params, setParams] = useSearchParams();
  const selected = params.get('clinic');
  const [rows, setRows] = useState<any[]>([]);
  const [pagination, setPagination] = useState({ page: 1, pages: 1, total: 0 });
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [status, setStatus] = useState('');
  const [plan, setPlan] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { const t = window.setTimeout(() => { setDebounced(search); setPage(1); }, 300); return () => window.clearTimeout(t); }, [search]);

  const load = useCallback(() => {
    setLoading(true); setError(null);
    platformService.clinics({ page, limit: 12, ...(debounced ? { search: debounced } : {}), ...(status ? { status } : {}), ...(plan ? { plan } : {}) })
      .then((r) => { setRows(r.rows); setPagination(r.pagination); })
      .catch((e) => setError(apiErrorMessage(e, 'Could not load clinics.')))
      .finally(() => setLoading(false));
  }, [page, debounced, status, plan]);
  useEffect(() => { load(); }, [load]);

  const open = (id: string) => setParams((p) => { const n = new URLSearchParams(p); n.set('clinic', id); return n; });
  const close = () => setParams((p) => { const n = new URLSearchParams(p); n.delete('clinic'); return n; });
  const selectedRow = rows.find((r) => r.id === selected);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-lime-600 dark:text-lime-400">Clinics</p>
          <h1 className="text-2xl font-black tracking-tight mt-1">Every clinic on the platform</h1>
          <p className="text-sm text-slate-500 mt-0.5">{pagination.total} clinic{pagination.total === 1 ? '' : 's'} · click a row to open the fly-out</p>
        </div>
      </div>

      <GlassCard className="p-4">
        <div className="grid gap-3 sm:grid-cols-[1fr_auto_auto]">
          <div className="relative">
            <svg className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-4.35-4.35M17 11a6 6 0 11-12 0 6 6 0 0112 0z" /></svg>
            <input className={`${inputCls} pl-9`} placeholder="Search clinic name, slug or owner email" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <select className={`${inputCls} sm:w-44`} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
            <option value="">All statuses</option>{['TRIALING', 'ACTIVE', 'PAST_DUE', 'SUSPENDED', 'CANCELLED'].map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
          </select>
          <select className={`${inputCls} sm:w-40`} value={plan} onChange={(e) => { setPlan(e.target.value); setPage(1); }}>
            <option value="">All plans</option>{['STARTER', 'GROWTH', 'PRO', 'ENTERPRISE'].map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
      </GlassCard>

      {error && <ErrorNote message={error} onRetry={load} />}

      <GlassCard className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="text-left text-[11px] uppercase tracking-wider text-slate-500 border-b border-slate-200 dark:border-white/10">
              <tr>{['Clinic', 'Owner', 'Plan', 'Status', 'People', 'Trial / renews', 'Retention'].map((h) => <th key={h} className="px-4 py-3 font-semibold">{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-white/5">
              {loading && rows.length === 0 && [0, 1, 2, 3, 4].map((i) => <tr key={i}><td colSpan={7} className="px-4 py-4"><div className="h-6 animate-pulse rounded bg-slate-100 dark:bg-white/5" /></td></tr>)}
              {!loading && rows.length === 0 && <tr><td colSpan={7} className="px-4 py-12 text-center text-slate-500">No clinics match these filters.</td></tr>}
              {rows.map((r, i) => (
                <motion.tr key={r.id} layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.03 }}
                  onClick={() => open(r.id)} className={`cursor-pointer transition hover:bg-lime-50/60 dark:hover:bg-white/[0.04] ${selected === r.id ? 'bg-lime-50 dark:bg-white/[0.06]' : ''}`}>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-sm font-black text-white" style={{ background: r.primaryColor || '#3A7BC8' }}>{(r.displayName || r.name)?.[0]?.toUpperCase()}</span>
                      <div><p className="font-semibold text-slate-900 dark:text-white">{r.displayName || r.name}</p><p className="text-[11px] text-slate-500">{r.slug}</p></div>
                    </div>
                  </td>
                  <td className="px-4 py-3"><p className="truncate max-w-[180px]">{r.owner ? `${r.owner.firstName} ${r.owner.lastName}` : '—'}</p><p className="truncate max-w-[180px] text-[11px] text-slate-500">{r.owner?.email}</p></td>
                  <td className="px-4 py-3"><span className="font-semibold">{r.planName}</span>{r.subscription && <p className="text-[11px] text-slate-500">{formatMoney(r.subscription.amount, r.subscription.currency)}/{r.subscription.cycle === 'YEARLY' ? 'yr' : 'mo'}</p>}</td>
                  <td className="px-4 py-3"><StatusPill status={r.status} /></td>
                  <td className="px-4 py-3 tabular-nums">{r.counts.total}<span className="text-[11px] text-slate-500"> ({r.counts.doctors} dr)</span></td>
                  <td className="px-4 py-3">{r.status === 'TRIALING' ? `Trial ends ${formatDate(r.trialEndsAt)}` : r.subscription?.periodEnd ? `Renews ${formatDate(r.subscription.periodEnd)}` : '—'}</td>
                  <td className="px-4 py-3 tabular-nums">{r.dataRetentionDays}d</td>
                </motion.tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="px-4 pb-3"><Pagination page={pagination.page} pages={pagination.pages} onPage={setPage} /></div>
      </GlassCard>

      <Flyout open={Boolean(selected)} onClose={close} title={selectedRow ? (selectedRow.displayName || selectedRow.name) : 'Clinic details'} subtitle={selectedRow ? `${selectedRow.slug} · ${selectedRow.planName} plan` : undefined}>
        {selected && <ClinicDetail id={selected} isOwner={isOwner} onChanged={load} />}
      </Flyout>
    </div>
  );
};

export default PlatformClinics;
