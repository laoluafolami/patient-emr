import React, { useCallback, useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { platformService, formatDateTime, apiErrorMessage } from '../../services/saasService';
import { ErrorNote, GlassCard, inputCls, Pagination } from '../../components/platform/ui';

const actorKind = (email: string) => (email?.startsWith('system') ? 'System' : 'Staff');

export const PlatformAudit: React.FC = () => {
  const [rows, setRows] = useState<any[]>([]);
  const [pagination, setPagination] = useState({ page: 1, pages: 1, total: 0 });
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [action, setAction] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { const t = window.setTimeout(() => { setDebounced(search); setPage(1); }, 300); return () => window.clearTimeout(t); }, [search]);

  const load = useCallback(() => {
    setLoading(true); setError(null);
    platformService.audit({ page, limit: 25, ...(action ? { action } : {}), ...(debounced ? { search: debounced } : {}) })
      .then((r) => { setRows(r.rows); setPagination(r.pagination); })
      .catch((e) => setError(apiErrorMessage(e, 'Could not load the audit trail.')))
      .finally(() => setLoading(false));
  }, [page, action, debounced]);
  useEffect(() => { load(); }, [load]);

  return (
    <div className="space-y-4">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-lime-600 dark:text-lime-400">Audit trail</p>
        <h1 className="text-2xl font-black tracking-tight mt-1">Every platform action, recorded</h1>
        <p className="text-sm text-slate-500 mt-0.5">{pagination.total} entries · newest first · who did what and to which clinic</p>
      </div>

      <GlassCard className="p-3">
        <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
          <input className={inputCls} placeholder="Search actor email, action or target id" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select className={`${inputCls} sm:w-60`} value={action} onChange={(e) => { setAction(e.target.value); setPage(1); }}>
            <option value="">All actions</option>
            {['CLINIC_TRIAL_EXTENDED', 'CLINIC_SUSPENDED', 'CLINIC_REACTIVATED', 'CLINIC_RETENTION_CHANGED', 'CLINIC_PLAN_CHANGED', 'CLINIC_UPDATED', 'PLAN_UPDATED', 'MANUAL_PAYMENT_RECORDED', 'PLATFORM_SETTINGS_UPDATED', 'STAFF_CREATED', 'STAFF_UPDATED', 'PLATFORM_LOGIN'].map((a) => <option key={a} value={a}>{a.replace(/_/g, ' ').toLowerCase()}</option>)}
          </select>
        </div>
      </GlassCard>

      {error && <ErrorNote message={error} onRetry={load} />}

      <GlassCard className="p-5">
        {loading && rows.length === 0 && <div className="space-y-3">{[0, 1, 2, 3, 4].map((i) => <div key={i} className="h-8 animate-pulse rounded-lg bg-slate-100 dark:bg-white/5" />)}</div>}
        {!loading && rows.length === 0 && <p className="py-10 text-center text-sm text-slate-500">No audit entries match these filters.</p>}
        {rows.length > 0 && (
          <ol className="relative border-l border-slate-200 dark:border-white/10 ml-2 space-y-4">
            {rows.map((r, i) => (
              <motion.li key={r.id} initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.025 }} className="pl-5 relative">
                <span className="absolute -left-[7px] top-1.5 h-3 w-3 rounded-full bg-gradient-to-br from-lime-400 to-emerald-500 ring-4 ring-white dark:ring-slate-900" />
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <p className="text-sm font-semibold">{r.action.replace(/_/g, ' ').toLowerCase()}</p>
                  <p className="text-[11px] text-slate-500 whitespace-nowrap">{formatDateTime(r.createdAt)}</p>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">{r.actorEmail} <span className="opacity-60">· {actorKind(r.actorEmail)}</span>{r.targetType ? ` · ${r.targetType}${r.targetId ? ` ${r.targetId}` : ''}` : ''}</p>
                {r.metadata && Object.keys(r.metadata).length > 0 && (
                  <pre className="mt-1.5 rounded-lg bg-slate-50 dark:bg-white/[0.03] px-2.5 py-1.5 text-[11px] text-slate-500 overflow-x-auto">{JSON.stringify(r.metadata)}</pre>
                )}
              </motion.li>
            ))}
          </ol>
        )}
        <div className="pt-4"><Pagination page={pagination.page} pages={pagination.pages} onPage={setPage} /></div>
      </GlassCard>
    </div>
  );
};

export default PlatformAudit;
