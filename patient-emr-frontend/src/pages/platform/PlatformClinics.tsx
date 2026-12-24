import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { platformService, formatMoney, formatDate, formatDateTime, apiErrorMessage, Currency } from '../../services/saasService';
import { useAuth } from '../../context/AuthContext';
import { buttonGhost, buttonPrimary, ErrorNote, Field, Flyout, GlassCard, inputCls, Pagination, Skeleton, StatusPill } from '../../components/platform/ui';
import { ConfirmActionModal } from '../../components/ConfirmActionModal';

const retentionOptions = [30, 60, 90];

const LockIcon = () => (
  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" /></svg>
);

/**
 * Owner-only confirmation for resetting a locked-out clinic admin's MFA. Rendered in a portal
 * on document.body so it sits above the fly-out (whose slide animation would otherwise trap a
 * fixed-position child inside the drawer).
 */
const ResetMfaDialog: React.FC<{
  clinicId: string;
  clinicName: string;
  target: any | null;
  onClose: () => void;
  onDone: (message: string, previewUrl: string | null) => void;
}> = ({ clinicId, clinicName, target, onClose, onDone }) => {
  const [password, setPassword] = useState('');
  const [reveal, setReveal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { if (target) { setPassword(''); setReveal(false); setError(null); setBusy(false); } }, [target]);

  // Capture phase so Escape closes only this dialog and not the fly-out underneath.
  useEffect(() => {
    if (!target) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      if (!busy) onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [target, busy, onClose]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!target || busy) return;
    if (!password) { setError('Enter your password to confirm this reset.'); return; }
    setBusy(true); setError(null);
    try {
      const res = await platformService.resetAdminMfa(clinicId, target.id, password);
      onDone(res.message, res.emailPreviewUrl);
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not reset two-factor authentication.'));
    } finally {
      setBusy(false);
    }
  };

  if (!target || typeof document === 'undefined') return null;
  const name = `${target.firstName} ${target.lastName}`;
  const noCodes = (target.recoveryCodesRemaining ?? 0) === 0;

  return createPortal(
        <motion.div className="fixed inset-0 z-[80] flex items-center justify-center p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
          <motion.div className="absolute inset-0 bg-slate-950/55 backdrop-blur-sm" onClick={() => { if (!busy) onClose(); }} />
          <motion.form
            onSubmit={submit} role="dialog" aria-modal="true" aria-labelledby="reset-mfa-title"
            className="relative w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-white/10 dark:bg-slate-900"
            initial={{ opacity: 0, y: 20, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 12, scale: 0.97 }}
            transition={{ type: 'spring', stiffness: 380, damping: 30 }}
          >
            <div className="relative h-1.5 w-full bg-gradient-to-r from-rose-500 via-amber-400 to-rose-500" />
            <div className="p-6">
              <div className="flex items-start gap-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-rose-100 text-rose-600 dark:bg-rose-500/15 dark:text-rose-300">
                  <LockIcon />
                </span>
                <div className="min-w-0">
                  <h2 id="reset-mfa-title" className="text-base font-black tracking-tight text-slate-900 dark:text-white">Reset two-factor authentication</h2>
                  <p className="mt-0.5 text-xs text-slate-500">for {name} · {clinicName}</p>
                </div>
              </div>

              <p className="mt-4 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                Their current authenticator and every recovery code will stop working, and they will be signed out of all devices. We&apos;ll email {target.email} to let them know they need to set up a new authenticator.
              </p>

              {noCodes && (
                <motion.p initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
                  This account has no recovery codes left — resetting is the only way for them to sign in again.
                </motion.p>
              )}

              <div className="mt-4">
                <Field label="Confirm with your own password">
                  <div className="relative">
                    <input
                      autoFocus type={reveal ? 'text' : 'password'} autoComplete="current-password" className={`${inputCls} pr-16`}
                      placeholder="Your platform owner password" value={password} onChange={(e) => setPassword(e.target.value)}
                      disabled={busy} aria-invalid={Boolean(error)} aria-describedby={error ? 'reset-mfa-error' : undefined}
                    />
                    <button type="button" tabIndex={-1} onClick={() => setReveal((v) => !v)} className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-white">
                      {reveal ? 'Hide' : 'Show'}
                    </button>
                  </div>
                </Field>
              </div>

              {error && (
                <motion.div id="reset-mfa-error" role="alert" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
                  {error}
                </motion.div>
              )}

              <div className="mt-5 flex justify-end gap-2">
                <button type="button" className={buttonGhost} disabled={busy} onClick={onClose}>Cancel</button>
                <button type="submit" disabled={busy || !password} className="inline-flex items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-rose-700 disabled:opacity-50">
                  {busy ? 'Resetting…' : 'Reset MFA'}
                </button>
              </div>
            </div>
          </motion.form>
        </motion.div>,
    document.body
  );
};

