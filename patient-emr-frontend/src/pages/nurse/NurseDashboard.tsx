import React, { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { getClinicBrandName } from '../../utils/clinicBrand';
import { SectionHeader } from '../../components/dashboard/SectionHeader';
import { EmptyState } from '../../components/dashboard/EmptyState';
import { ToastContainer, useToast } from '../../components';
import { useApi } from '../../hooks/useApi';
import {
  dashboardService,
  patientService,
  vitalService,
  fullName,
  apiMessage,
  type NurseDashboardData,
  type PatientOverview,
  type UserBrief,
  type VitalSign,
} from '../../services/emrService';
import {
  PageTransition,
  MotionCard,
  AnimatedNumber,
  Flyout,
  PageLoader,
  ErrorPanel,
  motion,
  AnimatePresence,
  staggerContainer,
  fadeUp,
  fadeIn,
} from '../../components/motion';

type VitalKey = 'temperature' | 'systolicBP' | 'diastolicBP' | 'heartRate' | 'respiratoryRate' | 'oxygenSaturation';

const vitalRanges: Record<VitalKey, { min: number; max: number }> = {
  temperature: { min: 36.1, max: 37.2 },
  systolicBP: { min: 90, max: 140 },
  diastolicBP: { min: 60, max: 90 },
  heartRate: { min: 60, max: 100 },
  respiratoryRate: { min: 12, max: 20 },
  oxygenSaturation: { min: 95, max: 100 },
};

const vitalStatus = (key: VitalKey, value?: number | null): 'normal' | 'elevated' | 'high' => {
  if (value == null) return 'normal';
  const range = vitalRanges[key];
  if (value < range.min || value > range.max) {
    const deviation = Math.max(
      Math.abs(value - range.min) / range.min,
      value > range.max ? (value - range.max) / range.max : 0
    );
    return deviation > 0.2 ? 'high' : 'elevated';
  }
  return 'normal';
};

const vitalOverallStatus = (v: VitalSign): 'normal' | 'elevated' | 'high' => {
  const statuses = (Object.keys(vitalRanges) as VitalKey[]).map((k) => vitalStatus(k, v[k]));
  if (statuses.includes('high')) return 'high';
  if (statuses.includes('elevated')) return 'elevated';
  return 'normal';
};

const statusColors: Record<string, string> = {
  normal: 'bg-secondary-100 text-secondary-700 dark:bg-secondary-900/40 dark:text-secondary-300',
  elevated: 'bg-accent-100 text-accent-700 dark:bg-accent-900/40 dark:text-accent-300',
  flagged: 'bg-error-100 text-error-700 dark:bg-error-900/40 dark:text-error-300',
  high: 'bg-error-100 text-error-700 dark:bg-error-900/40 dark:text-error-300',
  recorded: 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300',
};

const StatTile: React.FC<{
  title: string;
  value: number;
  subtitle?: string;
  icon: React.ReactNode;
  gradient: string;
}> = ({ title, value, subtitle, icon, gradient }) => (
  <motion.div variants={fadeUp} className="group relative overflow-hidden rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-100 dark:border-neutral-800 p-5 shadow-elevation-1 hover:shadow-elevation-3 transition-all duration-300 hover:-translate-y-0.5">
    <div className={`absolute -top-6 -right-6 w-24 h-24 rounded-full bg-gradient-to-br ${gradient} opacity-10 group-hover:opacity-20 transition-opacity duration-300`} />
    <div className="relative flex items-start justify-between">
      <div className="flex-1 min-w-0">
        <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide mb-1">{title}</p>
        <p className="text-2xl font-bold text-neutral-900 dark:text-white font-headline truncate">
          <AnimatedNumber value={value} />
        </p>
        {subtitle && <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 truncate">{subtitle}</p>}
      </div>
      <div className={`w-11 h-11 rounded-2xl bg-gradient-to-br ${gradient} flex items-center justify-center shadow-elevation-2 flex-shrink-0 group-hover:scale-110 transition-transform duration-300`}>
        <span className="text-white w-5 h-5 flex items-center justify-center">{icon}</span>
      </div>
    </div>
  </motion.div>
);

/** Right-hand drawer showing a patient's clinical snapshot (loaded on demand). */
export const PatientHistoryFlyout: React.FC<{
  patient: UserBrief | null;
  onClose: () => void;
  onOpenVitals?: () => void;
}> = ({ patient, onClose, onOpenVitals }) => {
  const { data, loading, error, reload } = useApi<PatientOverview | null>(
    () => (patient ? patientService.overview(patient.id) : Promise.resolve(null)),
    [patient?.id]
  );

  return (
    <Flyout
      open={!!patient}
      onClose={onClose}
      title={fullName(patient)}
      subtitle={patient?.patientProfile?.patientId ? `Patient ID: ${patient.patientProfile.patientId}` : undefined}
      widthClass="max-w-lg"
    >
      {(loading || (!!patient && !data && !error)) && <PageLoader label="Loading patient history…" />}
      {!loading && error && <ErrorPanel message={error} onRetry={reload} />}
      {!loading && !error && data && (
        <motion.div variants={staggerContainer} initial="hidden" animate="show" className="space-y-5">
          <motion.div variants={fadeUp} className="grid grid-cols-2 gap-3">
            <div className="p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/50">
              <p className="text-[10px] font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">Blood Type</p>
              <p className="text-sm font-semibold text-neutral-800 dark:text-neutral-100 mt-0.5">{patient?.patientProfile?.bloodType || '—'}</p>
            </div>
            <div className="p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/50">
              <p className="text-[10px] font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">Allergies</p>
              <p className="text-sm font-semibold text-neutral-800 dark:text-neutral-100 mt-0.5 truncate">{patient?.patientProfile?.allergies || 'None recorded'}</p>
            </div>
          </motion.div>

          <motion.div variants={fadeUp}>
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-sm font-bold text-neutral-800 dark:text-neutral-100">Latest Vitals</h3>
              {onOpenVitals && (
                <button onClick={onOpenVitals} className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:underline">
                  Open vitals →
                </button>
              )}
            </div>
            {data.vitals.length === 0 ? (
              <p className="text-xs text-neutral-500 dark:text-neutral-400">No vitals recorded yet.</p>
            ) : (
              <div className="space-y-2">
                {data.vitals.slice(0, 3).map((v) => (
                  <div key={v.id} className="p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/50 text-xs">
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-semibold text-neutral-700 dark:text-neutral-200">
                        {new Date(v.recordedAt).toLocaleDateString()} · {new Date(v.recordedAt).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}
                      </span>
                      <span className="font-mono text-neutral-500 dark:text-neutral-400">
                        {v.systolicBP && v.diastolicBP ? `${v.systolicBP}/${v.diastolicBP} mmHg` : '—'}
                      </span>
                    </div>
                    <p className="text-neutral-500 dark:text-neutral-400 font-mono">
                      HR {v.heartRate ?? '—'} · Temp {v.temperature ?? '—'}°C · RR {v.respiratoryRate ?? '—'} · O₂ {v.oxygenSaturation ?? '—'}%
                    </p>
                  </div>
                ))}
              </div>
            )}
          </motion.div>

          <motion.div variants={fadeUp}>
            <h3 className="text-sm font-bold text-neutral-800 dark:text-neutral-100 mb-2">Recent Records</h3>
            {data.records.length === 0 ? (
              <p className="text-xs text-neutral-500 dark:text-neutral-400">No records entered yet.</p>
            ) : (
              <div className="space-y-2">
                {data.records.slice(0, 3).map((r) => (
                  <div key={r.id} className="p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/50 text-xs">
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-semibold text-neutral-700 dark:text-neutral-200">{r.chiefComplaint || 'Record'}</span>
                      <span className="text-neutral-400">{new Date(r.recordedAt).toLocaleDateString()}</span>
                    </div>
                    {r.symptoms && <p className="text-neutral-500 dark:text-neutral-400">{r.symptoms}</p>}
                  </div>
                ))}
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
      {!loading && !error && !data && !patient && (
        <p className="text-sm text-neutral-500 dark:text-neutral-400">Select a patient to see their history.</p>
      )}
    </Flyout>
  );
};

type Entry = {
  id: string;
  type: 'Vitals' | 'Record';
  patient: string;
  time: string;
  notes: string;
  status: string;
  recordedAt: string;
};

export const NurseDashboard: React.FC = () => {
  const { user } = useAuth();
  const toast = useToast();
  const [selectedPatient, setSelectedPatient] = useState('');
  const [vitals, setVitals] = useState({ temp: '', systolic: '', diastolic: '', heartRate: '', respRate: '', o2sat: '' });
  const [submitting, setSubmitting] = useState(false);
  const [saved, setSaved] = useState(false);
  const [flyoutPatient, setFlyoutPatient] = useState<UserBrief | null>(null);

  const dashboard = useApi<NurseDashboardData>(() => dashboardService.get(), []);
  const patients = useApi<UserBrief[]>(() => patientService.list({ limit: 100 }), []);

  const data = dashboard.data;
  const patientList = patients.data ?? [];

  const flaggedCount = (data?.recentVitals ?? []).filter((v) => vitalOverallStatus(v) !== 'normal').length;

  const recentEntries: Entry[] = [
    ...(data?.recentVitals ?? []).map((v): Entry => ({
      id: `v-${v.id}`,
      type: 'Vitals',
      patient: fullName(v.patientProfile?.user),
      time: v.recordedAt,
      notes: `BP: ${v.systolicBP ?? '—'}/${v.diastolicBP ?? '—'}, HR: ${v.heartRate ?? '—'}, Temp: ${v.temperature ?? '—'}°C`,
      status: vitalOverallStatus(v),
      recordedAt: v.recordedAt,
    })),
    ...(data?.recentRecords ?? []).map((r): Entry => ({
      id: `r-${r.id}`,
      type: 'Record',
      patient: fullName(r.patientProfile?.user),
      time: r.recordedAt,
      notes: r.chiefComplaint || r.observations || r.notes || 'Patient record',
      status: 'recorded',
      recordedAt: r.recordedAt,
    })),
  ]
    .sort((a, b) => new Date(b.recordedAt).getTime() - new Date(a.recordedAt).getTime())
    .slice(0, 6);

  const handleVitalsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPatient) {
      toast.error('Please select a patient.');
      return;
    }
    const parsed = {
      temperature: vitals.temp === '' ? undefined : Number(vitals.temp),
      systolicBP: vitals.systolic === '' ? undefined : Number(vitals.systolic),
      diastolicBP: vitals.diastolic === '' ? undefined : Number(vitals.diastolic),
      heartRate: vitals.heartRate === '' ? undefined : Number(vitals.heartRate),
      respiratoryRate: vitals.respRate === '' ? undefined : Number(vitals.respRate),
      oxygenSaturation: vitals.o2sat === '' ? undefined : Number(vitals.o2sat),
    };
    const values = Object.values(parsed).filter((v): v is number => v !== undefined);
    if (values.length === 0) {
      toast.error('Enter at least one vital measurement.');
      return;
    }
    if (values.some((v) => !Number.isFinite(v) || v <= 0)) {
      toast.error('Vital measurements must be positive numbers.');
      return;
    }
    setSubmitting(true);
    try {
      await vitalService.create({ patientId: selectedPatient, ...parsed });
      toast.success('Vital signs recorded successfully.');
      setVitals({ temp: '', systolic: '', diastolic: '', heartRate: '', respRate: '', o2sat: '' });
      setSelectedPatient('');
      setSaved(true);
      await dashboard.reload();
    } catch (err) {
      toast.error(apiMessage(err, 'Failed to save vitals. Please try again.'));
    } finally {
      setSubmitting(false);
    }
  };

  if (dashboard.loading && !data) {
    return (
      <PageTransition>
        <PageLoader label="Loading your dashboard…" />
      </PageTransition>
    );
  }

  if (dashboard.error && !data) {
    return (
      <PageTransition>
        <ErrorPanel message={dashboard.error} onRetry={dashboard.reload} />
      </PageTransition>
    );
  }

  return (
    <PageTransition className="space-y-6">
      {/* Welcome banner */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-400 p-6 text-white shadow-elevation-3">
        <div className="absolute -top-8 -right-8 w-40 h-40 rounded-full bg-white/10 blur-2xl" />
        <div className="relative">
          <p className="text-emerald-100 text-sm font-medium mb-1">{getClinicBrandName(user?.organisation)} · Welcome back 👩‍⚕️</p>
          <h1 className="text-2xl font-bold font-headline mb-1">{user?.firstName} {user?.lastName}</h1>
          <p className="text-emerald-100 text-sm">
            {data?.todayAppointments.length ?? 0} appointment{(data?.todayAppointments.length ?? 0) === 1 ? '' : 's'} scheduled today · {data?.totalPatients ?? 0} patients registered.
          </p>
        </div>
        <div className="relative mt-4 flex flex-wrap gap-3">
          <div className="flex items-center gap-2 bg-white/20 backdrop-blur-sm rounded-xl px-3 py-2">
            <span className="text-sm">📊</span>
            <span className="text-xs font-medium">{data?.vitalsToday ?? 0} vitals recorded today</span>
          </div>
          <div className="flex items-center gap-2 bg-white/20 backdrop-blur-sm rounded-xl px-3 py-2">
            <span className="text-sm">⚠️</span>
            <span className="text-xs font-medium">{flaggedCount} flagged entr{flaggedCount === 1 ? 'y' : 'ies'}</span>
          </div>
        </div>
      </div>

      {/* Stats */}
      <motion.div
        variants={staggerContainer}
        initial="hidden"
        animate="show"
        className="grid grid-cols-2 lg:grid-cols-4 gap-4"
      >
        <StatTile title="Appointments Today" value={data?.todayAppointments.length ?? 0} subtitle={`${data?.totalPatients ?? 0} total patients`} icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" /></svg>} gradient="from-emerald-500 to-teal-400" />
        <StatTile title="Vitals Recorded" value={data?.vitalsToday ?? 0} subtitle="Today" icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" /></svg>} gradient="from-blue-500 to-cyan-400" />
        <StatTile title="Recent Records" value={data?.recentRecords.length ?? 0} subtitle="Latest entries" icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>} gradient="from-purple-500 to-indigo-400" />
        <StatTile title="Flagged" value={flaggedCount} subtitle="Needs attention" icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>} gradient="from-accent-500 to-red-400" />
      </motion.div>

      {/* Today's appointments */}
      <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-5 shadow-elevation-1">
        <SectionHeader title="Today's Appointments" subtitle={`${data?.todayAppointments.length ?? 0} scheduled`} />
        {(data?.todayAppointments.length ?? 0) === 0 ? (
          <EmptyState icon="📅" title="No appointments today" description="Scheduled appointments for today will appear here." />
        ) : (
          <motion.div variants={staggerContainer} initial="hidden" animate="show" className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {(data?.todayAppointments ?? []).map((apt) => (
              <motion.div
                key={apt.id}
                variants={fadeUp}
                className="p-4 rounded-xl bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-100 dark:border-neutral-800"
              >
                <div className="flex items-center justify-between mb-1.5">
                  <p className="text-xs font-semibold text-neutral-800 dark:text-neutral-100 truncate">{fullName(apt.patient)}</p>
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">
                    {apt.status}
                  </span>
                </div>
                <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                  {new Date(apt.scheduledAt).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}
                  {apt.doctor ? ` · Dr. ${fullName(apt.doctor)}` : ''}
                </p>
                {apt.reason && <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-1 truncate">{apt.reason}</p>}
              </motion.div>
            ))}
          </motion.div>
        )}
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        {/* Vitals recording form */}
        <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-5 shadow-elevation-1">
          <SectionHeader title="Record Vital Signs" subtitle="Enter patient measurements" />

          <AnimatePresence mode="wait">
            {saved ? (
              <motion.div
                key="saved"
                initial={{ opacity: 0, scale: 0.96 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.96 }}
                transition={{ duration: 0.25 }}
                className="flex flex-col items-center justify-center py-8"
              >
                <div className="w-16 h-16 rounded-full bg-secondary-100 dark:bg-secondary-900/40 flex items-center justify-center mb-4">
                  <svg className="w-8 h-8 text-secondary-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                </div>
                <p className="font-semibold text-neutral-800 dark:text-neutral-100">Vitals Recorded!</p>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">Data saved and sent to doctor</p>
                <button
                  onClick={() => setSaved(false)}
                  className="mt-4 px-4 py-2 rounded-xl text-xs font-semibold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-900/30 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 transition-colors"
                >
                  Record another
                </button>
              </motion.div>
            ) : (
              <motion.form
                key="form"
                variants={fadeIn}
                initial="hidden"
                animate="show"
                exit="exit"
                onSubmit={handleVitalsSubmit}
                className="space-y-4"
              >
                <div>
                  <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-400 mb-1.5">Select Patient *</label>
                  <select
                    value={selectedPatient}
                    onChange={(e) => setSelectedPatient(e.target.value)}
                    required
                    disabled={patients.loading}
                    className="w-full px-3 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-sm text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-400 transition-all"
                  >
                    <option value="">{patients.loading ? 'Loading patients…' : 'Choose a patient...'}</option>
                    {patientList.map((p) => (
                      <option key={p.id} value={p.id}>
                        {fullName(p)}{p.patientProfile?.patientId ? ` — ${p.patientProfile.patientId}` : ''}
                      </option>
                    ))}
                  </select>
                  {patients.error && (
                    <p className="text-[11px] text-error-600 dark:text-error-400 mt-1">{patients.error}</p>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  {[
                    { key: 'temp', label: 'Temperature', unit: '°C', placeholder: '36.5' },
                    { key: 'heartRate', label: 'Heart Rate', unit: 'bpm', placeholder: '72' },
                    { key: 'systolic', label: 'Systolic BP', unit: 'mmHg', placeholder: '120' },
                    { key: 'diastolic', label: 'Diastolic BP', unit: 'mmHg', placeholder: '80' },
                    { key: 'respRate', label: 'Resp. Rate', unit: '/min', placeholder: '16' },
                    { key: 'o2sat', label: 'O₂ Saturation', unit: '%', placeholder: '98' },
                  ].map((field) => (
                    <div key={field.key}>
                      <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">{field.label}</label>
                      <div className="relative">
                        <input
                          type="number"
                          step="0.1"
                          min="0"
                          placeholder={field.placeholder}
                          value={(vitals as Record<string, string>)[field.key]}
                          onChange={(e) => setVitals({ ...vitals, [field.key]: e.target.value })}
                          className="w-full pl-3 pr-10 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-sm text-neutral-900 dark:text-white font-mono focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-400 transition-all"
                        />
                        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-neutral-400 font-medium">{field.unit}</span>
                      </div>
                    </div>
                  ))}
                </div>

                <button
                  type="submit"
                  disabled={!selectedPatient || submitting}
                  className="w-full py-3 rounded-xl font-semibold text-white bg-gradient-to-r from-emerald-500 to-teal-400 hover:from-emerald-600 hover:to-teal-500 shadow-elevation-2 hover:shadow-elevation-3 transition-all duration-300 hover:scale-[1.02] disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
                >
                  {submitting ? 'Saving…' : 'Save Vital Signs'}
                </button>
              </motion.form>
            )}
          </AnimatePresence>
        </div>

        {/* Recent entries */}
        <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-5 shadow-elevation-1">
          <SectionHeader title="Recent Entries" subtitle="Today's recorded data" />
          {recentEntries.length === 0 ? (
            <EmptyState icon="🩺" title="No recent entries" description="Vitals and records you add will appear here." />
          ) : (
            <motion.div variants={staggerContainer} initial="hidden" animate="show" className="space-y-3">
              {recentEntries.map((entry) => (
                <motion.div
                  key={entry.id}
                  variants={fadeUp}
                  className="p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/50 hover:bg-emerald-50 dark:hover:bg-emerald-950/20 transition-colors"
                >
                  <div className="flex items-center justify-between mb-1.5">
                    <div className="flex items-center gap-2">
                      <span className="text-sm">{entry.type === 'Vitals' ? '📊' : '📝'}</span>
                      <p className="text-xs font-semibold text-neutral-800 dark:text-neutral-100">{entry.patient}</p>
                      <span className="text-[10px] font-medium text-neutral-400">{entry.type}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] text-neutral-400">
                        {new Date(entry.time).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}
                      </span>
                      <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${statusColors[entry.status] ?? statusColors.recorded}`}>
                        {entry.status}
                      </span>
                    </div>
                  </div>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 font-mono">{entry.notes}</p>
                </motion.div>
              ))}
            </motion.div>
          )}
        </div>
      </div>

      {/* Patient list */}
      <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-5 shadow-elevation-1">
        <SectionHeader title="Assigned Patients" subtitle={`${patientList.length} patients`} />
        {patients.loading && !patients.data ? (
          <PageLoader label="Loading patients…" />
        ) : patients.error && !patients.data ? (
          <ErrorPanel message={patients.error} onRetry={patients.reload} />
        ) : patientList.length === 0 ? (
          <p className="text-sm text-neutral-500 dark:text-neutral-400 text-center py-6">No patients assigned yet. Admin needs to create patient accounts.</p>
        ) : (
          <motion.div variants={staggerContainer} initial="hidden" animate="show" className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {patientList.map((p) => (
              <MotionCard
                key={p.id}
                onClick={() => setFlyoutPatient(p)}
                className="p-4 rounded-xl border bg-neutral-50 dark:bg-neutral-800/50 border-neutral-100 dark:border-neutral-800 hover:shadow-elevation-2 transition-all cursor-pointer"
              >
                <div className="flex items-center gap-2 mb-2">
                  <div className="w-8 h-8 rounded-xl bg-emerald-100 dark:bg-emerald-900/40 flex items-center justify-center font-bold text-emerald-600 dark:text-emerald-400 text-xs">
                    {fullName(p).split(' ').map((n) => n[0]).join('').slice(0, 2)}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-semibold text-neutral-800 dark:text-neutral-100 truncate">{fullName(p)}</p>
                    <p className="text-[10px] text-neutral-500 dark:text-neutral-400">
                      {p.patientProfile?.patientId || 'No patient ID'}
                    </p>
                  </div>
                </div>
              </MotionCard>
            ))}
          </motion.div>
        )}
      </div>

      <PatientHistoryFlyout patient={flyoutPatient} onClose={() => setFlyoutPatient(null)} />
      <ToastContainer toasts={toast.toasts} onClose={toast.removeToast} />
    </PageTransition>
  );
};
