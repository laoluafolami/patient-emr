import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { getClinicBrandName } from '../../utils/clinicBrand';
import { StatCard } from '../../components/dashboard/StatCard';
import { SectionHeader } from '../../components/dashboard/SectionHeader';
import { AnimatedNumber, ErrorPanel, MotionCard, PageLoader, Reveal, motion, staggerContainer } from '../../components/motion';
import { useLiveData } from '../../hooks/useLiveData';
import {
  dashboardService,
  fullName,
  parseLabResults,
  PatientDashboardData,
  VitalSign,
  formatDateTime,
  formatDate,
  relativeTime,
} from '../../services/emrService';

const statusColors: Record<string, string> = {
  CONFIRMED: 'bg-secondary-100 text-secondary-700 dark:bg-secondary-900/40 dark:text-secondary-300',
  SCHEDULED: 'bg-primary-100 text-primary-700 dark:bg-primary-900/40 dark:text-primary-300',
  REVIEWED: 'bg-secondary-100 text-secondary-700 dark:bg-secondary-900/40 dark:text-secondary-300',
  COMPLETED: 'bg-primary-100 text-primary-700 dark:bg-primary-900/40 dark:text-primary-300',
  PENDING: 'bg-accent-100 text-accent-700 dark:bg-accent-900/40 dark:text-accent-300',
};

const hasFlag = (raw?: string | null) =>
  Object.values(parseLabResults(raw)).some((v) => (v.flag || 'normal').toLowerCase() !== 'normal');

const vitalTiles = (v?: VitalSign | null) => {
  if (!v) return [];
  return [
    { name: 'Heart Rate', value: v.heartRate != null ? String(v.heartRate) : '—', unit: 'bpm', icon: '❤️' },
    { name: 'Blood Pressure', value: v.systolicBP != null && v.diastolicBP != null ? `${v.systolicBP}/${v.diastolicBP}` : '—', unit: 'mmHg', icon: '🩺' },
    { name: 'Temperature', value: v.temperature != null ? String(v.temperature) : '—', unit: '°C', icon: '🌡️' },
    { name: 'O₂ Saturation', value: v.oxygenSaturation != null ? String(v.oxygenSaturation) : '—', unit: '%', icon: '💨' },
  ];
};

