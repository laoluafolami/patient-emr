import React, { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { platformService, formatMoney, formatDate, formatDateTime, apiErrorMessage, Currency, Cycle } from '../../services/saasService';
import { useAuth } from '../../context/AuthContext';
import { buttonGhost, buttonPrimary, CountUp, ErrorNote, Field, Flyout, GlassCard, inputCls, Pagination, Skeleton, StatusPill } from '../../components/platform/ui';

type Tab = 'payments' | 'renewals' | 'webhooks';

export const PlatformBilling: React.FC = () => {
  const { user } = useAuth();
  const isOwner = user?.role === 'PLATFORM_OWNER';
  const [summary, setSummary] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('payments');

  const loadSummary = useCallback(() => {
    setError(null);
    platformService.billingSummary().then(setSummary).catch((e) => setError(apiErrorMessage(e, 'Could not load billing summary.')));
  }, []);
  useEffect(() => { loadSummary(); }, [loadSummary]);

  if (error && !summary) return <ErrorNote message={error} onRetry={loadSummary} />;
  if (!summary) return <div className="space-y-4"><Skeleton className="h-10 w-64" /><div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-28" />)}</div><Skeleton className="h-72" /></div>;

  return (
    <div className="space-y-5">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-lime-600 dark:text-lime-400">Billing</p>
        <h1 className="text-2xl font-black tracking-tight mt-1">Subscription revenue & payments</h1>
        <p className="text-sm text-slate-500 mt-0.5">Card payments via Paystack, manual bank-transfer entries and webhook deliveries.</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { l: 'Collected all time (₦)', v: summary.collected.ngn / 100, accent: '#84cc16', hint: `+ ${formatMoney(summary.collected.usd, 'USD')} in USD`, prefix: '₦' },
          { l: 'Collected this month (₦)', v: summary.collected.thisMonthNgn / 100, accent: '#0ea5e9', hint: `+ ${formatMoney(summary.collected.thisMonthUsd, 'USD')} in USD`, prefix: '₦' },
          { l: 'MRR (₦ combined)', v: summary.mrr.combinedNgn / 100, accent: '#f59e0b', hint: `ARR ₦${(summary.mrr.arrCombinedNgn / 100).toLocaleString(undefined, { maximumFractionDigits: 0 })} · $1 = ₦${summary.usdRateNgn}`, prefix: '₦' },
          { l: 'Active subscriptions', v: summary.activeSubscriptions, accent: '#a855f7', hint: `${summary.failedPayments} failed · ${summary.pendingPayments} pending`, prefix: '' },
        ].map((s, i) => (
          <motion.div key={s.l} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }}>
            <GlassCard className="p-5 overflow-hidden">
              <div className="absolute -right-6 -top-6 h-24 w-24 rounded-full opacity-20 blur-2xl" style={{ background: s.accent }} />
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">{s.l}</p>
              <p className="mt-2 text-2xl font-black tabular-nums">{s.prefix}<CountUp value={s.v} /></p>
              <p className="mt-1.5 text-xs text-slate-500">{s.hint}</p>
            </GlassCard>
          </motion.div>
        ))}
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900 p-1 text-sm font-semibold">
          {([['payments', 'Payments'], ['renewals', 'Upcoming renewals'], ['webhooks', 'Webhook log']] as [Tab, string][]).map(([k, l]) => (
            <button key={k} onClick={() => setTab(k)} className={`relative rounded-lg px-4 py-1.5 transition ${tab === k ? 'text-slate-950' : 'text-slate-500 hover:text-slate-800 dark:hover:text-white'}`}>
              {tab === k && <motion.span layoutId="billing-tab" className="absolute inset-0 rounded-lg bg-lime-300" transition={{ type: 'spring', stiffness: 420, damping: 32 }} />}
              <span className="relative">{l}{k === 'renewals' && summary.upcomingRenewals.length > 0 ? ` (${summary.upcomingRenewals.length})` : ''}</span>
            </button>
          ))}
        </div>
        {isOwner && <ManualPaymentButton onDone={loadSummary} />}
      </div>

      <AnimatePresence mode="wait">
        <motion.div key={tab} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.22 }}>
          {tab === 'payments' && <PaymentsTable />}
          {tab === 'renewals' && <RenewalsTable rows={summary.upcomingRenewals} />}
          {tab === 'webhooks' && <WebhookLog />}
        </motion.div>
      </AnimatePresence>
    </div>
  );
};

/* ── Payments ─────────────────────────────────────────────────────────── */

