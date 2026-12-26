import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useReducedMotion } from 'framer-motion';
import { useAuth } from '../../context/AuthContext';
import { useApi } from '../../hooks/useApi';
import {
  ActivityLogItem,
  AdminDashboardData,
  Role,
  SystemMonitorData,
  apiMessage,
  dashboardService,
  fullName,
  systemService,
  userService,
} from '../../services/emrService';
import { SectionHeader } from '../../components/dashboard/SectionHeader';
import { EmptyState } from '../../components/dashboard/EmptyState';
import { getClinicBrandName } from '../../utils/clinicBrand';
import { useToast, ToastContainer } from '../../components/Toast';
import {
  AmbientOrbs,
  AnimatedNumber,
  AnimatePresence,
  EASE_OUT,
  ErrorPanel,
  fadeUp,
  motion,
  PageLoader,
  PageTransition,
  Reveal,
  staggerContainer,
} from '../../components/motion';

const roleColors: Record<string, string> = {
  DOCTOR: 'bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300',
  NURSE: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300',
  PATIENT: 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300',
  ADMIN: 'bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-300',
};

const statusColors: Record<string, string> = {
  ACTIVE: 'bg-secondary-100 text-secondary-700 dark:bg-secondary-900/40 dark:text-secondary-300',
  INACTIVE: 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400',
};

const actionIcon = (action: string): string => {
  const a = (action || '').toUpperCase();
  if (a.includes('LOGIN_FAILED') || a.includes('FAILED') || a.includes('LOCKED')) return '⚠️';
  if (a.includes('LOGOUT')) return '🚪';
  if (a.includes('LOGIN')) return '🔐';
  if (a.includes('VITAL')) return '📊';
  if (a.includes('LAB')) return '🔬';
  if (a.includes('APPOINTMENT')) return '📅';
  if (a.includes('MESSAGE')) return '✉️';
  if (a.includes('BACKUP')) return '💾';
  if (a.includes('DELET') || a.includes('DEACTIVAT') || a.includes('REVOK')) return '🗑️';
  if (a.includes('CREAT')) return '✅';
  if (a.includes('UPDAT') || a.includes('RESET')) return '✏️';
  return '⚙️';
};

