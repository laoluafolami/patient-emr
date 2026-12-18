import React, { useEffect, useMemo, useState } from 'react';
import { useReducedMotion } from 'framer-motion';
import { useApi } from '../../hooks/useApi';
import { SystemMonitorData, SystemSettingValues, apiMessage, settingsService, systemService } from '../../services/emrService';
import { useToast, ToastContainer } from '../../components/Toast';
import {
  AnimatePresence,
  ErrorPanel,
  motion,
  PageLoader,
  PageTransition,
  Reveal,
} from '../../components/motion';

const Toggle: React.FC<{ checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }> = ({
  checked,
  onChange,
  disabled,
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    disabled={disabled}
    onClick={() => onChange(!checked)}
    className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-orange-500/40 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed ${
      checked ? 'bg-orange-500' : 'bg-neutral-300 dark:bg-neutral-600'
    }`}
  >
    <span
      className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-md transition-transform duration-200 ${
        checked ? 'translate-x-6' : 'translate-x-1'
      }`}
    />
  </button>
);

const SectionCard: React.FC<{
  title: string;
  description: string;
  icon: string;
  children: React.ReactNode;
}> = ({ title, description, icon, children }) => (
  <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-6 shadow-elevation-1">
    <div className="flex items-start gap-3 mb-5">
      <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-orange-500 to-amber-400 flex items-center justify-center text-white text-lg flex-shrink-0">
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

const FieldRow: React.FC<{ label: string; hint?: string; children: React.ReactNode }> = ({
  label,
  hint,
  children,
}) => (
  <div className="flex items-center justify-between gap-4">
    <div className="flex-1 min-w-0">
      <p className="text-sm font-medium text-neutral-700 dark:text-neutral-300">{label}</p>
      {hint && <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">{hint}</p>}
    </div>
    <div className="flex-shrink-0">{children}</div>
  </div>
);

const Divider = () => <div className="border-t border-neutral-100 dark:border-neutral-800" />;

const selCls =
  'px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-sm text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500/40 focus:border-orange-400 transition-all';

const numCls =
  'w-24 px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-sm text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500/40 focus:border-orange-400 transition-all text-right';

const formatGeneratedAt = (iso?: string): string => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

const asNumber = (raw: string): number => {
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
};

export const SettingsPage: React.FC = () => {
  const reduce = useReducedMotion();
  const toast = useToast();
  const { data, loading, error, reload } = useApi<SystemSettingValues>(() => settingsService.get(), []);
  // Supplementary read-only info for the System Information card; failure here never blocks settings.
  const monitorApi = useApi<SystemMonitorData>(() => systemService.monitor(), []);
  const monitor = monitorApi.data;

  const [settings, setSettings] = useState<SystemSettingValues | null>(null);
  const [saved, setSaved] = useState<SystemSettingValues | null>(null);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');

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

  const set = <K extends keyof SystemSettingValues>(key: K, value: SystemSettingValues[K]) =>
    setSettings((prev) => (prev ? { ...prev, [key]: value } : prev));

  const setNum = (key: 'appointmentDuration' | 'maxPerDay' | 'advanceBookingDays' | 'sessionTimeout' | 'maxLoginAttempts' | 'passwordExpiryDays' | 'labResultsRetention' | 'activityLogsRetention', raw: string) =>
    set(key, asNumber(raw));

  const handleSave = async () => {
    if (!settings || !isDirty || saveState === 'saving') return;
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
      if (monitorApi.error) void monitorApi.reload();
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
        <div className="absolute -top-8 -right-8 w-40 h-40 rounded-full bg-white/10 blur-2xl" />
        <div className="relative flex items-center justify-between flex-wrap gap-4">
          <div>
            <p className="text-orange-100 text-sm font-medium mb-1">Admin Portal ⚙️</p>
            <h1 className="text-2xl font-bold font-headline">System Settings</h1>
            <p className="text-orange-100 text-sm mt-1">Configure platform-wide behaviour and policies</p>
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
              disabled={saveState === 'saving' || !isDirty}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold text-orange-600 bg-white hover:bg-orange-50 shadow-elevation-2 transition-all hover:scale-[1.03] disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {saveState === 'saving' ? (
                <>
                  <svg className="animate-spin w-4 h-4" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                  </svg>
                  Saving...
                </>
              ) : saveState === 'saved' ? (
                <>
                  <svg className="w-4 h-4 text-green-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                  </svg>
                  Saved!
                </>
              ) : (
                <>
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7H5a2 2 0 00-2 2v9a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-3m-1 4l-3 3m0 0l-3-3m3 3V4" />
                  </svg>
                  Save Changes
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {error && <ErrorPanel message={error} onRetry={() => { void reload(); }} />}

      {/* Appointment Settings */}
      <Reveal>
        <SectionCard title="Appointment Settings" description="Control scheduling rules and booking windows" icon="📅">
          <FieldRow label="Default Duration" hint="Duration applied to new appointments">
            <select value={settings.appointmentDuration} onChange={(e) => setNum('appointmentDuration', e.target.value)} className={selCls}>
              <option value={15}>15 minutes</option>
              <option value={30}>30 minutes</option>
              <option value={45}>45 minutes</option>
              <option value={60}>60 minutes</option>
            </select>
          </FieldRow>
          <Divider />
          <FieldRow label="Max Appointments Per Day" hint="Per doctor, per calendar day">
            <input
              type="number"
              min={1}
              max={100}
              value={settings.maxPerDay}
              onChange={(e) => setNum('maxPerDay', e.target.value)}
              className={numCls}
            />
          </FieldRow>
          <Divider />
          <FieldRow label="Advance Booking Window" hint="How many days ahead patients can book">
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={1}
                max={365}
                value={settings.advanceBookingDays}
                onChange={(e) => setNum('advanceBookingDays', e.target.value)}
                className={numCls}
              />
              <span className="text-sm text-neutral-500 dark:text-neutral-400">days</span>
            </div>
          </FieldRow>
        </SectionCard>
      </Reveal>

      {/* Security Settings */}
      <Reveal>
        <SectionCard title="Security Settings" description="Authentication and access control policies" icon="🔐">
          <FieldRow label="Session Timeout" hint="Idle time before automatic logout">
            <select value={settings.sessionTimeout} onChange={(e) => setNum('sessionTimeout', e.target.value)} className={selCls}>
              <option value={15}>15 minutes</option>
              <option value={30}>30 minutes</option>
              <option value={60}>60 minutes</option>
              <option value={120}>2 hours</option>
              <option value={480}>8 hours</option>
            </select>
          </FieldRow>
          <Divider />
          <FieldRow label="Max Login Attempts" hint="Account locks after this many failures">
            <input
              type="number"
              min={1}
              max={20}
              value={settings.maxLoginAttempts}
              onChange={(e) => setNum('maxLoginAttempts', e.target.value)}
              className={numCls}
            />
          </FieldRow>
          <Divider />
          <FieldRow label="Password Expiry" hint="Days before users must change password">
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={0}
                max={365}
                value={settings.passwordExpiryDays}
                onChange={(e) => setNum('passwordExpiryDays', e.target.value)}
                className={numCls}
              />
              <span className="text-sm text-neutral-500 dark:text-neutral-400">days</span>
            </div>
          </FieldRow>
          <Divider />
          <FieldRow label="Require Two-Factor Authentication" hint="Enforce 2FA for all staff accounts">
            <Toggle checked={settings.require2FA} onChange={(v) => set('require2FA', v)} />
          </FieldRow>
        </SectionCard>
      </Reveal>

      {/* Notification Settings */}
      <Reveal>
        <SectionCard title="Notification Settings" description="Control which alerts and emails are sent" icon="🔔">
          <FieldRow label="Email Notifications" hint="Send transactional emails to users">
            <Toggle checked={settings.emailNotifications} onChange={(v) => set('emailNotifications', v)} />
          </FieldRow>
          <Divider />
          <FieldRow label="Appointment Reminders" hint="Remind patients 24h before appointments">
            <Toggle
              checked={settings.appointmentReminders}
              onChange={(v) => set('appointmentReminders', v)}
              disabled={!settings.emailNotifications}
            />
          </FieldRow>
          <Divider />
          <FieldRow label="Lab Result Alerts" hint="Notify patients when results are ready">
            <Toggle
              checked={settings.labResultAlerts}
              onChange={(v) => set('labResultAlerts', v)}
              disabled={!settings.emailNotifications}
            />
          </FieldRow>
          <Divider />
          <FieldRow label="System Alerts" hint="Critical system events sent to admins">
            <Toggle checked={settings.systemAlerts} onChange={(v) => set('systemAlerts', v)} />
          </FieldRow>
        </SectionCard>
      </Reveal>

      {/* Data Retention */}
      <Reveal>
        <SectionCard title="Data Retention" description="How long records are kept before archiving" icon="🗂️">
          <FieldRow label="Lab Results Retention" hint="Years to retain lab result records">
            <select value={settings.labResultsRetention} onChange={(e) => setNum('labResultsRetention', e.target.value)} className={selCls}>
              <option value={3}>3 years</option>
              <option value={5}>5 years</option>
              <option value={7}>7 years</option>
              <option value={10}>10 years</option>
            </select>
          </FieldRow>
          <Divider />
          <FieldRow label="Activity Logs Retention" hint="Days to keep audit log entries">
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={30}
                max={365}
                value={settings.activityLogsRetention}
                onChange={(e) => setNum('activityLogsRetention', e.target.value)}
                className={numCls}
              />
              <span className="text-sm text-neutral-500 dark:text-neutral-400">days</span>
            </div>
          </FieldRow>
          <Divider />
          <FieldRow label="Backup Frequency" hint="How often automated backups run">
            <select value={settings.backupFrequency} onChange={(e) => set('backupFrequency', e.target.value)} className={selCls}>
              <option value="hourly">Hourly</option>
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
            </select>
          </FieldRow>
        </SectionCard>
      </Reveal>

      {/* System Information */}
      <Reveal>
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
              <span className="text-sm font-medium">You have unsaved changes</span>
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
                disabled={saveState === 'saving'}
                className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold text-neutral-900 bg-white hover:bg-orange-50 shadow-elevation-2 transition-all disabled:opacity-60"
              >
                {saveState === 'saving' ? (
                  <>
                    <svg className="animate-spin w-4 h-4" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                    </svg>
                    Saving...
                  </>
                ) : (
                  'Save Changes'
                )}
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