const PaymentsTable: React.FC = () => {
  const [rows, setRows] = useState<any[]>([]);
  const [pagination, setPagination] = useState({ page: 1, pages: 1, total: 0 });
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { const t = window.setTimeout(() => { setDebounced(search); setPage(1); }, 300); return () => window.clearTimeout(t); }, [search]);
  const load = useCallback(() => {
    setLoading(true); setError(null);
    platformService.payments({ page, limit: 15, ...(status ? { status } : {}), ...(debounced ? { search: debounced } : {}) })
      .then((r) => { setRows(r.rows); setPagination(r.pagination); }).catch((e) => setError(apiErrorMessage(e, 'Could not load payments.'))).finally(() => setLoading(false));
  }, [page, status, debounced]);
  useEffect(() => { load(); }, [load]);

  return (
    <GlassCard className="overflow-hidden">
      <div className="grid gap-2 sm:grid-cols-[1fr_auto] p-3 border-b border-slate-100 dark:border-white/10">
        <input className={inputCls} placeholder="Search reference, receipt or clinic" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select className={`${inputCls} sm:w-40`} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
          <option value="">All statuses</option><option value="SUCCESS">Success</option><option value="PENDING">Pending</option><option value="FAILED">Failed</option>
        </select>
      </div>
      {error && <div className="p-3"><ErrorNote message={error} onRetry={load} /></div>}
      <div className="overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead className="text-left text-[11px] uppercase tracking-wider text-slate-500 border-b border-slate-100 dark:border-white/10">
            <tr>{['Date', 'Clinic', 'Plan', 'Provider', 'Reference', 'Amount', 'Status'].map((h) => <th key={h} className="px-4 py-3 font-semibold">{h}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-white/5">
            {loading && rows.length === 0 && [0, 1, 2].map((i) => <tr key={i}><td colSpan={7} className="px-4 py-4"><div className="h-5 animate-pulse rounded bg-slate-100 dark:bg-white/5" /></td></tr>)}
            {!loading && rows.length === 0 && <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-500">No payments found.</td></tr>}
            {rows.map((p, i) => (
              <motion.tr key={p.id} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: i * 0.02 }}>
                <td className="px-4 py-3 whitespace-nowrap text-slate-500">{formatDateTime(p.paidAt ?? p.createdAt)}</td>
                <td className="px-4 py-3 font-medium">{p.organisation?.displayName || p.organisation?.name || '—'}</td>
                <td className="px-4 py-3 text-slate-500">{p.subscription ? `${p.subscription.planCode} · ${p.subscription.cycle.toLowerCase()}` : '—'}</td>
                <td className="px-4 py-3 text-slate-500 capitalize">{p.provider.toLowerCase()}{p.channel ? ` · ${p.channel}` : ''}</td>
                <td className="px-4 py-3 font-mono text-[11px] text-slate-500">{p.reference}</td>
                <td className="px-4 py-3 font-bold tabular-nums whitespace-nowrap">{formatMoney(p.amount, p.currency)}</td>
                <td className="px-4 py-3"><StatusPill status={p.status} /></td>
              </motion.tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="px-4 pb-3"><Pagination page={pagination.page} pages={pagination.pages} onPage={setPage} /></div>
    </GlassCard>
  );
};

/* ── Renewals ─────────────────────────────────────────────────────────── */

const RenewalsTable: React.FC<{ rows: any[] }> = ({ rows }) => (
  <GlassCard className="p-5">
    <h2 className="font-bold">Renewals due in the next 14 days</h2>
    <p className="text-xs text-slate-500 mt-0.5 mb-4">Active subscriptions whose card on file will be charged automatically, or that need a manual follow-up.</p>
    {rows.length === 0 ? <p className="text-sm text-slate-500 py-8 text-center">Nothing renews in the next 14 days.</p> : (
      <ul className="space-y-2">
        {rows.map((r, i) => (
          <motion.li key={r.organisationId} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.04 }}
            className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-100 dark:border-white/5 px-4 py-3">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-lime-100 dark:bg-lime-400/15 text-sm font-black text-lime-700 dark:text-lime-300">{r.name?.[0]?.toUpperCase()}</span>
            <div className="min-w-0 flex-1"><p className="font-semibold truncate">{r.name}</p><p className="text-[11px] text-slate-500">{r.planCode} · {r.cycle.toLowerCase()} · renews {formatDate(r.periodEnd)}</p></div>
            <span className="font-bold tabular-nums">{formatMoney(r.amount, r.currency)}</span>
          </motion.li>
        ))}
      </ul>
    )}
  </GlassCard>
);

/* ── Webhooks ─────────────────────────────────────────────────────────── */

const WebhookLog: React.FC = () => {
  const [rows, setRows] = useState<any[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => { setError(null); platformService.webhooks(50).then(setRows).catch((e) => setError(apiErrorMessage(e, 'Could not load webhooks.'))); }, []);
  useEffect(() => { load(); }, [load]);
  if (error) return <ErrorNote message={error} onRetry={load} />;
  if (!rows) return <Skeleton className="h-64" />;
  return (
    <GlassCard className="overflow-hidden">
      <div className="overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead className="text-left text-[11px] uppercase tracking-wider text-slate-500 border-b border-slate-100 dark:border-white/10">
            <tr>{['Received', 'Event', 'Event ID', 'Status', 'Note'].map((h) => <th key={h} className="px-4 py-3 font-semibold">{h}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-white/5">
            {rows.length === 0 && <tr><td colSpan={5} className="px-4 py-10 text-center text-slate-500">No Paystack webhooks received yet.</td></tr>}
            {rows.map((w, i) => (
              <motion.tr key={w.id} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: i * 0.02 }}>
                <td className="px-4 py-3 whitespace-nowrap text-slate-500">{formatDateTime(w.createdAt)}</td>
                <td className="px-4 py-3 font-medium capitalize">{(w.eventType || '—').replace(/_/g, ' ').replace(/\./g, ' · ')}</td>
                <td className="px-4 py-3 font-mono text-[11px] text-slate-500">{w.eventId || '—'}</td>
                <td className="px-4 py-3"><StatusPill status={w.status === 'PROCESSED' ? 'SUCCESS' : w.status === 'FAILED' ? 'FAILED' : w.status === 'IGNORED' ? 'INACTIVE' : 'PENDING'} /></td>
                <td className="px-4 py-3 text-xs text-slate-500 max-w-xs truncate">{w.error || (w.processedAt ? `Processed ${formatDateTime(w.processedAt)}` : '—')}</td>
              </motion.tr>
            ))}
          </tbody>
        </table>
      </div>
    </GlassCard>
  );
};

/* ── Manual payment fly-out ───────────────────────────────────────────── */

const ManualPaymentButton: React.FC<{ onDone: () => void }> = ({ onDone }) => {
  const [open, setOpen] = useState(false);
  const [clinics, setClinics] = useState<any[]>([]);
  const [plans, setPlans] = useState<any[]>([]);
  const [form, setForm] = useState({ organisationId: '', planCode: 'GROWTH', cycle: 'MONTHLY' as Cycle, currency: 'NGN' as Currency, amount: '', notes: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const openFlyout = () => {
    setOpen(true); setError(null); setDone(null);
    if (clinics.length === 0) platformService.clinics({ limit: 100 }).then((r) => setClinics(r.rows)).catch((e) => setError(apiErrorMessage(e)));
    if (plans.length === 0) platformService.plans().then(setPlans).catch(() => undefined);
  };

  const suggested = (planCode: string, cycle: Cycle, currency: Currency) => {
    const p = plans.find((x) => x.code === planCode);
    if (!p) return '';
    const minor = currency === 'NGN' ? (cycle === 'YEARLY' ? p.yearlyPriceNgn : p.monthlyPriceNgn) : (cycle === 'YEARLY' ? p.yearlyPriceUsd : p.monthlyPriceUsd);
    return minor ? (minor / 100).toString() : '';
  };

  const pick = (patch: Partial<typeof form>) => {
    const next = { ...form, ...patch };
    if (patch.planCode || patch.cycle || patch.currency) next.amount = suggested(next.planCode, next.cycle, next.currency);
    setForm(next);
  };

  const submit = async () => {
    setBusy(true); setError(null);
    try {
      const payment = await platformService.manualPayment({ ...form, amount: Math.round(Number(form.amount || 0) * 100), notes: form.notes || undefined });
      setDone(`Payment ${payment.reference} recorded${payment.status === 'SUCCESS' ? ' and the plan is active' : ` (status: ${payment.status})`}.`);
      onDone();
    } catch (e) { setError(apiErrorMessage(e, 'Could not record the payment.')); } finally { setBusy(false); }
  };

  return (
    <>
      <button className={buttonPrimary} onClick={openFlyout}><span className="text-lg leading-none">+</span> Record manual payment</button>
      <Flyout open={open} onClose={() => setOpen(false)} title="Record a manual payment" subtitle="Bank transfer or cash received offline — activates the plan immediately" width="max-w-lg">
        <div className="space-y-4">
          {error && <ErrorNote message={error} />}
          {done && <div className="rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300">{done}</div>}
          <Field label="Clinic">
            <select className={inputCls} value={form.organisationId} onChange={(e) => pick({ organisationId: e.target.value })}>
              <option value="">Choose a clinic…</option>
              {clinics.map((c) => <option key={c.id} value={c.id}>{c.displayName || c.name} ({c.status})</option>)}
            </select>
          </Field>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Plan"><select className={inputCls} value={form.planCode} onChange={(e) => pick({ planCode: e.target.value })}>{plans.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}</select></Field>
            <Field label="Cycle"><select className={inputCls} value={form.cycle} onChange={(e) => pick({ cycle: e.target.value as Cycle })}><option value="MONTHLY">Monthly</option><option value="YEARLY">Yearly</option></select></Field>
            <Field label="Currency"><select className={inputCls} value={form.currency} onChange={(e) => pick({ currency: e.target.value as Currency })}><option value="NGN">NGN</option><option value="USD">USD</option></select></Field>
          </div>
          <Field label={`Amount (${form.currency})`} hint="Pre-filled from the plan price; adjust to the amount actually received.">
            <input type="number" min={0} step="0.01" className={inputCls} value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
          </Field>
          <Field label="Memo (optional)"><input className={inputCls} placeholder="e.g. Zenith Bank transfer 18 Dec" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
          <button disabled={busy || !form.organisationId || !form.amount} className={buttonPrimary + ' w-full'} onClick={submit}>{busy ? 'Recording…' : 'Record payment & activate plan'}</button>
          <button className={buttonGhost + ' w-full'} onClick={() => setOpen(false)}>Close</button>
        </div>
      </Flyout>
    </>
  );
};

export default PlatformBilling;
