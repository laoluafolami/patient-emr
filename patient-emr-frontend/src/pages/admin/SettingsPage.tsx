import React, { useEffect, useMemo, useState } from 'react';
import { useReducedMotion } from 'framer-motion';
import { useApi } from '../../hooks/useApi';
import { SystemMonitorData, SystemSettingValues, apiMessage, organisationService, settingsService, systemService } from '../../services/emrService';
import { useToast, ToastContainer } from '../../components/Toast';
import { AnimatePresence, ErrorPanel, motion, PageLoader, PageTransition, Reveal } from '../../components/motion';
import { useAuth } from '../../context/AuthContext';
import { getClinicBrandName } from '../../utils/clinicBrand';

type NumericKey = Exclude<keyof SystemSettingValues, 'allowDoctorBillingView' | 'allowFrontDeskBillingView'>;

const FIELDS: Record<NumericKey, { label: string; hint: string; unit: string; min: number; max: number }> = {
  appointmentDuration: { label: 'Appointment Duration', hint: 'Default length of a booking and slot spacing', unit: 'min', min: 5, max: 240 },
  maxPerDay: { label: 'Max Appointments per Day', hint: 'Daily booking cap per doctor', unit: 'per day', min: 1, max: 200 },
  advanceBookingDays: { label: 'Advance Booking Window', hint: 'How far ahead patients may book', unit: 'days', min: 1, max: 365 },
  sessionTimeout: { label: 'Session Timeout', hint: 'Users are signed out after this much inactivity', unit: 'min', min: 5, max: 720 },
  maxLoginAttempts: { label: 'Max Failed Login Attempts', hint: 'Account locks for 15 minutes after this many failures', unit: 'attempts', min: 1, max: 20 },
};

const SectionCard: React.FC<{ title: string; description: string; icon: string; gradient: string; children: React.ReactNode }> = ({
  title,
  description,
  icon,
  gradient,
  children,
}) => (
  <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-6 shadow-elevation-1">
    <div className="flex items-start gap-3 mb-5">
      <div className={`w-10 h-10 rounded-xl bg-gradient-to-br ${gradient} flex items-center justify-center text-white text-lg flex-shrink-0`}>
        {icon}
      </div>
      <div>
        <h3 className="font-bold text-neutral-900 dark:text-white">{title}</h3>
        <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">{description}</p>
      </div>
    </div>
    <div className="space-y-4">{children}</div>
  </div>
);

const NumberRow: React.FC<{
  field: NumericKey;
  value: number;
  onChange: (key: NumericKey, value: number) => void;
  last?: boolean;
}> = ({ field, value, onChange, last }) => {
  const meta = FIELDS[field];
  const invalid = value < meta.min || value > meta.max;
  return (
    <>
      <div className="flex items-center justify-between gap-4">
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium text-neutral-700 dark:text-neutral-300">{meta.label}</p>
          <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">{meta.hint}</p>
          <AnimatePresence>
            {invalid && (
              <motion.p
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="text-xs font-medium text-rose-600 dark:text-rose-400 mt-1"
              >
                Enter a value between {meta.min} and {meta.max}.
              </motion.p>
            )}
          </AnimatePresence>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          <input
            type="number"
            min={meta.min}
            max={meta.max}
            value={Number.isNaN(value) ? '' : value}
            onChange={(e) => onChange(field, e.target.value === '' ? NaN : Number(e.target.value))}
            className={`w-24 px-3 py-2 rounded-xl border bg-neutral-50 dark:bg-neutral-800 text-sm text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500/40 focus:border-orange-400 transition-all text-right ${
              invalid ? 'border-rose-400 dark:border-rose-500' : 'border-neutral-200 dark:border-neutral-700'
            }`}
          />
          <span className="text-sm text-neutral-500 dark:text-neutral-400 w-16">{meta.unit}</span>
        </div>
      </div>
      {!last && <div className="border-t border-neutral-100 dark:border-neutral-800" />}
    </>
  );
};

