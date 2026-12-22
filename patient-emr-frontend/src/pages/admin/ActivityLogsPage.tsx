import React, { useEffect, useMemo, useState } from 'react';
import { useReducedMotion } from 'framer-motion';
import { useApi } from '../../hooks/useApi';
import { ActivityLogItem, activityLogService } from '../../services/emrService';
import { SectionHeader } from '../../components/dashboard/SectionHeader';
import { EmptyState } from '../../components/dashboard/EmptyState';
import { useToast, ToastContainer } from '../../components/Toast';
import {
  AnimatedNumber,
  ErrorPanel,
  fadeUp,
  motion,
  PageLoader,
  PageTransition,
  staggerContainer,
} from '../../components/motion';

type ActionCategory = 'LOGIN' | 'LOGOUT' | 'CREATE' | 'UPDATE' | 'DELETE' | 'ERROR' | 'SYSTEM';
type DateRange = 'all' | 'today' | 'week' | 'month';
type PaginationItem = number | 'ellipsis-start' | 'ellipsis-end';

interface LogEntry {
  id: string;
  createdAt: string;
  timestamp: string;
  user: string;
  role: string;
  action: string;
  category: ActionCategory;
  resource: string;
  details: string;
  ip: string;
}

const actionColors: Record<ActionCategory, string> = {
  LOGIN:  'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300',
  LOGOUT: 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400',
  CREATE: 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300',
  UPDATE: 'bg-yellow-100 text-yellow-700 dark:bg-yellow-900/40 dark:text-yellow-300',
  DELETE: 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300',
  ERROR:  'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300',
  SYSTEM: 'bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300',
};

const actionIcons: Record<ActionCategory, string> = {
  LOGIN: '🔐', LOGOUT: '🚪', CREATE: '✅', UPDATE: '✏️', DELETE: '🗑️', ERROR: '⚠️', SYSTEM: '⚙️',
};

const CATEGORIES: ActionCategory[] = ['LOGIN', 'LOGOUT', 'CREATE', 'UPDATE', 'DELETE', 'ERROR', 'SYSTEM'];

const categorizeAction = (raw: string): ActionCategory => {
  const a = (raw || '').toUpperCase();
  if (a.includes('FAIL') || a.includes('ERROR') || a.includes('LOCK')) return 'ERROR';
  if (a.includes('LOGOUT')) return 'LOGOUT';
  if (a.includes('LOGIN')) return 'LOGIN';
  if (a.includes('DELETE') || a.includes('CANCEL') || a.includes('REVOKE')) return 'DELETE';
  if (a.includes('CREATE') || a.includes('ADD') || a.includes('BOOK')) return 'CREATE';
  if (a.includes('UPDATE') || a.includes('EDIT') || a.includes('CHANGE') || a.includes('RESET') || a.includes('SETTING') || a.includes('ACTIVATE') || a.includes('DEACTIVATE')) return 'UPDATE';
  return 'SYSTEM';
};

