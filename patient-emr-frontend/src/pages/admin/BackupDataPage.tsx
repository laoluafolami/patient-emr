import React, { useMemo, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { apiMessage, organisationService } from '../../services/emrService';
import { useToast, ToastContainer } from '../../components/Toast';
import { AnimatePresence, EASE_OUT, Flyout, PageTransition, Reveal, motion } from '../../components/motion';

interface ExportSummary {
  filename: string;
  exportedAt: string;
  clinicName: string;
  totalRows: number;
  counts: Array<{ model: string; count: number }>;
  sizeBytes: number;
}

const MODEL_LABELS: Record<string, string> = {
  User: 'Staff & patient accounts', PatientProfile: 'Patient profiles', DoctorProfile: 'Doctor profiles',
  NurseProfile: 'Nurse profiles', Appointment: 'Appointments', Visit: 'Visits', VitalSign: 'Vital signs',
  Consultation: 'Consultations', LabResult: 'Lab results', LabOrder: 'Lab orders', Prescription: 'Prescriptions',
  Drug: 'Drug catalogue', StockBatch: 'Stock batches', PrescriptionDispense: 'Dispensings',
  DispenseItem: 'Dispensed items', Invoice: 'Invoices', InvoiceItem: 'Invoice items', Payment: 'Payments',
  Report: 'Reports', PatientRecord: 'Patient records', Message: 'Messages', Notification: 'Notifications',
  ActivityLog: 'Activity log', DoctorLeave: 'Doctor leave', WaitlistEntry: 'Waitlist',
  PatientAccessGrant: 'Access grants', Invite: 'Staff invitations', SystemSetting: 'Clinic settings',
  Subscription: 'Subscription', SubscriptionPayment: 'Subscription payments',
};

const formatBytes = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

/** Animated database vault illustration: pulsing rings, orbiting dot and a drawing shield. */
const VaultGraphic: React.FC<{ active: boolean; done: boolean }> = ({ active, done }) => {
  const accent = done ? '#10b981' : active ? '#f97316' : '#14b8a6';
  return (
    <div className="relative h-44 w-44 flex-shrink-0" aria-hidden="true">
      <motion.div
        className="absolute inset-0 rounded-full blur-2xl"
        style={{ background: `radial-gradient(circle, ${accent}55 0%, transparent 70%)` }}
        animate={{ scale: active ? [1, 1.15, 1] : [1, 1.05, 1], opacity: active ? [0.6, 1, 0.6] : 0.7 }}
        transition={{ duration: active ? 1.2 : 4, repeat: Infinity, ease: 'easeInOut' }}
      />
      <svg viewBox="0 0 200 200" className="relative h-full w-full">
        <defs>
          <linearGradient id="vaultStroke" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#14b8a6" /><stop offset="100%" stopColor="#f97316" />
          </linearGradient>
        </defs>
        {[0, 1, 2].map((i) => (
          <motion.circle
            key={i} cx="100" cy="100" fill="none" stroke={accent} strokeWidth="1.2" strokeDasharray="6 10"
            r={64 + i * 14}
            animate={{ rotate: 360, opacity: active ? [0.35, 0.8, 0.35] : 0.35 }}
            transition={{ rotate: { duration: 18 + i * 8, repeat: Infinity, ease: 'linear' }, opacity: { duration: 3, repeat: Infinity, delay: i * 0.4 } }}
            style={{ transformOrigin: '100px 100px' }}
          />
        ))}
        <motion.circle
          cx="100" cy="36" r="5" fill="#f97316"
          animate={{ rotate: 360 }} transition={{ duration: active ? 2 : 9, repeat: Infinity, ease: 'linear' }}
          style={{ transformOrigin: '100px 100px' }}
        />
        {/* database cylinder */}
        <motion.g animate={{ y: [0, -4, 0] }} transition={{ duration: 3.6, repeat: Infinity, ease: 'easeInOut' }}>
          <motion.ellipse cx="100" cy="72" rx="34" ry="12" fill="none" stroke="url(#vaultStroke)" strokeWidth="3"
            initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 1.2, ease: EASE_OUT }} />
          <path d="M66 72 v18 c0 6.6 15.2 12 34 12 s34 -5.4 34 -12 V72" fill="none" stroke="url(#vaultStroke)" strokeWidth="3" strokeLinecap="round" />
          <path d="M66 90 v18 c0 6.6 15.2 12 34 12 s34 -5.4 34 -12 V90" fill="none" stroke="url(#vaultStroke)" strokeWidth="3" strokeLinecap="round" opacity="0.75" />
          <path d="M66 108 v12 c0 6.6 15.2 12 34 12 s34 -5.4 34 -12 v-12" fill="none" stroke="url(#vaultStroke)" strokeWidth="3" strokeLinecap="round" opacity="0.45" />
        </motion.g>
        {/* shield */}
        <motion.path
          d="M100 118 l22 8 v16 c0 15 -9.6 25.4 -22 31 c-12.4 -5.6 -22 -16 -22 -31 v-16 z"
          fill={done ? '#10b98122' : '#0f172a0d'} stroke={accent} strokeWidth="3" strokeLinejoin="round"
          initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 260, damping: 18, delay: 0.25 }}
          style={{ transformOrigin: '100px 145px' }}
        />
        <motion.path
          d="M90 150 l7 7 l14 -15" fill="none" stroke={accent} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"
          initial={{ pathLength: 0 }} animate={{ pathLength: done ? 1 : 0.55 }}
          transition={{ duration: 0.8, ease: EASE_OUT, delay: 0.5 }}
        />
      </svg>
      <AnimatePresence>
        {active && (
          <motion.div
            className="absolute inset-x-0 -bottom-1 mx-auto w-max rounded-full bg-neutral-900/90 px-3 py-1 text-[11px] font-bold text-white shadow-lg"
            initial={{ opacity: 0, y: 8, scale: 0.9 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8 }}
          >
            <span className="inline-flex items-center gap-1.5">
              <motion.span className="h-1.5 w-1.5 rounded-full bg-orange-400" animate={{ opacity: [1, 0.2, 1] }} transition={{ duration: 0.8, repeat: Infinity }} />
              Collecting your records…
            </span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

const ExportResultPanels: React.FC<{ summary: ExportSummary; onClose: () => void }> = ({ summary, onClose }) => (
  <div className="space-y-5">
    <motion.div
      className="rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 p-5 text-white shadow-lg"
      initial={{ opacity: 0, scale: 0.94 }} animate={{ opacity: 1, scale: 1 }} transition={{ type: 'spring', stiffness: 260, damping: 22 }}
    >
      <div className="flex items-center gap-3">
        <motion.div className="flex h-11 w-11 items-center justify-center rounded-full bg-white/20" initial={{ rotate: -90, scale: 0 }} animate={{ rotate: 0, scale: 1 }} transition={{ type: 'spring', stiffness: 300, damping: 15, delay: 0.1 }}>
          <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" /></svg>
        </motion.div>
        <div>
          <p className="font-bold text-lg leading-tight">Export ready</p>
          <p className="text-xs text-white/80">Downloaded to your computer</p>
        </div>
      </div>
      <div className="mt-4 grid grid-cols-3 gap-2 text-center">
        {[['Records', summary.totalRows], ['Tables', summary.counts.length], ['Size', formatBytes(summary.sizeBytes)]].map(([label, value], i) => (
          <motion.div key={String(label)} className="rounded-xl bg-white/15 py-2" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 + i * 0.08 }}>
            <p className="text-[10px] uppercase tracking-wider text-white/70">{label}</p>
            <p className="text-sm font-black">{value}</p>
          </motion.div>
        ))}
      </div>
    </motion.div>
    <div>
      <p className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">File</p>
      <p className="mt-1 break-all text-sm font-medium text-neutral-900 dark:text-white">{summary.filename}</p>
      <p className="text-xs text-neutral-500">Clinic: {summary.clinicName}</p>
    </div>
    <div className="grid grid-cols-2 gap-2">
      {summary.counts.map(({ model, count }, i) => (
        <motion.div
          key={model} className="flex items-center justify-between rounded-xl bg-neutral-50 px-3 py-2 text-xs dark:bg-white/[0.04]"
          initial={{ opacity: 0, x: -12 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.05 + i * 0.025 }}
        >
          <span className="truncate text-neutral-600 dark:text-neutral-300">{MODEL_LABELS[model] || model}</span>
          <span className="ml-2 font-black tabular-nums text-neutral-900 dark:text-white">{count}</span>
        </motion.div>
      ))}
    </div>
    <p className="rounded-xl bg-amber-50 p-3 text-[11px] leading-relaxed text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
      Passwords, MFA secrets, invitation tokens and card tokens are never included. Uploaded lab files are stored separately from this JSON export.
    </p>
    <button type="button" onClick={onClose} className="w-full rounded-xl bg-neutral-900 px-4 py-2.5 text-sm font-bold text-white hover:bg-neutral-800 dark:bg-white dark:text-neutral-900">Done</button>
  </div>
);