const ToggleRow: React.FC<{
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  hint: string;
}> = ({ checked, onChange, label, hint }) => (
  <div className="flex items-center justify-between gap-4">
    <div className="flex-1 min-w-0">
      <p className="text-sm font-medium text-neutral-700 dark:text-neutral-300">{label}</p>
      <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">{hint}</p>
    </div>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative w-12 h-6 rounded-full flex-shrink-0 transition-colors duration-300 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 ${
        checked ? 'bg-emerald-500' : 'bg-neutral-300 dark:bg-neutral-700'
      }`}
    >
      <motion.span
        animate={{ x: checked ? 24 : 0 }}
        transition={{ type: 'spring', stiffness: 500, damping: 32 }}
        className="absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow-elevation-1"
      />
    </button>
  </div>
);

const formatGeneratedAt = (iso?: string): string => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

export const SettingsPage: React.FC = () => {
  const reduce = useReducedMotion();
  const toast = useToast();
  const { refreshUser } = useAuth();
  const { data, loading, error, reload } = useApi<SystemSettingValues>(() => settingsService.get(), []);
  const monitorApi = useApi<SystemMonitorData>(() => systemService.monitor(), []);
  const monitor = monitorApi.data;

  const [settings, setSettings] = useState<SystemSettingValues | null>(null);
  const [saved, setSaved] = useState<SystemSettingValues | null>(null);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');

  const [orgName, setOrgName] = useState('');
  const [savedOrgName, setSavedOrgName] = useState('');
  const [orgState, setOrgState] = useState<'idle' | 'saving' | 'saved'>('idle');

  useEffect(() => {
    let cancelled = false;
    organisationService.get()
      .then((org) => {
        if (cancelled) return;
        const brand = getClinicBrandName(org, org.name);
        setOrgName(brand);
        setSavedOrgName(brand);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const orgDirty = orgName.trim() !== savedOrgName && orgName.trim().length >= 2;
  const handleSaveOrg = async () => {
    if (!orgDirty || orgState === 'saving') return;
    setOrgState('saving');
    try {
      const clinicName = orgName.trim();
      const res = await organisationService.update({ name: clinicName, displayName: clinicName });
      const updated = getClinicBrandName(res.data.organisation, clinicName);
      setOrgName(updated);
      setSavedOrgName(updated);
      await refreshUser();
      setOrgState('saved');
      toast.success('Clinic profile updated.');
      window.setTimeout(() => setOrgState('idle'), 2500);
    } catch (err) {
      setOrgState('idle');
      toast.error(apiMessage(err, 'Failed to update the clinic profile.'));
    }
  };

  useEffect(() => {
    if (data) {
      setSettings(data);
      setSaved(data);
    }
  }, [data]);

  const isDirty = useMemo(
    () => !!settings && !!saved && JSON.stringify(settings) !== JSON.stringify(saved),
    [settings, saved],
  );

  const hasInvalid = !!settings && (Object.keys(FIELDS) as NumericKey[]).some((k) => {
    const v = settings[k];
    return !Number.isFinite(v) || v < FIELDS[k].min || v > FIELDS[k].max;
  });

  const setField = (key: NumericKey, value: number) =>
    setSettings((prev) => (prev ? { ...prev, [key]: value } : prev));

  const setDoctorBilling = (value: boolean) =>
    setSettings((prev) => (prev ? { ...prev, allowDoctorBillingView: value } : prev));

  const setFrontDeskBilling = (value: boolean) =>
    setSettings((prev) => (prev ? { ...prev, allowFrontDeskBillingView: value } : prev));

  const handleSave = async () => {
    if (!settings || !isDirty || hasInvalid || saveState === 'saving') return;
    setSaveState('saving');
    try {
      const res = await settingsService.update(settings);
      const fresh = res?.data?.settings ?? settings;
      setSettings(fresh);
      setSaved(fresh);
      setSaveState('saved');
      toast.success(res?.message || 'Settings saved successfully.');
      window.setTimeout(() => setSaveState('idle'), 2500);
      void reload();
    } catch (err) {
      setSaveState('idle');
      toast.error(apiMessage(err, 'Failed to save settings.'));
    }
  };

  const handleDiscard = () => {
    if (saved) setSettings(saved);
  };

  if (loading && !data) {
    return (
      <PageTransition>
        <PageLoader label="Loading system settings…" />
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

  if (!settings) return null;

  const metrics = monitor?.metrics ?? {};
  const systemInfo = [
    { label: 'API Status', value: monitor?.overall ?? '—' },
    { label: 'Environment', value: process.env.NODE_ENV || '—' },
    { label: 'Database', value: String(metrics.databaseVersion || '—') },
    { label: 'Node Runtime', value: String(metrics.nodeVersion || '—') },
    { label: 'Platform', value: String(metrics.platform || '—') },
    { label: 'Database Size', value: String(metrics.dbSize || '—') },
    { label: 'Last Health Check', value: formatGeneratedAt(monitor?.generatedAt) },
  ];

  return (
    <PageTransition className="space-y-6">
      {/* Header */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-orange-500 to-amber-400 p-6 text-white shadow-elevation-3">
        <motion.div
          className="absolute -top-8 -right-8 w-40 h-40 rounded-full bg-white/10 blur-2xl"
          animate={reduce ? undefined : { scale: [1, 1.15, 1], opacity: [0.7, 1, 0.7] }}
          transition={{ duration: 6, repeat: Infinity, ease: 'easeInOut' }}
        />
        <div className="relative flex items-center justify-between flex-wrap gap-4">
          <div>
            <p className="text-orange-100 text-sm font-medium mb-1">Admin Portal ⚙️</p>
            <h1 className="text-2xl font-bold font-headline">System Settings</h1>
            <p className="text-orange-100 text-sm mt-1">Booking and security rules the server enforces immediately</p>
          </div>
          <div className="flex items-center gap-3">
            <AnimatePresence>
              {isDirty && (
                <motion.div
                  key="unsaved-header"
                  initial={reduce ? false : { opacity: 0, x: 12 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={reduce ? undefined : { opacity: 0, x: 12 }}
                  className="flex items-center gap-3"
                >
                  <span className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/20 text-xs font-semibold">
                    <span className={`w-2 h-2 rounded-full bg-yellow-300 ${reduce ? '' : 'animate-pulse'}`} />
                    Unsaved changes
                  </span>
                  <button
                    onClick={handleDiscard}
                    className="px-3 py-2 rounded-xl text-sm font-semibold text-white/80 hover:text-white hover:bg-white/10 transition-all"
                  >
                    Discard
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
            <button
              onClick={handleSave}
              disabled={saveState === 'saving' || !isDirty || hasInvalid}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold text-orange-600 bg-white hover:bg-orange-50 shadow-elevation-2 transition-all hover:scale-[1.03] disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {saveState === 'saving' ? 'Saving...' : saveState === 'saved' ? 'Saved ✓' : 'Save Changes'}
            </button>
          </div>
        </div>
      </div>

      <Reveal delay={0.02}>
        <SectionCard title="Clinic Profile" description="The name shown across this workspace for your clinic" icon="🏥" gradient="from-teal-500 to-emerald-400">
          <div className="flex flex-col sm:flex-row sm:items-end gap-3">
            <label className="flex-1">
              <span className="block text-xs font-semibold text-neutral-500 dark:text-neutral-400 mb-1.5">Clinic name</span>
              <input
                type="text"
                value={orgName}
                maxLength={120}
                onChange={(e) => setOrgName(e.target.value)}
                placeholder="e.g. MediCore Clinic"
                className="w-full px-3 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-sm text-neutral-900 dark:text-white focus:ring-2 focus:ring-teal-400 focus:border-transparent outline-none transition-all"
              />
            </label>
            <button
              onClick={handleSaveOrg}
              disabled={!orgDirty || orgState === 'saving'}
              className="px-4 py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-teal-500 to-emerald-500 hover:from-teal-600 hover:to-emerald-600 shadow-elevation-2 transition-all hover:scale-[1.03] disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
            >
              {orgState === 'saving' ? 'Saving...' : orgState === 'saved' ? 'Saved ✓' : 'Update Clinic'}
            </button>
          </div>
        </SectionCard>
      </Reveal>

      <div className="grid lg:grid-cols-2 gap-6">
        <Reveal delay={0.05}>
          <SectionCard title="Clinic & Appointments" description="Applied to new bookings and slot availability" icon="📅" gradient="from-orange-500 to-amber-400">
            <NumberRow field="appointmentDuration" value={settings.appointmentDuration} onChange={setField} />
            <NumberRow field="maxPerDay" value={settings.maxPerDay} onChange={setField} />
            <NumberRow field="advanceBookingDays" value={settings.advanceBookingDays} onChange={setField} last />
          </SectionCard>
        </Reveal>

        <Reveal delay={0.12}>
          <SectionCard title="Security" description="Applied to logins and active sessions" icon="🛡️" gradient="from-rose-500 to-orange-400">
            <NumberRow field="sessionTimeout" value={settings.sessionTimeout} onChange={setField} />
            <NumberRow field="maxLoginAttempts" value={settings.maxLoginAttempts} onChange={setField} last />
          </SectionCard>
        </Reveal>

        <Reveal delay={0.18} className="lg:col-span-2">
          <SectionCard
            title="Billing Visibility"
            description="Controls whether doctors and front desk can open invoices, payments and HMO claims"
            icon="💳"
            gradient="from-emerald-500 to-teal-400"
          >
            <ToggleRow
              checked={settings.allowDoctorBillingView}
              onChange={setDoctorBilling}
              label="Allow doctors to view billing"
              hint="Off by default. Billing belongs to the Accounts department; turn this on only if doctors need to see invoices, payments and claims."
            />
            <div className="mt-5 pt-5 border-t border-neutral-100 dark:border-neutral-800">
              <ToggleRow
                checked={settings.allowFrontDeskBillingView}
                onChange={setFrontDeskBilling}
                label="Allow front desk to view billing"
                hint="Off by default. Turn this on when the front desk needs to raise invoices and collect payments; Accounts keeps ownership of claims, settlement and voids."
              />
            </div>
          </SectionCard>
        </Reveal>
      </div>

      {/* System Information */}
      <Reveal delay={0.18}>
        <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-6 shadow-elevation-1">
          <div className="flex items-start gap-3 mb-5">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-neutral-400 to-neutral-500 flex items-center justify-center text-white text-lg flex-shrink-0">
              ℹ️
            </div>
            <div>
              <h3 className="font-bold text-neutral-900 dark:text-white">System Information</h3>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">Read-only environment details</p>
            </div>
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            {systemInfo.map((item) => (
              <div
                key={item.label}
                className="flex items-center justify-between gap-3 p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-100 dark:border-neutral-700"
              >
                <span className="text-sm text-neutral-500 dark:text-neutral-400">{item.label}</span>
                <span className="text-sm font-semibold font-mono text-neutral-700 dark:text-neutral-300 truncate">{item.value}</span>
              </div>
            ))}
          </div>
        </div>
      </Reveal>

      {/* Sticky save bar */}
      <AnimatePresence>
        {isDirty && (
          <motion.div
            key="sticky-save"
            initial={reduce ? false : { opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduce ? undefined : { opacity: 0, y: 24 }}
            transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
            className="sticky bottom-4 flex items-center justify-between gap-4 p-4 rounded-2xl bg-neutral-900 dark:bg-neutral-800 text-white shadow-elevation-4"
          >
            <div className="flex items-center gap-2">
              <span className={`w-2 h-2 rounded-full bg-yellow-400 ${reduce ? '' : 'animate-pulse'}`} />
              <span className="text-sm font-medium">
                {hasInvalid ? 'Fix the highlighted values before saving' : 'You have unsaved changes'}
              </span>
            </div>
            <div className="flex items-center gap-3">
              <button
                onClick={handleDiscard}
                className="px-4 py-2 rounded-xl text-sm font-semibold text-neutral-300 hover:text-white hover:bg-white/10 transition-all"
              >
                Discard
              </button>
              <button
                onClick={handleSave}
                disabled={saveState === 'saving' || hasInvalid}
                className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold text-neutral-900 bg-white hover:bg-orange-50 shadow-elevation-2 transition-all disabled:opacity-60"
              >
                {saveState === 'saving' ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <ToastContainer toasts={toast.toasts} onClose={toast.removeToast} />
    </PageTransition>
  );
};

export default SettingsPage;
