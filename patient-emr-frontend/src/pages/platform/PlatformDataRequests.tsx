import React, { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useAuth } from '../../context/AuthContext';
import { ConfirmActionModal } from '../../components/ConfirmActionModal';
import { buttonGhost, buttonPrimary, ErrorNote, GlassCard, Skeleton } from '../../components/platform/ui';
import { EASE_OUT } from '../../components/motion';
import {
  PlatformClosureRow,
  PlatformExportRow,
  apiErrorMessage,
  formatDateTime,
  platformService,
} from '../../services/saasService';

type Action =
  | { kind: 'restore'; clinic: PlatformClosureRow }
  | { kind: 'hold-on'; clinic: PlatformClosureRow }
  | { kind: 'hold-off'; clinic: PlatformClosureRow }
  | { kind: 'purge'; clinic: PlatformClosureRow }
  | { kind: 'export'; clinic: PlatformClosureRow }
  | null;

const STATUS_STYLE: Record<string, string> = {
  PROCESSING: 'bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300',
  READY: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
  FAILED: 'bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300',
  EXPIRED: 'bg-slate-200 text-slate-600 dark:bg-white/10 dark:text-slate-300',
};

const daysBetween = (a: string | null, b: string | null) => {
  if (!a || !b) return 0;
  return Math.max(0, Math.ceil((new Date(b).getTime() - new Date(a).getTime()) / 86400000));
};
const daysLeft = (iso: string | null) => Math.max(0, Math.ceil(((iso ? new Date(iso).getTime() : Date.now()) - Date.now()) / 86400000));
const formatBytes = (n: number) => (!n ? '—' : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);