const parseDetails = (raw: string | null | undefined, action: string): string => {
  if (!raw) return action;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      if (typeof parsed.message === 'string' && parsed.message) return parsed.message;
      const entries = Object.entries(parsed).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`);
      return entries.length ? entries.join(', ') : action;
    }
    return String(parsed);
  } catch {
    return raw;
  }
};

const pad = (n: number) => String(n).padStart(2, '0');
const formatTimestamp = (iso: string): string => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};

const toLogEntry = (l: ActivityLogItem): LogEntry => {
  const action = String(l.action || 'UNKNOWN');
  return {
    id: String(l.id),
    createdAt: l.createdAt,
    timestamp: formatTimestamp(l.createdAt),
    user: l.user ? `${l.user.firstName} ${l.user.lastName}`.trim() || 'System' : 'System',
    role: l.user?.role || 'SYSTEM',
    action,
    category: categorizeAction(action),
    resource: l.resource || '—',
    details: parseDetails(l.details, action),
    ip: l.ipAddress || '—',
  };
};

interface LogsPayload {
  logs: LogEntry[];
  total: number;
  loaded: number;
}

const FETCH_LIMIT = 100;
const MAX_LOGS = 1000;

// The backend endpoint only supports limit/offset (no server-side filters),
// so page through until we have everything (up to MAX_LOGS) and filter locally.
const loadLogs = async (): Promise<LogsPayload> => {
  const all: LogEntry[] = [];
  let total = 0;
  let offset = 0;
  while (all.length < MAX_LOGS) {
    const res = await activityLogService.list({ limit: FETCH_LIMIT, offset });
    total = res?.total ?? all.length + (res?.logs?.length ?? 0);
    const batch = res?.logs ?? [];
    all.push(...batch.map(toLogEntry));
    offset += batch.length;
    if (batch.length < FETCH_LIMIT || offset >= total) break;
  }
  return { logs: all, total: Math.max(total, all.length), loaded: all.length };
};

const PAGE_SIZE = 10;

const StatTile: React.FC<{
  title: string;
  value: number;
  subtitle: string;
  gradient: string;
  icon: React.ReactNode;
}> = ({ title, value, subtitle, gradient, icon }) => (
  <div className="group relative overflow-hidden rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-100 dark:border-neutral-800 p-5 shadow-elevation-1 hover:shadow-elevation-3 transition-all duration-300">
    <div className={`absolute -top-6 -right-6 w-24 h-24 rounded-full bg-gradient-to-br ${gradient} opacity-10 group-hover:opacity-20 transition-opacity duration-300`} />
    <div className="relative flex items-start justify-between">
      <div className="flex-1 min-w-0">
        <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide mb-1">{title}</p>
        <p className="text-2xl font-bold text-neutral-900 dark:text-white font-headline truncate">
          <AnimatedNumber value={value} />
        </p>
        <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 truncate">{subtitle}</p>
      </div>
      <div className={`w-11 h-11 rounded-2xl bg-gradient-to-br ${gradient} flex items-center justify-center shadow-elevation-2 flex-shrink-0 group-hover:scale-110 transition-transform duration-300`}>
        <span className="text-white w-5 h-5 flex items-center justify-center">{icon}</span>
      </div>
    </div>
  </div>
);

const inDateRange = (iso: string, range: DateRange): boolean => {
  if (range === 'all') return true;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return false;
  const now = new Date();
  if (range === 'today') {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    return t >= start;
  }
  if (range === 'week') return t >= now.getTime() - 7 * 24 * 60 * 60 * 1000;
  return t >= now.getTime() - 30 * 24 * 60 * 60 * 1000;
};

const csvCell = (value: unknown): string => {
  const s = value == null ? '' : String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const getPageItems = (current: number, total: number): PaginationItem[] => {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const items: PaginationItem[] = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);
  if (start > 2) items.push('ellipsis-start');
  for (let p = start; p <= end; p++) items.push(p);
  if (end < total - 1) items.push('ellipsis-end');
  items.push(total);
  return items;
};

const REFRESH_MS = 60000;

export const ActivityLogsPage: React.FC = () => {
  const reduce = useReducedMotion();
  const toast = useToast();
  const { data, loading, error, reload } = useApi<LogsPayload>(loadLogs, []);

  const [dateRange, setDateRange] = useState<DateRange>('all');
  const [actionFilter, setActionFilter] = useState<ActionCategory | 'ALL'>('ALL');
  const [userFilter, setUserFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  // Keep the "Live" badge honest: poll the backend while the page is open.
  useEffect(() => {
    const id = setInterval(() => { void reload(); }, REFRESH_MS);
    return () => clearInterval(id);
  }, [reload]);

  const logs = data?.logs ?? [];
  const totalFromServer = data?.total ?? 0;
  const truncated = !!data && data.total > data.loaded;

  const uniqueUsers = useMemo(
    () => ['ALL', ...Array.from(new Set(logs.map((l) => l.user))).sort((a, b) => a.localeCompare(b))],
    [logs],
  );

  const rangeLogs = useMemo(() => logs.filter((l) => inDateRange(l.createdAt, dateRange)), [logs, dateRange]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rangeLogs.filter((l) => {
      const matchAction = actionFilter === 'ALL' || l.category === actionFilter;
      const matchUser = userFilter === 'ALL' || l.user === userFilter;
      const matchSearch =
        !q ||
        l.user.toLowerCase().includes(q) ||
        l.action.toLowerCase().includes(q) ||
        l.resource.toLowerCase().includes(q) ||
        l.details.toLowerCase().includes(q);
      return matchAction && matchUser && matchSearch;
    });
  }, [rangeLogs, actionFilter, userFilter, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginated = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const stats = useMemo(
    () => ({
      total: rangeLogs.length,
      logins: rangeLogs.filter((l) => l.category === 'LOGIN').length,
      changes: rangeLogs.filter((l) => ['CREATE', 'UPDATE', 'DELETE'].includes(l.category)).length,
      errors: rangeLogs.filter((l) => l.category === 'ERROR').length,
    }),
    [rangeLogs],
  );

  const handleExport = () => {
    if (filtered.length === 0) {
      toast.info('There are no logs to export for the current filters.');
      return;
    }
    const header = ['Timestamp', 'User', 'Role', 'Action', 'Category', 'Resource', 'Details', 'IP'];
    const rows = filtered.map((l) =>
      [l.timestamp, l.user, l.role, l.action, l.category, l.resource, l.details, l.ip].map(csvCell).join(','),
    );
    const csv = [header.map(csvCell).join(','), ...rows].join('\r\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `activity-logs-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast.success(`Exported ${filtered.length} log${filtered.length === 1 ? '' : 's'} to CSV.`);
  };

  if (loading && !data) {
    return (
      <PageTransition>
        <PageLoader label="Loading activity logs…" />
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

  const selCls = 'px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-sm text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500/40 focus:border-orange-400 transition-all';
  const statCards = [
    {
      title: 'Total Events', value: stats.total, subtitle: dateRange === 'all' ? 'All activity' : 'Selected period', gradient: 'from-orange-500 to-amber-400',
      icon: <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-3 7h3m-3 4h3m-6-4h.01M9 16h.01" /></svg>,
    },
    {
      title: 'Login Events', value: stats.logins, subtitle: 'Auth activity', gradient: 'from-blue-500 to-cyan-400',
      icon: <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 16l-4-4m0 0l4-4m-4 4h14m-5 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h7a3 3 0 013 3v1" /></svg>,
    },
    {
      title: 'Data Changes', value: stats.changes, subtitle: 'Create/Update/Delete', gradient: 'from-green-500 to-emerald-400',
      icon: <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>,
    },
    {
      title: 'Errors', value: stats.errors, subtitle: 'Failed operations', gradient: 'from-red-500 to-rose-400',
      icon: <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>,
    },
  ];
  const pageItems = getPageItems(safePage, totalPages);

  return (
    <PageTransition className="space-y-6">
      {/* Header */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-orange-500 to-amber-400 p-6 text-white shadow-elevation-3">
        <div className="absolute -top-8 -right-8 w-40 h-40 rounded-full bg-white/10 blur-2xl" />
        <div className="relative flex items-center justify-between flex-wrap gap-4">
          <div>
            <p className="text-orange-100 text-sm font-medium mb-1">Admin Portal ⚙️</p>
            <h1 className="text-2xl font-bold font-headline flex items-center gap-3">
              Activity Logs
              <span className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/20 text-xs font-semibold">
                <span className={`w-2 h-2 rounded-full bg-green-400 ${reduce ? '' : 'animate-pulse'}`} />
                Live
              </span>
            </h1>
            <p className="text-orange-100 text-sm mt-1">
              {truncated
                ? `Showing the most recent ${data?.loaded ?? 0} of ${totalFromServer} recorded events`
                : `${totalFromServer} event${totalFromServer === 1 ? '' : 's'} recorded`}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => { void reload(); }}
              disabled={loading}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold text-orange-600 bg-white/90 hover:bg-white shadow-elevation-2 transition-all hover:scale-[1.03] disabled:opacity-60 disabled:hover:scale-100"
            >
              <svg className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              Refresh
            </button>
            <button
              onClick={handleExport}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold text-orange-600 bg-white hover:bg-orange-50 shadow-elevation-2 transition-all hover:scale-[1.03]"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
              </svg>
              Export CSV
            </button>
          </div>
        </div>
      </div>

      {error && (
        <ErrorPanel message={error} onRetry={() => { void reload(); }} />
      )}

      {/* Stats */}
      <motion.div
        variants={reduce ? undefined : staggerContainer}
        initial={reduce ? false : 'hidden'}
        animate="show"
        className="grid grid-cols-2 lg:grid-cols-4 gap-4"
      >
        {statCards.map((s) => (
          <motion.div key={s.title} variants={reduce ? undefined : fadeUp}>
            <StatTile title={s.title} value={s.value} subtitle={s.subtitle} gradient={s.gradient} icon={s.icon} />
          </motion.div>
        ))}
      </motion.div>

      {/* Filters */}
      <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-5 shadow-elevation-1">
        <div className="flex flex-wrap gap-3">
          <select value={dateRange} onChange={(e) => { setDateRange(e.target.value as DateRange); setPage(1); }} className={selCls}>
            <option value="all">All Time</option>
            <option value="today">Today</option>
            <option value="week">This Week</option>
            <option value="month">This Month</option>
          </select>
          <select value={actionFilter} onChange={(e) => { setActionFilter(e.target.value as ActionCategory | 'ALL'); setPage(1); }} className={selCls}>
            <option value="ALL">All Actions</option>
            {CATEGORIES.map((a) => (
              <option key={a} value={a}>{a}</option>
            ))}
          </select>
          <select value={userFilter} onChange={(e) => { setUserFilter(e.target.value); setPage(1); }} className={selCls}>
            {uniqueUsers.map((u) => <option key={u} value={u}>{u === 'ALL' ? 'All Users' : u}</option>)}
          </select>
          <div className="relative flex-1 min-w-48">
            <svg className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
            <input
              type="text"
              placeholder="Search logs…"
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
              className="w-full pl-9 pr-4 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-sm text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500/40 focus:border-orange-400 transition-all"
            />
          </div>
        </div>
      </div>

      {/* Log Table */}
      <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 shadow-elevation-1 overflow-hidden">
        <div className="p-5 pb-0 flex items-center justify-between">
          <SectionHeader title={`Activity Log (${filtered.length})`} subtitle="Sorted by most recent" />
          <div className="flex items-center gap-1.5 text-xs text-green-600 dark:text-green-400 font-semibold mb-4">
            <span className={`w-2 h-2 rounded-full bg-green-500 ${reduce ? '' : 'animate-pulse'}`} />
            Live
          </div>
        </div>
        {paginated.length === 0 ? (
          <EmptyState
            icon="📋"
            title="No logs found"
            description={logs.length === 0 ? 'Activity will appear here as users work in the system.' : 'Try adjusting your filters.'}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-neutral-100 dark:border-neutral-800">
                  <th className="text-left px-5 py-3 text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">Timestamp</th>
                  <th className="text-left px-5 py-3 text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide hidden sm:table-cell">User</th>
                  <th className="text-left px-5 py-3 text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">Action</th>
                  <th className="text-left px-5 py-3 text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide hidden md:table-cell">Resource</th>
                  <th className="text-left px-5 py-3 text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide hidden lg:table-cell">IP Address</th>
                </tr>
              </thead>
              <motion.tbody
                key={`${safePage}-${filtered.length}`}
                variants={reduce ? undefined : staggerContainer}
                initial={reduce ? false : 'hidden'}
                animate="show"
                className="divide-y divide-neutral-50 dark:divide-neutral-800"
              >
                {paginated.map((log) => (
                  <motion.tr
                    key={log.id}
                    variants={reduce ? undefined : fadeUp}
                    className="group hover:bg-orange-50/40 dark:hover:bg-orange-950/10 transition-colors"
                  >
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-2">
                        <span className="text-base">{actionIcons[log.category]}</span>
                        <div>
                          <p className="text-xs font-mono text-neutral-700 dark:text-neutral-300">{log.timestamp.split(' ')[1] ?? '—'}</p>
                          <p className="text-[10px] text-neutral-400">{log.timestamp.split(' ')[0] ?? ''}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-5 py-3.5 hidden sm:table-cell">
                      <p className="text-sm font-medium text-neutral-800 dark:text-neutral-100">{log.user}</p>
                      <p className="text-[10px] text-neutral-400">{log.role}</p>
                    </td>
                    <td className="px-5 py-3.5">
                      <div>
                        <span className={`inline-block text-[10px] font-bold px-2.5 py-1 rounded-full ${actionColors[log.category]}`}>{log.action}</span>
                        <p className="text-[10px] text-neutral-500 dark:text-neutral-400 mt-1 max-w-xs truncate hidden sm:block" title={log.details}>{log.details}</p>
                      </div>
                    </td>
                    <td className="px-5 py-3.5 hidden md:table-cell">
                      <span className="text-xs font-mono text-neutral-600 dark:text-neutral-400">{log.resource}</span>
                    </td>
                    <td className="px-5 py-3.5 hidden lg:table-cell">
                      <span className="text-xs font-mono text-neutral-500 dark:text-neutral-400">{log.ip}</span>
                    </td>
                  </motion.tr>
                ))}
              </motion.tbody>
            </table>
          </div>
        )}
        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between px-5 py-4 border-t border-neutral-100 dark:border-neutral-800">
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              Showing {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, filtered.length)} of {filtered.length}
            </p>
            <div className="flex items-center gap-1">
              <button
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={safePage === 1}
                aria-label="Previous page"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40 transition-all"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                </svg>
              </button>
              {pageItems.map((item) =>
                typeof item === 'number' ? (
                  <button
                    key={item}
                    onClick={() => setPage(item)}
                    className={`w-8 h-8 rounded-lg text-xs font-semibold transition-all ${item === safePage ? 'bg-orange-500 text-white shadow-elevation-1' : 'text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800'}`}
                  >
                    {item}
                  </button>
                ) : (
                  <span key={item} className="w-8 h-8 flex items-center justify-center text-neutral-400 text-xs">…</span>
                ),
              )}
              <button
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={safePage === totalPages}
                aria-label="Next page"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40 transition-all"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                </svg>
              </button>
            </div>
          </div>
        )}
      </div>

      <ToastContainer toasts={toast.toasts} onClose={toast.removeToast} />
    </PageTransition>
  );
};

export default ActivityLogsPage;
