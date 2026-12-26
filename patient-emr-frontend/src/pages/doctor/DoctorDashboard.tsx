import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { getClinicBrandName } from '../../utils/clinicBrand';
import { EmptyState } from '../../components/dashboard/EmptyState';
import { SectionHeader } from '../../components/dashboard/SectionHeader';
import {
  AnimatedNumber,
  ErrorPanel,
  MotionCard,
  PageLoader,
  PageTransition,
  Reveal,
  fadeUp,
  motion,
  staggerContainer,
} from '../../components/motion';
import { useLiveData } from '../../hooks/useLiveData';
import {
  dashboardService,
  labService,
  patientService,
  fullName,
  parseLabResults,
  DoctorDashboardData,
  LabResult,
  UserBrief,
} from '../../services/emrService';

interface DashboardBundle {
  dash: DoctorDashboardData;
  patients: UserBrief[];
  pendingLabs: LabResult[];
}

const aptStatusStyles: Record<string, string> = {
  SCHEDULED: 'bg-primary-100 text-primary-700 dark:bg-primary-900/40 dark:text-primary-300',
  CONFIRMED: 'bg-primary-100 text-primary-700 dark:bg-primary-900/40 dark:text-primary-300',
  COMPLETED: 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400',
  CANCELLED: 'bg-error-100 text-error-700 dark:bg-error-900/40 dark:text-error-300',
  NO_SHOW: 'bg-accent-100 text-accent-700 dark:bg-accent-900/40 dark:text-accent-300',
};

const fmtTime = (d: string) => new Date(d).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });

const fmtDate = (d?: string) =>
  d ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '—';

const ageOf = (dob?: string | null) =>
  dob ? Math.max(0, Math.floor((Date.now() - new Date(dob).getTime()) / 31557600000)) : null;

const initials = (name: string) =>
  name.split(' ').map((n) => n[0]).join('').slice(0, 2).toUpperCase() || '?';

const isAbnormalLab = (lab: LabResult) =>
  Object.values(parseLabResults(lab.results)).some((v) => v.flag && v.flag !== 'normal' && v.flag !== '');

const StatTile: React.FC<{
  title: string;
  value: number;
  subtitle?: string;
  icon: React.ReactNode;
  gradient: string;
  onClick?: () => void;
}> = ({ title, value, subtitle, icon, gradient, onClick }) => (
  <MotionCard
    onClick={onClick}
    className={`group relative overflow-hidden rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-100 dark:border-neutral-800 p-5 shadow-elevation-1 hover:shadow-elevation-3 transition-all duration-300 hover:-translate-y-0.5 ${onClick ? 'cursor-pointer' : ''}`}
  >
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
  </MotionCard>
);