export const PlatformDataRequests: React.FC = () => {
  const { user } = useAuth();
  const isOwner = user?.role === 'PLATFORM_OWNER';
  const [exports, setExports] = useState<PlatformExportRow[]>([]);
  const [closures, setClosures] = useState<PlatformClosureRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [action, setAction] = useState<Action>(null);

  const load = useCallback((quiet = false) => {
    if (!quiet) setLoading(true);
    setError(null);
    platformService.dataRequests()
      .then((r) => { setExports(r.exports); setClosures(r.closures); })
      .catch((e) => setError(apiErrorMessage(e, 'Could not load data requests.')))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!exports.some((e) => e.status === 'PROCESSING')) return;
    const t = window.setInterval(() => load(true), 3000);
    return () => window.clearInterval(t);
  }, [exports, load]);

  const done = (message: string) => {
    setAction(null);
    setFlash(message);
    load(true);
  };

  const run = async (reasonText = '') => {
    if (!action) return;
    const { kind, clinic } = action;
    const note = reasonText.trim();
    if (kind === 'restore') { await platformService.restoreClosure(clinic.id, note); done(`${clinic.clinicName} restored — full access and no deletion.`); }
    else if (kind === 'hold-on') { await platformService.setLegalHold(clinic.id, true, note); done(`Legal hold placed on ${clinic.clinicName}. Automatic purge is paused.`); }
    else if (kind === 'hold-off') { await platformService.setLegalHold(clinic.id, false, note); done(`Legal hold released on ${clinic.clinicName}. Purge will run on schedule.`); }
    else if (kind === 'purge') { await platformService.purgeClinic(clinic.id, clinic.clinicName); done(`${clinic.clinicName} purged. A deletion certificate was emailed to its administrators.`); }
    else if (kind === 'export') { await platformService.exportForClinic(clinic.id, note); done(`Export requested for ${clinic.clinicName}. It will appear below shortly.`); }
  };

  const closing = closures.filter((c) => !c.purgedAt);
  const purged = closures.filter((c) => c.purgedAt);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-lime-600 dark:text-lime-400">Data &amp; privacy</p>
          <h1 className="text-2xl font-black tracking-tight mt-1">Clinic data requests</h1>
          <p className="text-sm text-slate-500 mt-0.5">Exports, closure requests, legal holds and purges across every clinic.</p>
        </div>
        <button className={buttonGhost} onClick={() => load()}>Refresh</button>
      </div>

      <AnimatePresence>
        {flash && (
          <motion.div
            initial={{ opacity: 0, y: -8, height: 0 }}
            animate={{ opacity: 1, y: 0, height: 'auto' }}
            exit={{ opacity: 0, y: -8, height: 0 }}
            transition={{ duration: 0.3, ease: EASE_OUT }}
            className="overflow-hidden"
          >
            <div role="status" className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
              <span>{flash}</span>
              <button onClick={() => setFlash(null)} className="text-xs font-semibold underline">Dismiss</button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {error && <ErrorNote message={error} onRetry={load} />}

      {/* Closing clinics */}
      <section className="space-y-3">
        <h2 className="text-sm font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Clinics closing or closed</h2>
        {loading && closures.length === 0 && <Skeleton className="h-28" />}
        {!loading && closing.length === 0 && purged.length === 0 && (
          <GlassCard className="p-8 text-center text-sm text-slate-500">No clinic has requested closure. Nothing to action.</GlassCard>
        )}
        <AnimatePresence initial={false}>
          {closing.map((c) => {
            const total = daysBetween(c.closureRequestedAt, c.closurePurgeAfter);
            const doneDays = Math.max(0, total - daysLeft(c.closurePurgeAfter));
            const pct = total > 0 ? Math.min(100, Math.round((doneDays / total) * 100)) : 0;
            return (
              <motion.div key={c.id} layout initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: -20 }} transition={{ duration: 0.35, ease: EASE_OUT }}>
                <GlassCard className="overflow-hidden p-0">
                  <div className="flex flex-wrap items-start justify-between gap-4 p-5">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-extrabold tracking-tight">{c.clinicName}</h3>
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-mono text-slate-600 dark:bg-white/10 dark:text-slate-300">{c.slug}</span>
                        {c.legalHold && <span className="rounded-full bg-violet-100 px-2.5 py-0.5 text-[11px] font-bold text-violet-700 dark:bg-violet-500/20 dark:text-violet-300">Legal hold</span>}
                        {c.purgeDue && !c.legalHold && <span className="rounded-full bg-rose-100 px-2.5 py-0.5 text-[11px] font-bold text-rose-700 dark:bg-rose-500/20 dark:text-rose-300">Purge due</span>}
                      </div>
                      <p className="mt-1.5 text-xs text-slate-500">
                        Requested {formatDateTime(c.closureRequestedAt)} · retention {c.dataRetentionDays} days · delete on <span className="font-semibold text-slate-700 dark:text-slate-200">{formatDateTime(c.closurePurgeAfter)}</span>
                        {' '}· <span className="font-semibold text-slate-700 dark:text-slate-200">{daysLeft(c.closurePurgeAfter)} day{daysLeft(c.closurePurgeAfter) === 1 ? '' : 's'} left</span>
                      </p>
                      {c.closureReason && <p className="mt-1 text-xs italic text-slate-500">“{c.closureReason}”</p>}
                      <div className="mt-3 h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-slate-100 dark:bg-white/10" title="Share of the retention grace period elapsed">
                        <motion.div className="h-full rounded-full bg-gradient-to-r from-amber-400 to-rose-500" initial={{ width: 0 }} animate={{ width: `${pct}%` }} transition={{ duration: 0.9, ease: EASE_OUT }} />
                      </div>
                      {c.purgeBlocked && !c.legalHold && <p className="mt-1.5 text-[11px] text-slate-500">{c.purgeBlocked}</p>}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button className={buttonGhost} onClick={() => setAction({ kind: 'export', clinic: c })}>Export for clinic</button>
                      {isOwner && (
                        <>
                          <button className={buttonGhost} onClick={() => setAction({ kind: 'restore', clinic: c })}>Restore</button>
                          {c.legalHold ? (
                            <button className={buttonGhost} onClick={() => setAction({ kind: 'hold-off', clinic: c })}>Release legal hold</button>
                          ) : (
                            <button className={buttonGhost} onClick={() => setAction({ kind: 'hold-on', clinic: c })}>Place legal hold</button>
                          )}
                          <button
                            type="button"
                            disabled={!c.purgeDue}
                            onClick={() => setAction({ kind: 'purge', clinic: c })}
                            className="inline-flex items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-sm font-bold text-white shadow-sm transition hover:bg-rose-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500 dark:disabled:bg-white/10 dark:disabled:text-slate-400"
                          >
                            Purge now
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </GlassCard>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </section>

      {/* Purged */}
      {purged.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Purged clinics (deletion certificates)</h2>
          {purged.map((c) => (
            <GlassCard key={c.id} className="flex flex-wrap items-center justify-between gap-3 p-4 opacity-80">
              <div>
                <h3 className="text-sm font-bold">{c.clinicName}</h3>
                <p className="text-xs text-slate-500">Requested {formatDateTime(c.closureRequestedAt)} · data erased {formatDateTime(c.purgedAt)} · certificate emailed to {c.billingEmail || 'clinic administrators'}</p>
              </div>
              <span className="rounded-full bg-slate-200 px-2.5 py-0.5 text-[11px] font-bold text-slate-600 dark:bg-white/10 dark:text-slate-300">Purged</span>
            </GlassCard>
          ))}
        </section>
      )}

      {/* Exports */}
      <section className="space-y-3">
        <h2 className="text-sm font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Recent data exports</h2>
        <GlassCard className="overflow-x-auto p-0">
          {loading && exports.length === 0 ? (
            <div className="space-y-2 p-5">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-9" />)}</div>
          ) : exports.length === 0 ? (
            <p className="p-8 text-center text-sm text-slate-500">No exports have been requested yet.</p>
          ) : (
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="border-b border-slate-200/70 text-[11px] uppercase tracking-wider text-slate-500 dark:border-white/10">
                <tr>
                  <th className="px-5 py-3 font-semibold">Clinic</th>
                  <th className="px-3 py-3 font-semibold">Requested by</th>
                  <th className="px-3 py-3 font-semibold">Status</th>
                  <th className="px-3 py-3 font-semibold">Size</th>
                  <th className="px-3 py-3 font-semibold">Created</th>
                  <th className="px-3 py-3 font-semibold">Downloads</th>
                </tr>
              </thead>
              <tbody>
                {exports.map((e, i) => (
                  <motion.tr key={e.id} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: Math.min(i, 12) * 0.02 }} className="border-b border-slate-100 last:border-0 dark:border-white/5">
                    <td className="px-5 py-3 font-semibold">{e.organisationName}</td>
                    <td className="px-3 py-3 text-xs text-slate-500">{e.requestedByName || e.requestedByEmail || '—'}</td>
                    <td className="px-3 py-3">
                      <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${STATUS_STYLE[e.status] ?? STATUS_STYLE.EXPIRED}`}>
                        {e.status === 'PROCESSING' && <span className="h-2.5 w-2.5 animate-spin rounded-full border-2 border-current/30 border-t-current" aria-hidden="true" />}
                        {e.status.charAt(0) + e.status.slice(1).toLowerCase()}
                      </span>
                      {e.status === 'FAILED' && e.errorMessage && <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">{e.errorMessage}</p>}
                    </td>
                    <td className="px-3 py-3 text-xs text-slate-500">{formatBytes(e.fileSizeBytes)}</td>
                    <td className="px-3 py-3 whitespace-nowrap text-xs text-slate-500">{formatDateTime(e.createdAt)}</td>
                    <td className="px-3 py-3 text-xs text-slate-500">{e.downloadCount}</td>
                  </motion.tr>
                ))}
              </tbody>
            </table>
          )}
        </GlassCard>
        <p className="text-[11px] text-slate-500">Exports are downloadable only by the clinic's own administrators, from their Data &amp; Privacy page, until the link expires.</p>
      </section>

      {/* Modals */}
      <ConfirmActionModal
        open={action?.kind === 'restore'}
        tone="warning"
        title="Restore this clinic?"
        subject={action?.clinic.clinicName}
        description="The closure request is withdrawn, the clinic becomes fully active again and no data will be deleted."
        confirmLabel="Restore clinic"
        busyLabel="Restoring…"
        reason={{ label: 'Reason (for the audit trail)', placeholder: 'e.g. Admin called to reopen', required: false, maxLength: 300 }}
        onClose={() => setAction(null)}
        onConfirm={run}
      />

      <ConfirmActionModal
        open={action?.kind === 'hold-on'}
        tone="warning"
        title="Place a legal hold?"
        subject={action?.clinic.clinicName}
        description="Automatic deletion is paused for this clinic until the hold is released. The clinic stays read-only. Use this for disputes, investigations or regulator requests."
        confirmLabel="Place legal hold"
        busyLabel="Applying…"
        reason={{ label: 'Why is the hold needed?', placeholder: 'e.g. Patient complaint received — preserve records', required: false, maxLength: 300 }}
        onClose={() => setAction(null)}
        onConfirm={run}
      />

      <ConfirmActionModal
        open={action?.kind === 'hold-off'}
        tone="danger"
        title="Release the legal hold?"
        subject={action?.clinic.clinicName}
        description="Automatic deletion resumes. If the retention period has already ended, the next scheduled purge will permanently erase this clinic's data."
        consequences={['The clinic is purged on the next hourly sweep if its purge date has passed', 'A deletion certificate is emailed to administrators', 'Purging cannot be undone']}
        confirmLabel="Release hold"
        busyLabel="Releasing…"
        reason={{ label: 'Reason (for the audit trail)', placeholder: 'e.g. Investigation closed', required: false, maxLength: 300 }}
        onClose={() => setAction(null)}
        onConfirm={run}
      />

      <ConfirmActionModal
        open={action?.kind === 'purge'}
        tone="danger"
        title="Permanently purge this clinic?"
        subject={action?.clinic.clinicName}
        description="This erases every patient and clinical record for this clinic from the live database and deletes its uploaded lab files. It cannot be undone."
        consequences={[
          'All staff accounts are deleted; nobody can sign in',
          'Patients, appointments, visits, vitals, labs, prescriptions, invoices and payments are erased',
          'Uploaded lab result files are deleted from storage',
          'The clinic row is kept only as a deletion certificate; one is emailed to administrators',
        ]}
        requireText={{ label: `Type the clinic name exactly to confirm: ${action?.clinic.clinicName ?? ''}`, expected: action?.clinic.clinicName ?? '', placeholder: action?.clinic.clinicName }}
        confirmLabel="Purge permanently"
        busyLabel="Purging…"
        onClose={() => setAction(null)}
        onConfirm={run}
      />

      <ConfirmActionModal
        open={action?.kind === 'export'}
        tone="warning"
        title="Prepare an export for this clinic?"
        subject={action?.clinic.clinicName}
        description="The clinic's own administrators will be able to download the archive from their Data & Privacy page until its link expires. Billing is unaffected. Record how the request was verified."
        consequences={[
          'One zip with CSV, JSON, FHIR R4 files and uploaded lab files (no passwords or secrets)',
          'Shown in the clinic admin’s Data & Privacy page and logged in the platform audit trail',
        ]}
        reason={{ label: 'How was the request verified?', placeholder: 'e.g. Called the clinic admin on the number on file', required: true, minLength: 5, maxLength: 300 }}
        confirmLabel="Request export"
        busyLabel="Requesting…"
        onClose={() => setAction(null)}
        onConfirm={run}
      />
    </div>
  );
};

export default PlatformDataRequests;