export const BackupDataPage: React.FC = () => {
  const { user } = useAuth();
  const { toasts, addToast, removeToast } = useToast();
  const [exporting, setExporting] = useState(false);
  const [summary, setSummary] = useState<ExportSummary | null>(null);
  const [flyoutOpen, setFlyoutOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clinicName = useMemo(
    () => user?.organisation?.displayName || user?.organisation?.name || 'Your clinic',
    [user],
  );

  const runExport = async () => {
    setExporting(true);
    setError(null);
    try {
      const { blob, filename } = await organisationService.exportData();
      const text = await blob.text();
      const parsed = JSON.parse(text);
      const counts: Array<{ model: string; count: number }> = Object.entries(parsed.counts || {})
        .map(([model, count]) => ({ model, count: Number(count) }))
        .filter((c) => c.count > 0)
        .sort((a, b) => b.count - a.count);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      setSummary({
        filename,
        exportedAt: parsed.exportedAt || new Date().toISOString(),
        clinicName: parsed.organisation?.displayName || parsed.organisation?.name || clinicName,
        totalRows: Object.values(parsed.counts || {}).reduce<number>((sum, n) => sum + Number(n || 0), 0),
        counts,
        sizeBytes: blob.size,
      });
      setFlyoutOpen(true);
      addToast('Clinic export generated and downloaded.', 'success');
    } catch (err: any) {
      const message = apiMessage(err, 'We could not export your clinic data. Please try again.');
      setError(message);
      addToast(message, 'error');
    } finally {
      setExporting(false);
    }
  };

  const included = [
    'Patient profiles, visits, vitals, consultations and records',
    'Appointments, waitlist and doctor leave',
    'Lab orders, lab results and prescriptions',
    'Pharmacy catalogue, stock batches and dispensings',
    'Invoices, payments and clinic settings',
    'Staff accounts (without passwords or MFA secrets)',
  ];
  const excluded = [
    'Passwords, MFA secrets, reset and invitation tokens',
    'Stored card authorisation tokens',
    'Other clinics\u2019 data and platform-wide records',
    'Uploaded lab result files (stored separately in file storage)',
  ];

  return (
    <PageTransition className="mx-auto max-w-5xl space-y-6">
      <ToastContainer toasts={toasts} onClose={removeToast} />

      <Reveal>
        <section className="relative overflow-hidden rounded-3xl border border-teal-100 bg-gradient-to-br from-slate-900 via-teal-950 to-slate-900 p-6 text-white shadow-xl dark:border-neutral-800 sm:p-8">
          <motion.div className="pointer-events-none absolute -right-16 -top-24 h-72 w-72 rounded-full bg-teal-400/20 blur-3xl" animate={{ scale: [1, 1.2, 1], x: [0, -20, 0] }} transition={{ duration: 9, repeat: Infinity, ease: 'easeInOut' }} />
          <motion.div className="pointer-events-none absolute -bottom-24 left-1/3 h-64 w-64 rounded-full bg-orange-400/20 blur-3xl" animate={{ scale: [1.1, 1, 1.1], y: [0, -18, 0] }} transition={{ duration: 11, repeat: Infinity, ease: 'easeInOut' }} />
          <div className="relative flex flex-col items-start gap-6 sm:flex-row sm:items-center">
            <VaultGraphic active={exporting} done={Boolean(summary) && !exporting} />
            <div className="min-w-0 flex-1">
              <motion.span className="inline-flex items-center gap-1.5 rounded-full border border-teal-300/30 bg-teal-400/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-teal-200" initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }}>
                <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" /></svg>
                Backup &amp; Data
              </motion.span>
              <h1 className="mt-3 text-2xl font-black tracking-tight sm:text-3xl">Your clinic data, always yours to take.</h1>
              <p className="mt-2 max-w-xl text-sm leading-relaxed text-slate-300">
                Download a complete, portable JSON copy of {clinicName}&rsquo;s records whenever you need it. Platform-wide database backups run automatically every day and are managed by the platform owner.
              </p>
              {error && (
                <motion.p initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} className="mt-3 rounded-xl bg-rose-500/20 px-3 py-2 text-sm text-rose-100" role="alert">{error}</motion.p>
              )}
            </div>
          </div>
        </section>
      </Reveal>

      <Reveal delay={0.08}>
        <section className="rounded-2xl border border-neutral-100 bg-white p-6 shadow-sm dark:border-neutral-800 dark:bg-neutral-900">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <motion.div className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-orange-500 to-amber-400 text-white shadow-md" animate={exporting ? { rotate: [0, 8, -8, 0] } : {}} transition={{ duration: 0.6, repeat: Infinity }}>
                <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M7 10l5 5 5-5M12 15V3" /></svg>
              </motion.div>
              <div>
                <h2 className="font-bold text-neutral-900 dark:text-white">Export clinic records</h2>
                <p className="mt-1 max-w-lg text-xs leading-relaxed text-neutral-500 dark:text-neutral-400">
                  Generates a single file containing only this clinic&rsquo;s data. The export is recorded in the activity log with your name and the time it was requested.
                </p>
              </div>
            </div>
            <motion.button
              type="button" onClick={() => { void runExport(); }} disabled={exporting}
              whileHover={exporting ? undefined : { scale: 1.03 }} whileTap={exporting ? undefined : { scale: 0.97 }}
              className="inline-flex flex-shrink-0 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-teal-600 to-teal-500 px-5 py-3 text-sm font-bold text-white shadow-lg shadow-teal-500/20 transition disabled:cursor-not-allowed disabled:opacity-70"
            >
              {exporting ? (
                <><motion.span className="h-4 w-4 rounded-full border-2 border-white/40 border-t-white" animate={{ rotate: 360 }} transition={{ duration: 0.8, repeat: Infinity, ease: 'linear' }} />Preparing export…</>
              ) : (
                <><svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M7 10l5 5 5-5M12 15V3" /></svg>Download data export</>
              )}
            </motion.button>
          </div>
        </section>
      </Reveal>

      <div className="grid gap-4 md:grid-cols-2">
        <Reveal delay={0.12}>
          <section className="h-full rounded-2xl border border-emerald-100 bg-white p-5 shadow-sm dark:border-emerald-500/20 dark:bg-neutral-900">
            <h3 className="flex items-center gap-2 font-bold text-neutral-900 dark:text-white">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"><svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" /></svg></span>
              Included in your export
            </h3>
            <ul className="mt-4 space-y-2.5">
              {included.map((item, i) => (
                <motion.li key={item} className="flex items-start gap-2 text-sm text-neutral-600 dark:text-neutral-300" initial={{ opacity: 0, x: -10 }} whileInView={{ opacity: 1, x: 0 }} viewport={{ once: true }} transition={{ delay: i * 0.05 }}>
                  <span className="mt-1.5 h-1.5 w-1.5 flex-shrink-0 rounded-full bg-emerald-500" />{item}
                </motion.li>
              ))}
            </ul>
          </section>
        </Reveal>
        <Reveal delay={0.16}>
          <section className="h-full rounded-2xl border border-rose-100 bg-white p-5 shadow-sm dark:border-rose-500/20 dark:bg-neutral-900">
            <h3 className="flex items-center gap-2 font-bold text-neutral-900 dark:text-white">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300"><svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M6 18L18 6M6 6l12 12" /></svg></span>
              Never included
            </h3>
            <ul className="mt-4 space-y-2.5">
              {excluded.map((item, i) => (
                <motion.li key={item} className="flex items-start gap-2 text-sm text-neutral-600 dark:text-neutral-300" initial={{ opacity: 0, x: -10 }} whileInView={{ opacity: 1, x: 0 }} viewport={{ once: true }} transition={{ delay: i * 0.05 }}>
                  <span className="mt-1.5 h-1.5 w-1.5 flex-shrink-0 rounded-full bg-rose-400" />{item}
                </motion.li>
              ))}
            </ul>
          </section>
        </Reveal>
      </div>

      <Reveal delay={0.2}>
        <section className="rounded-2xl border border-neutral-100 bg-white p-5 shadow-sm dark:border-neutral-800 dark:bg-neutral-900">
          <div className="flex items-start gap-3">
            <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-600 dark:bg-white/5 dark:text-slate-300"><svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M12 2a10 10 0 100 20 10 10 0 000-20z" /></svg></span>
            <div>
              <h3 className="font-bold text-neutral-900 dark:text-white">How backup and retention work</h3>
              <p className="mt-1 text-xs leading-relaxed text-neutral-500 dark:text-neutral-400">
                Automated full database backups run daily and are kept in encrypted Azure Blob Storage. Only the platform owner can start or restore a platform backup. Clinics can request a full copy of their own data here at any time; the file is downloaded directly to your device and is not stored on our servers. Data retention follows the setting chosen on your Subscription page.
              </p>
            </div>
          </div>
        </section>
      </Reveal>

      <Flyout open={flyoutOpen} onClose={() => setFlyoutOpen(false)} title="Clinic data export" subtitle={summary ? `Generated ${new Date(summary.exportedAt).toLocaleString('en-GB')}` : undefined} widthClass="max-w-lg">
        {summary && <ExportResultPanels summary={summary} onClose={() => setFlyoutOpen(false)} />}
      </Flyout>
    </PageTransition>
  );
};

export default BackupDataPage;
