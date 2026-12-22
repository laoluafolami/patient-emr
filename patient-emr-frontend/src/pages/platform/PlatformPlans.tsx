import React, { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { platformService, formatMoney, apiErrorMessage, Currency } from '../../services/saasService';
import { useAuth } from '../../context/AuthContext';
import { buttonGhost, buttonPrimary, ErrorNote, Field, GlassCard, inputCls, Skeleton } from '../../components/platform/ui';

const FEATURE_LABELS: Record<string, string> = {
  core: 'Registration & consultations', frontdesk: 'Front desk & check-in', scheduling: 'Appointments & scheduling',
  notifications: 'Notifications', lab: 'Laboratory', pharmacy: 'Pharmacy & dispensary', accounts: 'Accounts & finance',
  hmoClaims: 'HMO claims', fhir: 'FHIR interoperability', multiBranch: 'Multi-branch', prioritySupport: 'Priority support',
};

/** Minor units → major for an input box, and back (accepts decimals like 15000.50). */
const toMajor = (minor: number) => (minor / 100).toString();
const toMinor = (major: string) => Math.round(Number(major || 0) * 100);

const PlanCard: React.FC<{ plan: any; isOwner: boolean; index: number; onSaved: () => void }> = ({ plan, isOwner, index, onSaved }) => {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const begin = () => {
    setForm({
      name: plan.name, tagline: plan.tagline ?? '', description: plan.description ?? '',
      monthlyNgn: toMajor(plan.monthlyPriceNgn), yearlyNgn: toMajor(plan.yearlyPriceNgn), monthlyUsd: toMajor(plan.monthlyPriceUsd), yearlyUsd: toMajor(plan.yearlyPriceUsd),
      maxDoctors: plan.maxDoctors ?? '', maxStaff: plan.maxStaff ?? '', maxPatients: plan.maxPatients ?? '',
      isActive: plan.isActive, isPublic: plan.isPublic, features: [...(plan.features ?? [])] as string[],
    });
    setError(null); setNotice(null); setOpen(true);
  };

  const save = async () => {
    setBusy(true); setError(null); setNotice(null);
    try {
      const payload: Record<string, unknown> = {
        name: form.name, tagline: form.tagline, description: form.description,
        monthlyPriceNgn: toMinor(form.monthlyNgn), yearlyPriceNgn: toMinor(form.yearlyNgn), monthlyPriceUsd: toMinor(form.monthlyUsd), yearlyPriceUsd: toMinor(form.yearlyUsd),
        maxDoctors: form.maxDoctors === '' ? null : Number(form.maxDoctors), maxStaff: form.maxStaff === '' ? null : Number(form.maxStaff), maxPatients: form.maxPatients === '' ? null : Number(form.maxPatients),
        isActive: form.isActive, isPublic: form.isPublic, features: form.features,
      };
      await platformService.updatePlan(plan.id, payload);
      setNotice('Plan saved.'); onSaved();
    } catch (e) { setError(apiErrorMessage(e, 'Could not save the plan.')); } finally { setBusy(false); }
  };

  const toggleFeature = (key: string) => setForm((f: any) => ({ ...f, features: f.features.includes(key) ? f.features.filter((x: string) => x !== key) : [...f.features, key] }));
  const limitLabel = (n: number | null) => (n === null ? 'Unlimited' : n.toLocaleString());

  return (
    <GlassCard delay={index * 0.06} className="p-5 flex flex-col">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-lg font-black">{plan.name}</h3>
            <span className="rounded-full bg-slate-100 dark:bg-white/10 px-2 py-0.5 text-[10px] font-bold tracking-wider text-slate-500">{plan.code}</span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">{plan.tagline || '—'}</p>
        </div>
        <div className="flex flex-col items-end gap-1">
          {!plan.isActive && <span className="rounded-full bg-slate-200 dark:bg-white/10 px-2 py-0.5 text-[10px] font-bold text-slate-500">HIDDEN</span>}
          {plan.isActive && !plan.isPublic && <span className="rounded-full bg-amber-100 dark:bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">PRIVATE</span>}
          <span className="text-[11px] text-slate-500">{plan.subscribers} clinic{plan.subscribers === 1 ? '' : 's'}</span>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-2 text-sm">
        {(['NGN', 'USD'] as Currency[]).map((c) => (
          <div key={c} className="rounded-xl bg-slate-50 dark:bg-white/[0.04] p-3">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">{c}</p>
            <p className="mt-1 text-base font-black tabular-nums">{formatMoney(c === 'NGN' ? plan.monthlyPriceNgn : plan.monthlyPriceUsd, c)}<span className="text-[11px] font-medium text-slate-500">/mo</span></p>
            <p className="text-[11px] text-slate-500 tabular-nums">{formatMoney(c === 'NGN' ? plan.yearlyPriceNgn : plan.yearlyPriceUsd, c)}/yr</p>
          </div>
        ))}
      </div>

      <dl className="mt-4 grid grid-cols-3 gap-2 text-center text-xs">
        {[['Doctors', plan.maxDoctors], ['Staff', plan.maxStaff], ['Patients', plan.maxPatients]].map(([l, v]) => (
          <div key={l as string} className="rounded-lg border border-slate-100 dark:border-white/5 py-2"><dt className="text-slate-500">{l}</dt><dd className="font-bold mt-0.5">{limitLabel(v as number | null)}</dd></div>
        ))}
      </dl>

      <div className="mt-4 flex flex-wrap gap-1.5">
        {(plan.features ?? []).map((f: string) => <span key={f} className="rounded-full bg-lime-100 dark:bg-lime-400/15 px-2 py-0.5 text-[11px] font-semibold text-lime-800 dark:text-lime-300">{FEATURE_LABELS[f] ?? f}</span>)}
      </div>

      {isOwner && (
        <div className="mt-5 pt-4 border-t border-slate-100 dark:border-white/10">
          <button className={buttonGhost + ' w-full'} onClick={() => (open ? setOpen(false) : begin())}>{open ? 'Close editor' : 'Edit plan & pricing'}</button>
          <AnimatePresence initial={false}>
            {open && form && (
              <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }} className="overflow-hidden">
                <div className="pt-4 space-y-3">
                  {error && <ErrorNote message={error} />}
                  {notice && <p className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">{notice}</p>}
                  <Field label="Plan name"><input className={inputCls} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
                  <Field label="Tagline"><input className={inputCls} value={form.tagline} onChange={(e) => setForm({ ...form, tagline: e.target.value })} /></Field>
                  <Field label="Description"><textarea className={inputCls} rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
                  <p className="text-[11px] uppercase tracking-wider font-bold text-slate-500 pt-1">Prices (in Naira / dollars)</p>
                  <div className="grid grid-cols-2 gap-2">
                    <Field label="Monthly ₦"><input type="number" min={0} step="0.01" className={inputCls} value={form.monthlyNgn} onChange={(e) => setForm({ ...form, monthlyNgn: e.target.value })} /></Field>
                    <Field label="Yearly ₦"><input type="number" min={0} step="0.01" className={inputCls} value={form.yearlyNgn} onChange={(e) => setForm({ ...form, yearlyNgn: e.target.value })} /></Field>
                    <Field label="Monthly $"><input type="number" min={0} step="0.01" className={inputCls} value={form.monthlyUsd} onChange={(e) => setForm({ ...form, monthlyUsd: e.target.value })} /></Field>
                    <Field label="Yearly $"><input type="number" min={0} step="0.01" className={inputCls} value={form.yearlyUsd} onChange={(e) => setForm({ ...form, yearlyUsd: e.target.value })} /></Field>
                  </div>
                  <p className="text-[11px] uppercase tracking-wider font-bold text-slate-500 pt-1">Limits (leave blank for unlimited)</p>
                  <div className="grid grid-cols-3 gap-2">
                    <Field label="Doctors"><input type="number" min={0} className={inputCls} value={form.maxDoctors} onChange={(e) => setForm({ ...form, maxDoctors: e.target.value })} /></Field>
                    <Field label="Staff"><input type="number" min={0} className={inputCls} value={form.maxStaff} onChange={(e) => setForm({ ...form, maxStaff: e.target.value })} /></Field>
                    <Field label="Patients"><input type="number" min={0} className={inputCls} value={form.maxPatients} onChange={(e) => setForm({ ...form, maxPatients: e.target.value })} /></Field>
                  </div>
                  <p className="text-[11px] uppercase tracking-wider font-bold text-slate-500 pt-1">Features</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {Object.entries(FEATURE_LABELS).map(([key, label]) => (
                      <label key={key} className="flex items-center gap-2 text-xs cursor-pointer select-none">
                        <input type="checkbox" className="accent-lime-500 h-4 w-4" checked={form.features.includes(key)} onChange={() => toggleFeature(key)} />
                        {label}
                      </label>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-4 pt-1 text-xs">
                    <label className="flex items-center gap-2"><input type="checkbox" className="accent-lime-500 h-4 w-4" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} />Available for assignment</label>
                    <label className="flex items-center gap-2"><input type="checkbox" className="accent-lime-500 h-4 w-4" checked={form.isPublic} onChange={(e) => setForm({ ...form, isPublic: e.target.checked })} />Shown on pricing page</label>
                  </div>
                  <button disabled={busy} className={buttonPrimary + ' w-full'} onClick={save}>{busy ? 'Saving…' : 'Save plan'}</button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}
    </GlassCard>
  );
};

export const PlatformPlans: React.FC = () => {
  const { user } = useAuth();
  const isOwner = user?.role === 'PLATFORM_OWNER';
  const [plans, setPlans] = useState<any[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    platformService.plans().then(setPlans).catch((e) => setError(apiErrorMessage(e, 'Could not load plans.')));
  }, []);
  useEffect(() => { load(); }, [load]);

  return (
    <div className="space-y-4">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-lime-600 dark:text-lime-400">Plans</p>
        <h1 className="text-2xl font-black tracking-tight mt-1">Pricing, limits & features</h1>
        <p className="text-sm text-slate-500 mt-0.5">{isOwner ? 'Changes apply to new checkouts and limit checks immediately.' : 'Read-only — only the platform owner can change plans.'}</p>
      </div>
      {error && <ErrorNote message={error} onRetry={load} />}
      {!plans && !error && <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-96" />)}</div>}
      {plans && (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3 items-start">
          {plans.map((p, i) => <PlanCard key={p.id} plan={p} isOwner={isOwner} index={i} onSaved={load} />)}
        </div>
      )}
    </div>
  );
};

export default PlatformPlans;