const timeAgo = (iso: string): string => {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '';
  const diff = Math.max(0, Math.round((Date.now() - then) / 1000));
  if (diff < 60) return 'just now';
  if (diff < 3600) return `${Math.floor(diff / 60)} min ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
};

const inputCls =
  'w-full px-3 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-sm text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500/40 focus:border-orange-400 transition-all';

const StatCardAnimated: React.FC<{
  title: string;
  value: number;
  subtitle?: string;
  icon: React.ReactNode;
  gradient: string;
}> = ({ title, value, subtitle, icon, gradient }) => (
  <div className="group relative overflow-hidden rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-100 dark:border-neutral-800 p-5 shadow-elevation-1 hover:shadow-elevation-3 transition-all duration-300">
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
  </div>
);

interface CreateFormState {
  firstName: string;
  lastName: string;
  email: string;
  role: Role;
}

const emptyCreateForm: CreateFormState = { firstName: '', lastName: '', email: '', role: 'PATIENT' };

export const AdminDashboard: React.FC = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const reduce = useReducedMotion();

  const dash = useApi<AdminDashboardData>(() => dashboardService.get());
  const mon = useApi<SystemMonitorData>(() => systemService.monitor());

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newUser, setNewUser] = useState<CreateFormState>(emptyCreateForm);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ email: string; tempPassword: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const reloadAll = () => {
    void dash.reload();
    void mon.reload();
  };

  const loading = (dash.loading && !dash.data) || (mon.loading && !mon.data);
  const error = dash.error || mon.error;

  const openCreate = () => {
    setNewUser(emptyCreateForm);
    setCreateError(null);
    setCreated(null);
    setShowCreateModal(true);
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setCreateError(null);
    try {
      const res = await userService.create({
        firstName: newUser.firstName.trim(),
        lastName: newUser.lastName.trim(),
        email: newUser.email.trim(),
        role: newUser.role,
      });
      const tempPassword: string = res?.data?.tempPassword || '';
      setCreated({ email: res?.data?.user?.email || newUser.email, tempPassword });
      toast.success(res?.message || 'User created successfully.');
      void dash.reload();
    } catch (err) {
      const msg = apiMessage(err, 'Failed to create user. Please try again.');
      setCreateError(msg);
      toast.error(msg);
    } finally {
      setCreating(false);
    }
  };

  if (loading) {
    return (
      <PageTransition>
        <PageLoader label="Loading admin overview…" />
      </PageTransition>
    );
  }

  if (error && !dash.data) {
    return (
      <PageTransition>
        <ErrorPanel message={error} onRetry={reloadAll} />
      </PageTransition>
    );
  }

  const stats = dash.data?.stats;
  const recentUsers = dash.data?.recentUsers ?? [];
  const recentActivity = dash.data?.recentActivity ?? [];
  const monitor = mon.data;
  const metrics = monitor?.metrics ?? {};

  const apiAvgMs = Number(metrics.apiAvgMs ?? 0);
  const dbStatus = String(metrics.dbStatus ?? 'unknown');
  const storagePercent = Number(metrics.storagePercent ?? 0);
  const activeSessions = Number(metrics.activeSessions ?? stats?.activeSessions ?? 0);

  const overall = monitor?.overall ?? 'unknown';

  const healthCards: Array<{ label: string; value: string; icon: string; good: boolean }> = [
    { label: 'API Response', value: `${apiAvgMs}ms`, icon: '⚡', good: true },
    { label: 'Database', value: dbStatus === 'operational' ? 'Connected' : dbStatus === 'unknown' ? '—' : 'Down', icon: '🗄️', good: dbStatus === 'operational' },
    { label: 'Storage', value: `${storagePercent}% used`, icon: '💾', good: storagePercent < 90 },
    { label: 'Active Sessions', value: String(activeSessions), icon: '🔐', good: true },
  ];

  return (
    <PageTransition className="space-y-6">
      {/* Welcome banner */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-orange-500 to-amber-400 p-6 text-white shadow-elevation-3">
        <AmbientOrbs />
        <div className="relative">
          <p className="text-orange-100 text-sm font-medium mb-1">{getClinicBrandName(user?.organisation)} · System Administrator ⚙️</p>
          <h1 className="text-2xl font-bold font-headline mb-1">{user?.firstName} {user?.lastName}</h1>
          <p className="text-orange-100 text-sm">
            {stats
              ? `${stats.activeUsers} active users · ${stats.appointmentsToday} appointments today${monitor ? ` · system is ${overall}` : ''}`
              : 'Chapter overview unavailable.'}
          </p>
        </div>
        <div className="relative mt-4 flex flex-wrap gap-3">
          <div className="flex items-center gap-2 bg-white/20 backdrop-blur-sm rounded-xl px-3 py-2">
            <span className="text-sm">👤</span>
            <span className="text-xs font-medium"><AnimatedNumber value={stats?.totalUsers ?? 0} /> total users</span>
          </div>
          <div className="flex items-center gap-2 bg-white/20 backdrop-blur-sm rounded-xl px-3 py-2">
            <span className="text-sm">🔐</span>
            <span className="text-xs font-medium"><AnimatedNumber value={stats?.activeSessions ?? 0} /> active sessions</span>
          </div>
          <div className="flex items-center gap-2 bg-white/20 backdrop-blur-sm rounded-xl px-3 py-2">
            <span className="text-sm">📈</span>
            <span className="text-xs font-medium"><AnimatedNumber value={stats?.eventsToday ?? 0} /> events today</span>
          </div>
          <div className="flex items-center gap-2 bg-white/20 backdrop-blur-sm rounded-xl px-3 py-2">
            <span className="text-sm">📅</span>
            <span className="text-xs font-medium"><AnimatedNumber value={stats?.appointmentsToday ?? 0} /> appointments today</span>
          </div>
        </div>
      </div>

      {error && <ErrorPanel message={error} onRetry={reloadAll} />}

      {/* Stats */}
      <motion.div
        className="grid grid-cols-2 lg:grid-cols-4 gap-4"
        variants={staggerContainer}
        initial={reduce ? false : 'hidden'}
        animate="show"
      >
        <motion.div variants={fadeUp}>
          <StatCardAnimated
            title="Total Users"
            value={stats?.totalUsers ?? 0}
            subtitle={`${stats?.activeUsers ?? 0} active`}
            gradient="from-orange-500 to-amber-400"
            icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" /></svg>}
          />
        </motion.div>
        <motion.div variants={fadeUp}>
          <StatCardAnimated
            title="Active Sessions"
            value={stats?.activeSessions ?? 0}
            subtitle="Logged in now"
            gradient="from-secondary-500 to-green-400"
            icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" /></svg>}
          />
        </motion.div>
        <motion.div variants={fadeUp}>
          <StatCardAnimated
            title="Activity Logs"
            value={stats?.eventsToday ?? 0}
            subtitle="Today's events"
            gradient="from-blue-500 to-cyan-400"
            icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-3 7h3m-3 4h3m-6-4h.01M9 16h.01" /></svg>}
          />
        </motion.div>
        <motion.div variants={fadeUp}>
          <StatCardAnimated
            title="Failed Logins"
            value={stats?.failedLogins24h ?? 0}
            subtitle="Last 24 hours"
            gradient="from-accent-500 to-red-400"
            icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" /></svg>}
          />
        </motion.div>
      </motion.div>

      {/* Main grid */}
      <div className="grid lg:grid-cols-3 gap-6">
        {/* User management */}
        <div className="lg:col-span-2 bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-5 shadow-elevation-1">
          <SectionHeader
            title="User Management"
            subtitle="Most recently created accounts"
            action={
              <div className="flex items-center gap-2">
                <Link
                  to="/admin/users"
                  className="px-3 py-1.5 rounded-xl text-xs font-semibold text-neutral-600 dark:text-neutral-300 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-all"
                >
                  Manage
                </Link>
                <button
                  onClick={openCreate}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-white bg-gradient-to-r from-orange-500 to-amber-400 hover:from-orange-600 hover:to-amber-500 shadow-elevation-1 hover:shadow-elevation-2 transition-all duration-200 hover:scale-[1.03]"
                >
                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                  </svg>
                  Create User
                </button>
              </div>
            }
          />
          {recentUsers.length === 0 ? (
            <EmptyState icon="👤" title="No users yet" description="Create the first account to get started." />
          ) : (
            <motion.div className="space-y-2" variants={staggerContainer} initial={reduce ? false : 'hidden'} animate="show">
              {recentUsers.map((u) => (
                <motion.div
                  key={u.id}
                  variants={fadeUp}
                  className="flex items-center gap-3 p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/50 hover:bg-orange-50 dark:hover:bg-orange-950/20 transition-colors group"
                >
                  <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-orange-400 to-amber-300 flex items-center justify-center text-white font-bold text-xs flex-shrink-0">
                    {(u.firstName?.[0] ?? '')}{(u.lastName?.[0] ?? '')}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-neutral-800 dark:text-neutral-100 truncate">{u.firstName} {u.lastName}</p>
                    <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate">{u.email}</p>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${roleColors[u.role] ?? 'bg-neutral-100 text-neutral-600'}`}>{u.role}</span>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${statusColors[u.status] ?? 'bg-neutral-100 text-neutral-600'}`}>{u.status}</span>
                  </div>
                  <Link
                    to="/admin/users"
                    title="Manage user"
                    className="w-7 h-7 rounded-lg flex items-center justify-center text-neutral-400 hover:text-primary-500 hover:bg-primary-50 dark:hover:bg-primary-950/30 transition-all flex-shrink-0 opacity-0 group-hover:opacity-100"
                  >
                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>
                  </Link>
                </motion.div>
              ))}
            </motion.div>
          )}
        </div>

        {/* Activity log */}
        <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-5 shadow-elevation-1">
          <SectionHeader title="Activity Log" subtitle="Real-time events" />
          {recentActivity.length === 0 ? (
            <EmptyState icon="📋" title="No activity yet" description="Events will appear here as users work in the system." />
          ) : (
            <div className="space-y-2">
              {recentActivity.map((log: ActivityLogItem) => (
                <div key={log.id} className="flex items-start gap-2.5 p-2.5 rounded-xl hover:bg-neutral-50 dark:hover:bg-neutral-800/50 transition-colors">
                  <span className="text-base flex-shrink-0 mt-0.5">{actionIcon(log.action)}</span>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-semibold text-neutral-700 dark:text-neutral-200 truncate">{fullName(log.user, 'System')}</p>
                    <p className="text-[10px] font-mono text-neutral-500 dark:text-neutral-400 truncate">{log.action}{log.resource ? ` · ${log.resource}` : ''}</p>
                    <p className="text-[10px] text-neutral-400">{timeAgo(log.createdAt)}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
          <button
            onClick={() => navigate('/admin/activity')}
            className="w-full mt-3 py-2 rounded-xl text-xs font-semibold text-orange-600 dark:text-orange-400 bg-orange-50 dark:bg-orange-950/20 hover:bg-orange-100 dark:hover:bg-orange-950/40 transition-colors"
          >
            View Full Log
          </button>
        </div>
      </div>

      {/* System health */}
      <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-5 shadow-elevation-1">
        <SectionHeader
          title="System Health"
          subtitle={`Real-time monitoring${monitor?.generatedAt ? ` · updated ${new Date(monitor.generatedAt).toLocaleTimeString()}` : ''}`}
          action={
            <button
              onClick={reloadAll}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-neutral-600 dark:text-neutral-300 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-all"
            >
              <svg className={`w-3.5 h-3.5 ${mon.loading || dash.loading ? 'animate-spin' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              Refresh
            </button>
          }
        />
        {mon.loading && !mon.data ? (
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-20 rounded-xl bg-neutral-200/70 dark:bg-neutral-800 animate-pulse" />
            ))}
          </div>
        ) : mon.error && !mon.data ? (
          <ErrorPanel message={mon.error} onRetry={() => void mon.reload()} />
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {healthCards.map((metric, i) => (
              <Reveal key={metric.label} delay={i * 0.06}>
                <div className="flex items-center gap-3 p-4 rounded-xl bg-secondary-50 dark:bg-secondary-950/20 border border-secondary-100 dark:border-secondary-900/40">
                  <span className="text-2xl">{metric.icon}</span>
                  <div>
                    <p className="text-xs text-neutral-500 dark:text-neutral-400">{metric.label}</p>
                    <p className="text-sm font-bold text-neutral-800 dark:text-neutral-100">{metric.value}</p>
                  </div>
                  <div className={`ml-auto w-2 h-2 rounded-full animate-pulse ${metric.good ? 'bg-secondary-500' : 'bg-accent-500'}`} />
                </div>
              </Reveal>
            ))}
          </div>
        )}
      </div>

      {/* Create User Modal */}
      <AnimatePresence>
        {showCreateModal && (
          <motion.div
            className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4"
            initial={reduce ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={() => setShowCreateModal(false)}
          >
            <motion.div
              className="bg-white dark:bg-neutral-900 rounded-2xl shadow-elevation-4 w-full max-w-md border border-neutral-100 dark:border-neutral-800"
              initial={reduce ? false : { opacity: 0, y: 18, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 10, scale: 0.98 }}
              transition={{ duration: 0.25, ease: EASE_OUT }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="p-6 border-b border-neutral-100 dark:border-neutral-800 flex items-center justify-between">
                <h3 className="font-bold text-neutral-900 dark:text-white">Create New User</h3>
                <button onClick={() => setShowCreateModal(false)} className="w-8 h-8 rounded-xl flex items-center justify-center text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-all">
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                </button>
              </div>

              {created ? (
                <div className="p-6 space-y-4">
                  <div className="text-center">
                    <div className="w-16 h-16 rounded-full bg-secondary-100 dark:bg-secondary-900/40 flex items-center justify-center mx-auto mb-4">
                      <svg className="w-8 h-8 text-secondary-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                      </svg>
                    </div>
                    <p className="font-semibold text-neutral-800 dark:text-neutral-100">User Created!</p>
                    <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">Credentials sent to {created.email}</p>
                  </div>
                  <div className="bg-orange-50 dark:bg-orange-950/20 border border-orange-200 dark:border-orange-800/50 rounded-2xl p-4">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">Temp Password</span>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-mono font-bold text-orange-700 dark:text-orange-300 bg-white dark:bg-neutral-800 px-2 py-1 rounded-lg border border-orange-200 dark:border-orange-800/50">
                          {created.tempPassword || '(not returned)'}
                        </span>
                        {created.tempPassword && (
                          <button
                            onClick={() => {
                              navigator.clipboard.writeText(created.tempPassword);
                              setCopied(true);
                              setTimeout(() => setCopied(false), 2000);
                            }}
                            className="w-8 h-8 rounded-lg flex items-center justify-center text-neutral-400 hover:text-orange-600 hover:bg-orange-100 dark:hover:bg-orange-950/40 transition-all"
                            title="Copy password"
                          >
                            {copied ? (
                              <svg className="w-4 h-4 text-green-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg>
                            ) : (
                              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" /></svg>
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                  <p className="text-xs text-amber-700 dark:text-amber-300">⚠️ <strong>Save this password now.</strong> It won't be shown again.</p>
                  <button
                    onClick={() => setShowCreateModal(false)}
                    className="w-full py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-orange-500 to-amber-400 hover:from-orange-600 hover:to-amber-500 transition-all"
                  >
                    Done
                  </button>
                </div>
              ) : (
                <form onSubmit={handleCreateUser} className="p-6 space-y-4">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-400 mb-1.5">First Name *</label>
                      <input required value={newUser.firstName} onChange={(e) => setNewUser({ ...newUser, firstName: e.target.value })} placeholder="John" className={inputCls} />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-400 mb-1.5">Last Name *</label>
                      <input required value={newUser.lastName} onChange={(e) => setNewUser({ ...newUser, lastName: e.target.value })} placeholder="Doe" className={inputCls} />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-400 mb-1.5">Email Address *</label>
                    <input required type="email" value={newUser.email} onChange={(e) => setNewUser({ ...newUser, email: e.target.value })} placeholder="user@example.com" className={inputCls} />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-400 mb-1.5">Role *</label>
                    <select value={newUser.role} onChange={(e) => setNewUser({ ...newUser, role: e.target.value as Role })} className={inputCls}>
                      <option value="PATIENT">Patient</option>
                      <option value="NURSE">Nurse</option>
                      <option value="DOCTOR">Doctor</option>
                      <option value="ADMIN">Admin</option>
                    </select>
                  </div>
                  <div className="p-3 rounded-xl bg-primary-50 dark:bg-primary-950/20 border border-primary-100 dark:border-primary-900/40">
                    <p className="text-xs text-primary-700 dark:text-primary-300">
                      🔐 A temporary password will be auto-generated and emailed to the user.
                    </p>
                  </div>
                  {createError && (
                    <div className="p-3 rounded-xl bg-error-50 dark:bg-error-950/30 border border-error-200 dark:border-error-900/60">
                      <p className="text-xs text-error-700 dark:text-error-300">{createError}</p>
                    </div>
                  )}
                  <div className="flex gap-3 pt-2">
                    <button type="button" onClick={() => setShowCreateModal(false)} className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-neutral-600 dark:text-neutral-300 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-all">Cancel</button>
                    <button type="submit" disabled={creating} className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-orange-500 to-amber-400 hover:from-orange-600 hover:to-amber-500 shadow-elevation-2 transition-all disabled:opacity-60">
                      {creating ? 'Creating...' : 'Create User'}
                    </button>
                  </div>
                </form>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <ToastContainer toasts={toast.toasts} onClose={toast.removeToast} />
    </PageTransition>
  );
};