const ClinicDetail: React.FC<{ id: string; isOwner: boolean; onChanged: () => void }> = ({ id, isOwner, onChanged }) => {
  const [detail, setDetail] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [days, setDays] = useState('7');
  const [planCode, setPlanCode] = useState('');
  const [cycle, setCycle] = useState<'MONTHLY' | 'YEARLY'>('MONTHLY');
  const [mfaTarget, setMfaTarget] = useState<any | null>(null);
  const [confirm, setConfirm] = useState<'suspend' | 'plan' | null>(null);
  const noticeRef = useRef<HTMLDivElement>(null);

  // The fly-out scrolls; bring the confirmation back into view after an action taken further down.
  useEffect(() => { if (notice) noticeRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, [notice]);

  const load = useCallback(() => {
    setError(null);
    platformService.clinic(id).then((d) => { setDetail(d); setPlanCode((cur) => cur || d.clinic.plan); }).catch((e) => setError(apiErrorMessage(e, 'Could not load this clinic.')));
  }, [id]);
  useEffect(() => { setDetail(null); setNotice(null); setActionError(null); load(); }, [load]);

  const run = async (key: string, fn: () => Promise<unknown>, success: string, rethrow = false) => {
    setBusy(key); setActionError(null); setNotice(null);
    try {
      await fn();
      setNotice(success);
      onChanged();
      load();
    } catch (e) {
      setActionError(apiErrorMessage(e));
      if (rethrow) throw e;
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
      {notice && <motion.div ref={noticeRef} initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} className="rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 px-4 py-2.5 text-sm text-emerald-700 dark:text-emerald-300">{notice}</motion.div>}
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
              <button type="button" disabled={busy !== null} className="inline-flex items-center rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50" onClick={() => setConfirm('suspend')}>{busy === 'suspend' ? 'Suspending…' : 'Suspend clinic'}</button>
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
            <button type="button" disabled={busy !== null} className={buttonGhost} onClick={() => setConfirm('plan')}>{busy === 'plan' ? 'Updating…' : 'Apply plan'}</button>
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
              {u.role === 'ADMIN' && (u.mfaEnabled ? (
                <span
                  title={u.recoveryCodesRemaining === 0 ? 'Recovery codes exhausted — this admin cannot sign in on their own' : `${u.recoveryCodesRemaining} recovery code${u.recoveryCodesRemaining === 1 ? '' : 's'} remaining`}
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${u.recoveryCodesRemaining === 0 ? 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300' : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'}`}
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-current" />2FA{u.recoveryCodesRemaining === 0 ? ' · no codes' : ''}
                </span>
              ) : (
                <span className="inline-flex items-center rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-slate-600 dark:bg-white/10 dark:text-slate-300">No 2FA</span>
              ))}
              {isOwner && u.role === 'ADMIN' && (
                <button
                  type="button"
                  disabled={!u.mfaEnabled || busy !== null}
                  title={u.mfaEnabled ? "Reset this admin's two-factor authentication (lost or damaged phone)" : 'Two-factor authentication is not set up for this account'}
                  onClick={() => setMfaTarget(u)}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2 py-1 text-[11px] font-semibold text-rose-600 transition hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-rose-500/30 dark:text-rose-300 dark:hover:bg-rose-500/10"
                >
                  <LockIcon />Reset MFA
                </button>
              )}
            </div>
          ))}
        </div>
        {isOwner && <p className="mt-2 text-[11px] text-slate-500">Phone lost or damaged? <span className="font-semibold">Reset MFA</span> turns two-factor off for that clinic admin, signs them out everywhere and emails them — you&apos;ll be asked for your own password.</p>}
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

      <ConfirmActionModal
        open={confirm === 'suspend'}
        tone="warning"
        title="Suspend this clinic?"
        subject={`${clinic.displayName || clinic.name} · ${clinic.slug}.medicore.health`}
        description="Everyone at this clinic is locked out until you reactivate it. No records are deleted."
        consequences={[
          'All clinic users are signed out and cannot sign back in.',
          'Patient records, billing history and settings stay intact.',
          'You can reactivate the clinic at any time from this panel.',
        ]}
        reason={{ label: 'Reason for suspending', placeholder: 'e.g. Non-payment after grace period', maxLength: 200 }}
        confirmLabel="Suspend clinic"
        busyLabel="Suspending…"
        cancelLabel="Keep clinic active"
        errorFallback="Could not suspend this clinic."
        onClose={() => setConfirm(null)}
        onConfirm={async (why) => {
          await run('suspend', () => platformService.suspend(id, why || 'Suspended by platform administrator'), 'Clinic suspended.', true);
          setConfirm(null);
        }}
      />

      <ConfirmActionModal
        open={confirm === 'plan'}
        tone="warning"
        title="Change this clinic's plan?"
        subject={`${clinic.displayName || clinic.name} · ${detail.plan?.name ?? planCode} · ${cycle === 'YEARLY' ? 'Yearly' : 'Monthly'} billing`}
        description="The subscription is replaced straight away with the selected plan and cycle."
        consequences={[
          'A new billing period starts today; the current period end is discarded.',
          'The amount due is recalculated from the plan price for the chosen cycle.',
          'Clinic staff keep working and are not signed out.',
        ]}
        confirmLabel="Apply plan"
        busyLabel="Updating…"
        cancelLabel="Keep current plan"
        errorFallback="Could not change this clinic's plan."
        onClose={() => setConfirm(null)}
        onConfirm={async () => {
          await run('plan', () => platformService.changePlan(id, planCode, cycle, (clinic.currency as Currency) || 'NGN'), 'Plan updated.', true);
          setConfirm(null);
        }}
      />

      <ResetMfaDialog
        clinicId={id}
        clinicName={clinic.displayName || clinic.name}
        target={mfaTarget}
        onClose={() => setMfaTarget(null)}
        onDone={(message, previewUrl) => {
          setMfaTarget(null);
          setActionError(null);
          setNotice(previewUrl ? `${message} Test inbox: ${previewUrl}` : message);
          onChanged();
          load();
        }}
      />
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