export const PatientDashboard: React.FC = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  // Poll so new results, appointments and prescriptions show up without a manual reload.
  const { data, loading, error, refresh: reload } = useLiveData<PatientDashboardData>(() => dashboardService.get(), [], 15000);
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  if (loading) return <PageLoader label="Loading your health overview…" />;
  if (error || !data) return <ErrorPanel message={error || 'Dashboard unavailable.'} onRetry={() => { void reload(false); }} />;

  const upcoming = data.upcomingAppointments || [];
  const todayCount = upcoming.filter((a) => new Date(a.scheduledAt).toDateString() === new Date().toDateString()).length;
  const activeRx = (data.prescriptions || []).filter((p) => p.isActive);
  const refillSoon = activeRx.filter((p) => p.endDate && (new Date(p.endDate).getTime() - Date.now()) / 86400000 <= 7).length;
  const flaggedLabs = (data.labResults || []).filter((l) => hasFlag(l.results)).length;
  const vitals = vitalTiles(data.latestVitals?.[0]);
  const lastVitalAt = data.latestVitals?.[0]?.recordedAt;

  return (
    <div className="space-y-6">
      {/* Welcome banner */}
      <motion.div
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
        className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-blue-500 to-cyan-400 p-6 text-white shadow-elevation-3"
      >
        <motion.div
          className="absolute -top-8 -right-8 w-40 h-40 rounded-full bg-white/10 blur-2xl"
          animate={{ scale: [1, 1.2, 1], opacity: [0.7, 1, 0.7] }}
          transition={{ duration: 7, repeat: Infinity, ease: 'easeInOut' }}
        />
        <motion.div
          className="absolute bottom-0 left-1/3 w-32 h-32 rounded-full bg-white/10 blur-xl"
          animate={{ x: [0, 24, 0], y: [0, -10, 0] }}
          transition={{ duration: 11, repeat: Infinity, ease: 'easeInOut' }}
        />
        <motion.div
          className="absolute top-6 right-1/4 w-3 h-3 rounded-full bg-white/40"
          animate={{ y: [0, -8, 0], opacity: [0.4, 1, 0.4] }}
          transition={{ duration: 4, repeat: Infinity, ease: 'easeInOut' }}
        />
        <div className="relative">
          <p className="text-blue-100 text-sm font-medium mb-1">{greeting} · {getClinicBrandName(user?.organisation)} 👋</p>
          <h1 className="text-2xl font-bold font-headline mb-1">{user?.firstName} {user?.lastName}</h1>
          <p className="text-blue-100 text-sm">Here's your health overview for today.</p>
        </div>
        <motion.div className="relative mt-4 flex flex-wrap gap-3" variants={staggerContainer} initial="hidden" animate="show">
          {([
            { icon: '📅', label: `${todayCount} appointment${todayCount === 1 ? '' : 's'} today` },
            { icon: '💊', label: `${activeRx.length} active prescription${activeRx.length === 1 ? '' : 's'}` },
            { icon: '💬', label: `${data.unreadMessages} unread message${data.unreadMessages === 1 ? '' : 's'}` },
            { icon: '📋', label: 'Health records', to: '/patient/records' },
          ] as Array<{ icon: string; label: string; to?: string }>).map((chip) => (
            <motion.div
              key={chip.label}
              variants={{ hidden: { opacity: 0, scale: 0.9 }, show: { opacity: 1, scale: 1 } }}
              whileHover={{ scale: 1.04 }}
              onClick={chip.to ? () => navigate(chip.to as string) : undefined}
              className={`flex items-center gap-2 bg-white/20 backdrop-blur-sm rounded-xl px-3 py-2 ${chip.to ? 'cursor-pointer hover:bg-white/30 transition-colors' : ''}`}
            >
              <span className="text-sm">{chip.icon}</span>
              <span className="text-xs font-medium">{chip.label}</span>
            </motion.div>
          ))}
        </motion.div>
      </motion.div>

      {/* Stats row */}
      <motion.div variants={staggerContainer} initial="hidden" animate="show" className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <MotionCard>
          <StatCard title="Appointments" value={String(upcoming.length)} subtitle={`${todayCount} today`} icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>} gradient="from-blue-500 to-cyan-400" />
        </MotionCard>
        <MotionCard>
          <StatCard title="Lab Results" value={String((data.labResults || []).length)} subtitle={`${flaggedLabs} flagged`} icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" /></svg>} gradient="from-purple-500 to-indigo-400" />
        </MotionCard>
        <MotionCard>
          <StatCard title="Prescriptions" value={String(activeRx.length)} subtitle={`${refillSoon} ending soon`} icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19.428 15.428a2 2 0 00-1.022-.547l-2.387-.477a6 6 0 00-3.86.517l-.318.158a6 6 0 01-3.86.517L6.05 15.21a2 2 0 00-1.806.547M8 4h8l-1 1v5.172a2 2 0 00.586 1.414l5 5c1.26 1.26.367 3.414-1.415 3.414H4.828c-1.782 0-2.674-2.154-1.414-3.414l5-5A2 2 0 009 10.172V5L8 4z" /></svg>} gradient="from-emerald-500 to-teal-400" />
        </MotionCard>
        <MotionCard>
          <StatCard title="Messages" value={String((data.recentMessages || []).length)} subtitle={`${data.unreadMessages} unread`} icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z" /></svg>} gradient="from-orange-500 to-amber-400" />
        </MotionCard>
      </motion.div>

      {/* Main grid */}
      <div className="grid lg:grid-cols-3 gap-6">
        {/* Appointments */}
        <Reveal className="lg:col-span-2 bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-5 shadow-elevation-1">
          <SectionHeader
            title="Upcoming Appointments"
            subtitle="Your scheduled consultations"
            action={
              <button onClick={() => navigate('/patient/appointments')} className="text-xs font-semibold text-primary-600 dark:text-primary-400 hover:underline">Book New</button>
            }
          />
          {upcoming.length === 0 ? (
            <div className="p-8 text-center rounded-xl bg-neutral-50 dark:bg-neutral-800/50">
              <p className="text-2xl mb-1">📅</p>
              <p className="text-sm text-neutral-600 dark:text-neutral-400">No upcoming appointments.</p>
              <button onClick={() => navigate('/patient/appointments')} className="mt-2 text-xs font-semibold text-primary-600 dark:text-primary-400 hover:underline">Book your next visit</button>
            </div>
          ) : (
            <motion.div className="space-y-3" variants={staggerContainer} initial="hidden" animate="show">
              {upcoming.slice(0, 4).map((apt) => (
                <motion.div
                  key={apt.id}
                  variants={{ hidden: { opacity: 0, x: -12 }, show: { opacity: 1, x: 0 } }}
                  whileHover={{ x: 3 }}
                  onClick={() => navigate('/patient/appointments')}
                  className="flex items-center gap-4 p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/50 hover:bg-blue-50 dark:hover:bg-blue-950/20 transition-colors duration-200 cursor-pointer group"
                >
                  <div className="w-10 h-10 rounded-xl bg-blue-100 dark:bg-blue-900/40 flex items-center justify-center text-xl flex-shrink-0">👨‍⚕️</div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-neutral-800 dark:text-neutral-100 truncate">Dr. {fullName(apt.doctor)}</p>
                    <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate">{apt.doctor?.doctorProfile?.specialization || apt.reason || 'Consultation'}</p>
                  </div>
                  <div className="text-right flex-shrink-0">
                    <p className="text-xs font-semibold text-neutral-700 dark:text-neutral-200">{formatDate(apt.scheduledAt)}</p>
                    <p className="text-xs text-neutral-500 dark:text-neutral-400">{formatDateTime(apt.scheduledAt).time}</p>
                  </div>
                  <span className={`text-[10px] font-bold px-2 py-1 rounded-full flex-shrink-0 ${statusColors[apt.status] || 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300'}`}>
                    {apt.status.toLowerCase()}
                  </span>
                </motion.div>
              ))}
            </motion.div>
          )}
        </Reveal>

        {/* Vitals */}
        <Reveal delay={0.08} className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-5 shadow-elevation-1">
          <SectionHeader title="Latest Vitals" subtitle={lastVitalAt ? `Last recorded: ${relativeTime(lastVitalAt)}` : 'No vitals recorded yet'} />
          {vitals.length === 0 ? (
            <div className="p-8 text-center rounded-xl bg-neutral-50 dark:bg-neutral-800/50">
              <p className="text-2xl mb-1">🩺</p>
              <p className="text-sm text-neutral-600 dark:text-neutral-400">Your nurse's latest readings will appear here.</p>
            </div>
          ) : (
            <motion.div className="space-y-3" variants={staggerContainer} initial="hidden" animate="show">
              {vitals.map((v) => (
                <motion.div key={v.name} variants={{ hidden: { opacity: 0, y: 8 }, show: { opacity: 1, y: 0 } }} className="flex items-center justify-between p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/50">
                  <div className="flex items-center gap-2.5">
                    <span className="text-lg">{v.icon}</span>
                    <span className="text-xs font-medium text-neutral-600 dark:text-neutral-400">{v.name}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold font-mono text-secondary-600 dark:text-secondary-400">{v.value}</span>
                    <span className="text-[10px] text-neutral-400">{v.unit}</span>
                    <motion.div
                      className="w-1.5 h-1.5 rounded-full bg-secondary-500"
                      animate={{ opacity: [1, 0.3, 1], scale: [1, 1.3, 1] }}
                      transition={{ duration: 2.2, repeat: Infinity, ease: 'easeInOut' }}
                    />
                  </div>
                </motion.div>
              ))}
            </motion.div>
          )}
        </Reveal>
      </div>

      {/* Bottom grid */}
      <div className="grid lg:grid-cols-2 gap-6">
        {/* Lab Results */}
        <Reveal className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-5 shadow-elevation-1">
          <SectionHeader title="Recent Lab Results" subtitle="Latest test results" action={<button onClick={() => navigate('/patient/lab-results')} className="text-xs font-semibold text-primary-600 dark:text-primary-400 hover:underline">View All</button>} />
          {(data.labResults || []).length === 0 ? (
            <div className="p-8 text-center rounded-xl bg-neutral-50 dark:bg-neutral-800/50">
              <p className="text-2xl mb-1">🧪</p>
              <p className="text-sm text-neutral-600 dark:text-neutral-400">No lab results available yet.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {(data.labResults || []).slice(0, 4).map((lab) => (
                <motion.div
                  key={lab.id}
                  layout
                  whileHover={{ x: 3 }}
                  onClick={() => navigate('/patient/lab-results')}
                  className="flex items-center gap-3 p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/50 hover:bg-purple-50 dark:hover:bg-purple-950/20 transition-colors cursor-pointer"
                >
                  <div className="w-9 h-9 rounded-xl bg-purple-100 dark:bg-purple-900/40 flex items-center justify-center flex-shrink-0">
                    <svg className="w-4 h-4 text-purple-600 dark:text-purple-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
                    </svg>
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-neutral-800 dark:text-neutral-100 truncate">{lab.testName}</p>
                    <p className="text-xs text-neutral-500 dark:text-neutral-400">{formatDate(lab.testDate)}</p>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    {hasFlag(lab.results) && <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-accent-100 text-accent-700 dark:bg-accent-900/40 dark:text-accent-300">⚠ Flag</span>}
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${statusColors[lab.status] || 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300'}`}>{lab.status.toLowerCase()}</span>
                  </div>
                </motion.div>
              ))}
            </div>
          )}
        </Reveal>

        {/* Messages + Prescriptions */}
        <div className="space-y-4">
          <Reveal className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-5 shadow-elevation-1">
            <SectionHeader title="Messages" subtitle="From your care team" action={<button onClick={() => navigate('/patient/messages')} className="text-xs font-semibold text-primary-600 dark:text-primary-400 hover:underline">View All</button>} />
            {(data.recentMessages || []).length === 0 ? (
              <div className="p-6 text-center rounded-xl bg-neutral-50 dark:bg-neutral-800/50">
                <p className="text-sm text-neutral-600 dark:text-neutral-400">No messages yet.</p>
              </div>
            ) : (
              <div className="space-y-2">
                {(data.recentMessages || []).slice(0, 3).map((msg) => (
                  <motion.div
                    key={msg.id}
                    whileHover={{ x: 3 }}
                    onClick={() => navigate('/patient/messages')}
                    className={`flex items-start gap-3 p-3 rounded-xl transition-colors cursor-pointer ${!msg.isRead ? 'bg-blue-50 dark:bg-blue-950/20' : 'bg-neutral-50 dark:bg-neutral-800/50 hover:bg-neutral-100 dark:hover:bg-neutral-800'}`}
                  >
                    <div className="w-8 h-8 rounded-xl bg-blue-100 dark:bg-blue-900/40 flex items-center justify-center text-sm flex-shrink-0">👨‍⚕️</div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between mb-0.5">
                        <p className="text-xs font-semibold text-neutral-800 dark:text-neutral-100">{fullName(msg.sender, 'Care team')}</p>
                        <span className="text-[10px] text-neutral-400">{relativeTime(msg.createdAt)}</span>
                      </div>
                      <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate">{msg.subject || msg.content}</p>
                    </div>
                    {!msg.isRead && <div className="w-2 h-2 rounded-full bg-blue-500 flex-shrink-0 mt-1" />}
                  </motion.div>
                ))}
              </div>
            )}
          </Reveal>

          <Reveal delay={0.08} className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-5 shadow-elevation-1">
            <SectionHeader title="Active Prescriptions" action={<button onClick={() => navigate('/patient/prescriptions')} className="text-xs font-semibold text-primary-600 dark:text-primary-400 hover:underline">View All</button>} />
            {activeRx.length === 0 ? (
              <div className="p-6 text-center rounded-xl bg-neutral-50 dark:bg-neutral-800/50">
                <p className="text-sm text-neutral-600 dark:text-neutral-400">No active prescriptions.</p>
              </div>
            ) : (
              <div className="space-y-2">
                {activeRx.slice(0, 3).map((rx) => {
                  const daysLeft = rx.endDate ? Math.ceil((new Date(rx.endDate).getTime() - Date.now()) / 86400000) : null;
                  return (
                    <motion.div key={rx.id} whileHover={{ x: 3 }} className="flex items-center gap-3 p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/50">
                      <div className="w-8 h-8 rounded-xl bg-emerald-100 dark:bg-emerald-900/40 flex items-center justify-center text-sm flex-shrink-0">💊</div>
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-semibold text-neutral-800 dark:text-neutral-100 truncate">{rx.medicationName} {rx.dosage}</p>
                        <p className="text-[10px] text-neutral-500 dark:text-neutral-400">{rx.frequency}</p>
                      </div>
                      <div className="text-right flex-shrink-0">
                        {daysLeft !== null ? (
                          <p className={`text-xs font-bold ${daysLeft <= 7 ? 'text-accent-600 dark:text-accent-400' : 'text-neutral-600 dark:text-neutral-400'}`}>
                            <AnimatedNumber value={Math.max(daysLeft, 0)} suffix="d left" />
                          </p>
                        ) : (
                          <p className="text-xs font-bold text-neutral-600 dark:text-neutral-400">Ongoing</p>
                        )}
                        <p className="text-[10px] text-neutral-400">since {formatDate(rx.startDate)}</p>
                      </div>
                    </motion.div>
                  );
                })}
              </div>
            )}
          </Reveal>
        </div>
      </div>
    </div>
  );
};
