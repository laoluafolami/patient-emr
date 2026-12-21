import React, { useCallback, useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { platformService, apiErrorMessage, Currency } from '../../services/saasService';
import { useAuth } from '../../context/AuthContext';
import { buttonPrimary, ErrorNote, Field, GlassCard, inputCls, Skeleton } from '../../components/platform/ui';

export const PlatformSettings: React.FC = () => {
  const { user } = useAuth();
  const isOwner = user?.role === 'PLATFORM_OWNER';
  const [settings, setSettings] = useState<any>(null);
  const [form, setForm] = useState({ trialDays: '30', graceDays: '7', defaultCurrency: 'NGN' as Currency, supportEmail: '', platformName: '', usdRateNgn: '', retention: [30] as number[] });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    platformService.settings().then(({ settings: s, retentionOptions }) => {
      setSettings(s);
      setForm({
        trialDays: String(s.trialDays), graceDays: String(s.graceDays), defaultCurrency: s.defaultCurrency || 'NGN',
        supportEmail: s.supportEmail ?? '', platformName: s.platformName ?? '', usdRateNgn: String(s.usdRateNgn ?? ''),
        retention: Array.isArray(retentionOptions) && retentionOptions.length ? retentionOptions : [30],
      });
    }).catch((e) => setError(apiErrorMessage(e, 'Could not load settings.')));
  }, []);
  useEffect(() => { load(); }, [load]);

  const toggleRetention = (d: number) => setForm((f) => {
    const has = f.retention.includes(d);
    const next = has ? f.retention.filter((x) => x !== d) : [...f.retention, d].sort((a, b) => a - b);
    return next.length === 0 ? f : { ...f, retention: next };
  });

  const save = async () => {
    setBusy(true); setError(null); setNotice(null);
    try {
      const { settings: saved } = await platformService.updateSettings({
        trialDays: Number(form.trialDays), graceDays: Number(form.graceDays), defaultCurrency: form.defaultCurrency,
        supportEmail: form.supportEmail, platformName: form.platformName, usdRateNgn: Number(form.usdRateNgn) || undefined,
        retentionOptions: form.retention.join(','),
      });
      setSettings(saved);
      setNotice('Settings saved. New clinics use these defaults immediately.');
    } catch (e) { setError(apiErrorMessage(e, 'Could not save settings.')); } finally { setBusy(false); }
  };

  if (error && !settings) return <ErrorNote message={error} onRetry={load} />;
  if (!settings) return <div className="space-y-4"><Skeleton className="h-10 w-56" /><Skeleton className="h-96" /></div>;

  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  return (
    <div className="space-y-4">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-lime-600 dark:text-lime-400">Settings</p>
        <h1 className="text-2xl font-black tracking-tight mt-1">Platform defaults</h1>
        <p className="text-sm text-slate-500 mt-0.5">{isOwner ? 'Every change is recorded in the platform audit log.' : 'Read-only — only the platform owner can change settings.'}</p>
      </div>

      {notice && <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} className="rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300">{notice}</motion.div>}
      {error && settings && <ErrorNote message={error} />}

      <div className="grid gap-4 lg:grid-cols-2 items-start">
        <GlassCard className="p-5 space-y-4">
          <h2 className="font-bold">Billing & currency</h2>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Card payments only" hint="Paystack card checkout is the only payment channel.">
              <div className="rounded-xl border border-slate-200 dark:border-white/10 px-3 py-2 text-sm font-semibold text-emerald-700 dark:text-emerald-400">✓ Card (Paystack) — locked on</div>
            </Field>
            <Field label="Default currency for new clinics">
              <select disabled={!isOwner} className={inputCls} value={form.defaultCurrency} onChange={(e) => set({ defaultCurrency: e.target.value as Currency })}>
                <option value="NGN">Naira (₦) — clients toggle to $ at checkout</option>
                <option value="USD">US dollar ($) — clients toggle to ₦ at checkout</option>
              </select>
            </Field>
            <Field label="USD → NGN rate" hint="Used only to combine ₦ and $ revenue in MRR on the dashboard."><input disabled={!isOwner} type="number" min={1} className={inputCls} value={form.usdRateNgn} onChange={(e) => set({ usdRateNgn: e.target.value })} /></Field>
            <Field label="Support email"><input disabled={!isOwner} type="email" className={inputCls} value={form.supportEmail} onChange={(e) => set({ supportEmail: e.target.value })} /></Field>
          </div>
          <Field label="Platform name"><input disabled={!isOwner} className={inputCls} value={form.platformName} onChange={(e) => set({ platformName: e.target.value })} /></Field>
        </GlassCard>

        <GlassCard className="p-5 space-y-4">
          <h2 className="font-bold">Trial & retention</h2>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Trial length (days)" hint="Applies to clinics that start a trial from now on."><input disabled={!isOwner} type="number" min={1} max={90} className={inputCls} value={form.trialDays} onChange={(e) => set({ trialDays: e.target.value })} /></Field>
            <Field label="Grace period after expiry (days)" hint="Days a clinic keeps access while a renewal is pending."><input disabled={!isOwner} type="number" min={0} max={30} className={inputCls} value={form.graceDays} onChange={(e) => set({ graceDays: e.target.value })} /></Field>
          </div>
          <Field label="Clinic data retention options (30–90 days)" hint="Owners pick one of these per clinic. Select the choices to offer.">
            <div className="flex flex-wrap gap-2 pt-1">
              {[30, 45, 60, 75, 90].map((d) => (
                <button key={d} type="button" disabled={!isOwner} onClick={() => toggleRetention(d)}
                  className={`rounded-xl px-3.5 py-2 text-sm font-semibold border transition ${form.retention.includes(d) ? 'bg-lime-300 border-lime-300 text-slate-950 shadow-sm shadow-lime-300/40' : 'border-slate-200 dark:border-white/10 text-slate-500 hover:border-lime-300'}`}>{d} days</button>
              ))}
            </div>
          </Field>
          <p className="text-xs text-slate-500">Clinics currently set to a value you remove from this list will show it until changed.</p>
          {isOwner && (
            <button disabled={busy} className={buttonPrimary + ' w-full'} onClick={save}>{busy ? 'Saving…' : 'Save settings'}</button>
          )}
        </GlassCard>
      </div>
    </div>
  );
};

export default PlatformSettings;