export const DoctorDashboard: React.FC = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchQuery, setSearchQuery] = useState('');

  // Poll so newly released lab results appear for review without a manual reload.
  const { data, loading, error, refresh: reload } = useLiveData<DashboardBundle>(async () => {
    const [dash, patients, labs] = await Promise.all([
      dashboardService.get(),
      patientService.list({ limit: 100 }),
      labService.list(),
    ]);
    return {
      dash,
      patients: patients || [],
      pendingLabs: (labs || []).filter((l) => l.status !== 'REVIEWED'),
    };
  }, [], 15000);

  const filteredPatients = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = data?.patients || [];
    if (!q) return list;
    return list.filter((p) => {
      const name = fullName(p, '').toLowerCase();
      const email = (p.email || '').toLowerCase();
      const pid = (p.patientProfile?.patientId || '').toLowerCase();
      const allergies = (p.patientProfile?.allergies || '').toLowerCase();
      return name.includes(q) || email.includes(q) || pid.includes(q) || allergies.includes(q);
    });
  }, [data?.patients, searchQuery]);

  if (loading) return <PageLoader label="Loading your dashboard…" />;
  if (error || !data) return <ErrorPanel message={error || 'Dashboard unavailable.'} onRetry={() => { void reload(false); }} />;

  const { dash, pendingLabs } = data;
  const todayTotal = dash.todayAppointments.length;
  const remainingToday = dash.todayAppointments.filter(
    (a) => a.status !== 'COMPLETED' && a.status !== 'CANCELLED' && a.status !== 'NO_SHOW'
  ).length;
  const upcomingToday = [...dash.todayAppointments]
    .sort((a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime())
    .filter((a) => a.status !== 'COMPLETED' && a.status !== 'CANCELLED' && a.status !== 'NO_SHOW');
  const confirmedCount = dash.todayAppointments.filter((a) => a.status === 'CONFIRMED' || a.status === 'SCHEDULED').length;
  const hasAbnormal = pendingLabs.some(isAbnormalLab);

  return (
    <PageTransition>
      <div className="space-y-6">
        {/* Welcome banner */}
        <Reveal>
          <div className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-purple-500 to-indigo-400 p-6 text-white shadow-elevation-3">
            <div className="absolute -top-8 -right-8 w-40 h-40 rounded-full bg-white/10 blur-2xl" />
            <div className="relative">
              <p className="text-purple-100 text-sm font-medium mb-1">{getClinicBrandName(user?.organisation)} · Welcome back, Doctor 👨‍⚕️</p>
              <h1 className="text-2xl font-bold font-headline mb-1">Dr. {user?.firstName} {user?.lastName}</h1>
              <p className="text-purple-100 text-sm">
                You have {todayTotal} appointment{todayTotal === 1 ? '' : 's'} scheduled today.
              </p>
            </div>
            <div className="relative mt-4 flex flex-wrap gap-3">
              <div className="flex items-center gap-2 bg-white/20 backdrop-blur-sm rounded-xl px-3 py-2">
                <span className="text-sm">👥</span>
                <span className="text-xs font-medium">{dash.totalPatients} active patient{dash.totalPatients === 1 ? '' : 's'}</span>
              </div>
              <div className="flex items-center gap-2 bg-white/20 backdrop-blur-sm rounded-xl px-3 py-2">
                <span className="text-sm">🔬</span>
                <span className="text-xs font-medium">{dash.pendingLabs} lab{dash.pendingLabs === 1 ? '' : 's'} to review</span>
              </div>
              <div className="flex items-center gap-2 bg-white/20 backdrop-blur-sm rounded-xl px-3 py-2">
                <span className="text-sm">📝</span>
                <span className="text-xs font-medium">{dash.unreadMessages} unread message{dash.unreadMessages === 1 ? '' : 's'}</span>
              </div>
            </div>
          </div>
        </Reveal>

        {/* Stats */}
        <motion.div
          variants={staggerContainer}
          initial="hidden"
          animate="show"
          className="grid grid-cols-2 lg:grid-cols-4 gap-4"
        >
          <StatTile
            title="Today's Patients"
            value={todayTotal}
            subtitle={`${remainingToday} remaining`}
            onClick={() => navigate('/doctor/schedule')}
            icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" /></svg>}
            gradient="from-purple-500 to-indigo-400"
          />
          <StatTile
            title="Total Patients"
            value={dash.totalPatients}
            subtitle="Under active care"
            onClick={() => navigate('/doctor/patients')}
            icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z" /></svg>}
            gradient="from-blue-500 to-cyan-400"
          />
          <StatTile
            title="Pending Labs"
            value={dash.pendingLabs}
            subtitle={hasAbnormal ? 'Contains abnormal values' : 'Awaiting your review'}
            onClick={() => navigate('/doctor/lab-results')}
            icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19.428 15.428a2 2 0 00-1.022-.547l-2.387-.477a6 6 0 00-3.86.517l-.318.158a6 6 0 01-3.86.517L6.05 15.21a2 2 0 00-1.806.547M8 4h8l-1 1v5.172a2 2 0 00.586 1.414l5 5c1.26 1.26.367 3.414-1.415 3.414H4.828c-1.782 0-2.674-2.154-1.414-3.414l5-5A2 2 0 009 10.172V5L8 4z" /></svg>}
            gradient="from-orange-500 to-amber-400"
          />
          <StatTile
            title="Consultations Today"
            value={dash.consultationsToday}
            subtitle={`${dash.completedToday} completed`}
            onClick={() => navigate('/doctor/consultations')}
            icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>}
            gradient="from-emerald-500 to-teal-400"
          />
        </motion.div>

        {/* Main grid */}
        <div className="grid lg:grid-cols-3 gap-6">
          {/* Patient list */}
          <Reveal className="lg:col-span-2" delay={0.05}>
            <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-5 shadow-elevation-1 h-full">
              <SectionHeader
                title="My Patients"
                subtitle="Search and manage patient records"
                action={
                  <button onClick={() => navigate('/doctor/patients')} className="text-xs font-semibold text-purple-600 dark:text-purple-400 hover:underline">
                    View All
                  </button>
                }
              />
              {/* Search */}
              <div className="relative mb-4">
                <svg className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                </svg>
                <input
                  type="text"
                  placeholder="Search patients by name, ID or allergy..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-9 pr-4 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-sm text-neutral-900 dark:text-white placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-purple-500/40 focus:border-purple-400 transition-all"
                />
              </div>
              {filteredPatients.length === 0 ? (
                <EmptyState
                  icon="👥"
                  title={data.patients.length === 0 ? 'No patients yet' : 'No matching patients'}
                  description={data.patients.length === 0 ? 'Registered patients will appear here.' : 'Try a different name or patient ID.'}
                />
              ) : (
                <motion.div variants={staggerContainer} initial="hidden" animate="show" className="space-y-2">
                  {filteredPatients.slice(0, 6).map((patient) => {
                    const name = fullName(patient);
                    const age = ageOf(patient.dateOfBirth);
                    const latest = patient.patientProfile?.bloodType;
                    return (
                      <motion.div key={patient.id} variants={fadeUp}>
                        <MotionCard
                          onClick={() => navigate('/doctor/patients')}
                          className="flex items-center gap-3 p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/50 hover:bg-purple-50 dark:hover:bg-purple-950/20 transition-colors cursor-pointer group"
                        >
                          <div className="w-10 h-10 rounded-xl bg-purple-100 dark:bg-purple-900/40 flex items-center justify-center font-bold text-purple-600 dark:text-purple-400 text-sm flex-shrink-0">
                            {initials(name)}
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-semibold text-neutral-800 dark:text-neutral-100 truncate">{name}</p>
                            <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
                              {patient.patientProfile?.patientId || patient.email || 'Patient'}
                              {age != null ? ` · Age ${age}` : ''}
                            </p>
                          </div>
                          <div className="text-right flex-shrink-0">
                            {latest ? (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300">
                                Blood {latest}
                              </span>
                            ) : (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400">
                                Patient
                              </span>
                            )}
                          </div>
                          <svg className="w-4 h-4 text-neutral-300 dark:text-neutral-600 group-hover:text-purple-400 transition-colors flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                          </svg>
                        </MotionCard>
                      </motion.div>
                    );
                  })}
                </motion.div>
              )}
            </div>
          </Reveal>

          {/* Today's schedule */}
          <Reveal delay={0.1}>
            <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-5 shadow-elevation-1 h-full">
              <SectionHeader
                title="Today's Schedule"
                subtitle={new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })}
              />
              {upcomingToday.length === 0 ? (
                <EmptyState icon="🗓️" title="Nothing left today" description="You have no more appointments scheduled for today." />
              ) : (
                <div className="space-y-3">
                  {upcomingToday.map((slot) => (
                    <MotionCard
                      key={slot.id}
                      onClick={() => navigate('/doctor/schedule')}
                      className="flex items-start gap-3 p-3 rounded-xl transition-colors cursor-pointer bg-purple-50 dark:bg-purple-950/20 border border-purple-100 dark:border-purple-900/40"
                    >
                      <div className="text-right flex-shrink-0 w-12">
                        <p className="text-xs font-bold text-neutral-700 dark:text-neutral-200">{fmtTime(slot.scheduledAt)}</p>
                        <p className="text-[10px] text-neutral-400">{slot.duration} min</p>
                      </div>
                      <div className="w-0.5 self-stretch rounded-full flex-shrink-0 bg-purple-400" />
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-semibold text-neutral-800 dark:text-neutral-100 truncate">{fullName(slot.patient, 'Patient')}</p>
                        <p className="text-[10px] text-neutral-500 dark:text-neutral-400 truncate">{slot.reason || 'Consultation'}</p>
                        <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${aptStatusStyles[slot.status] || aptStatusStyles.SCHEDULED}`}>
                          {slot.status.toLowerCase().replace('_', ' ')}
                        </span>
                      </div>
                    </MotionCard>
                  ))}
                  {confirmedCount > 0 && (
                    <p className="text-[11px] text-neutral-400 pt-1">{confirmedCount} confirmed for today</p>
                  )}
                </div>
              )}
            </div>
          </Reveal>
        </div>

        {/* Pending labs */}
        <Reveal delay={0.15}>
          <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-5 shadow-elevation-1">
            <SectionHeader
              title="Lab Results to Review"
              subtitle="Pending your review"
              action={
                <button onClick={() => navigate('/doctor/lab-results')} className="text-xs font-semibold text-purple-600 dark:text-purple-400 hover:underline">
                  View All
                </button>
              }
            />
            {pendingLabs.length === 0 ? (
              <EmptyState icon="🔬" title="All caught up" description="There are no lab results waiting for your review." />
            ) : (
              <motion.div variants={staggerContainer} initial="hidden" animate="show" className="grid sm:grid-cols-3 gap-3">
                {pendingLabs.slice(0, 3).map((lab) => {
                  const abnormal = isAbnormalLab(lab);
                  return (
                    <motion.div key={lab.id} variants={fadeUp}>
                      <MotionCard
                        onClick={() => navigate('/doctor/lab-results')}
                        className={`flex items-center gap-3 p-4 rounded-xl border transition-all cursor-pointer hover:shadow-elevation-2 hover:-translate-y-0.5 ${abnormal ? 'bg-accent-50 dark:bg-accent-950/20 border-accent-200 dark:border-accent-800/50' : 'bg-neutral-50 dark:bg-neutral-800/50 border-neutral-100 dark:border-neutral-800'}`}
                      >
                        <div className={`w-10 h-10 rounded-xl flex items-center justify-center text-lg flex-shrink-0 ${abnormal ? 'bg-accent-100 dark:bg-accent-900/40' : 'bg-purple-100 dark:bg-purple-900/40'}`}>
                          🔬
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-xs font-semibold text-neutral-800 dark:text-neutral-100 truncate">{lab.testName}</p>
                          <p className="text-[10px] text-neutral-500 dark:text-neutral-400 truncate">{fullName(lab.patientProfile?.user, 'Patient')}</p>
                          <div className="flex items-center gap-1.5 mt-1">
                            {abnormal && <span className="text-[10px] font-bold text-accent-600 dark:text-accent-400">⚠ Abnormal</span>}
                            <span className="text-[10px] text-neutral-400">{fmtDate(lab.testDate)}</span>
                          </div>
                        </div>
                      </MotionCard>
                    </motion.div>
                  );
                })}
              </motion.div>
            )}
          </div>
        </Reveal>
      </div>
    </PageTransition>
  );
};
