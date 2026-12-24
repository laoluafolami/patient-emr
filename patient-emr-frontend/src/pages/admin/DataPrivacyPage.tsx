import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useApi } from '../../hooks/useApi';
import { useToast, ToastContainer } from '../../components/Toast';
import { ConfirmActionModal } from '../../components/ConfirmActionModal';
import { AnimatePresence, EASE_OUT, ErrorPanel, PageLoader, PageTransition, Reveal, motion } from '../../components/motion';
import { DataExportRow, apiErrorMessage, dataPrivacyService, formatDateTime } from '../../services/saasService';

type ExportList = Awaited<ReturnType<typeof dataPrivacyService.exports>>;

const STATUS_STYLE: Record<string, string> = {
  PROCESSING: 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300',
  READY: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300',
  FAILED: 'bg-error-100 text-error-700 dark:bg-error-900/40 dark:text-error-300',
  EXPIRED: 'bg-neutral-200 text-neutral-600 dark:bg-neutral-700 dark:text-neutral-300',
};
const STATUS_LABEL: Record<string, string> = { PROCESSING: 'Preparing', READY: 'Ready', FAILED: 'Failed', EXPIRED: 'Expired' };

const formatBytes = (bytes: number) => {
  if (!bytes) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const COUNT_LABELS: Array<[string, string]> = [
  ['users', 'Staff accounts'], ['patientProfiles', 'Patients'], ['appointments', 'Appointments'], ['visits', 'Visits'],
  ['consultations', 'Consultations'], ['vitalSigns', 'Vital signs'], ['labResults', 'Lab results'], ['prescriptions', 'Prescriptions'],
  ['invoices', 'Invoices'], ['payments', 'Payments'], ['attachments', 'Lab files'],
];

const daysUntil = (iso: string | null) => (iso ? Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 86400000)) : 0);

const exportSummary = (row: DataExportRow) => {
  const counts = row.recordCounts || {};
  return COUNT_LABELS.filter(([key]) => (counts[key] ?? 0) > 0).map(([key, label]) => `${counts[key]} ${label}`).join(' · ') || 'No clinical records yet';
};

const DownloadIcon: React.FC = () => (
  <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 3v12m0 0 4-4m-4 4-4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
  </svg>
);

const ShieldIcon: React.FC<{ className?: string }> = ({ className = 'h-5 w-5' }) => (
  <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6l-8-3Z" />
    <path d="m9 12 2 2 4-4" />
  </svg>
);

export const DataPrivacyPage: React.FC = () => {
  const toast = useToast();
  const { data, loading, error, reload, setData } = useApi<ExportList>(() => dataPrivacyService.exports());
  const [modal, setModal] = useState<'export' | 'close' | 'withdraw' | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const pollRef = useRef<number | null>(null);

  const org = data?.organisation ?? null;
  const exports = data?.exports ?? [];
  const ttlHours = data?.ttlHours ?? 72;
  const closing = Boolean(org?.closureRequestedAt);
  const hasProcessing = exports.some((e) => e.status === 'PROCESSING');
  const latestReady = exports.find((e) => e.status === 'READY');

  // Poll only while an export is being built; stop the moment it settles.
  useEffect(() => {
    if (!hasProcessing) return;
    pollRef.current = window.setInterval(() => { reload().catch(() => undefined); }, 2500);
    return () => { if (pollRef.current) window.clearInterval(pollRef.current); };
  }, [hasProcessing, reload]);

  const patchExport = (id: string, patch: Partial<DataExportRow>) =>
    setData((prev) => (prev ? { ...prev, exports: prev.exports.map((e) => (e.id === id ? { ...e, ...patch } : e)) } : prev));

  const requestExport = async (_reason: string, password: string) => {
    const res = await dataPrivacyService.requestExport(password);
    setData((prev) => (prev ? { ...prev, exports: [res.export, ...prev.exports] } : prev));
    setModal(null);
    toast.success('Preparing your export — this usually takes a few seconds.');
  };

  const download = async (row: DataExportRow) => {
    if (downloadingId) return;
    setDownloadingId(row.id);
    try {
      const blob = await dataPrivacyService.downloadExport(row.id);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `clinic-data-export-${row.createdAt.slice(0, 10)}.zip`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 5000);
      patchExport(row.id, { downloadCount: row.downloadCount + 1, downloadedAt: new Date().toISOString() });
      toast.success('Download started. The link expiry is unchanged.');
    } catch (err) {
      toast.error(apiErrorMessage(err, 'The export could not be downloaded.'));
      reload().catch(() => undefined);
    } finally {
      setDownloadingId(null);
    }
  };

  const requestClosure = async (reason: string, password: string) => {
    const res = await dataPrivacyService.requestClosure(password, reason);
    setData((prev) =>
      prev
        ? {
            ...prev,
            organisation: prev.organisation
              ? { ...prev.organisation, closureRequestedAt: res.closureRequestedAt, closurePurgeAfter: res.closurePurgeAfter, closureReason: reason || null }
              : prev.organisation,
          }
        : prev
    );
    setModal(null);
    toast.success('Closure requested. The clinic is now read-only.');
  };

  const withdrawClosure = async (_reason: string, password: string) => {
    await dataPrivacyService.withdrawClosure(password);
    setData((prev) =>
      prev && prev.organisation
        ? { ...prev, organisation: { ...prev.organisation, closureRequestedAt: null, closurePurgeAfter: null, closureReason: null } }
        : prev
    );
    setModal(null);
    toast.success('Closure withdrawn. The clinic is fully active again.');
  };

  if (loading && !data) return <PageLoader label="Loading your data & privacy settings…" />;
  if (error && !data) return <ErrorPanel message={error} onRetry={reload} />;

  const clinicName = org?.displayName || org?.name || 'this clinic';
  const retentionDays = org?.dataRetentionDays ?? 30;
  const purgeDays = daysUntil(org?.closurePurgeAfter ?? null);

  return (
    <PageTransition className="space-y-6">
      <ToastContainer toasts={toast.toasts} onClose={toast.removeToast} />
      <div>
        <h1 className="text-2xl font-bold font-headline text-neutral-900 dark:text-white">Data &amp; Privacy</h1>
        <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-1">
          Your clinic owns its data. Download a complete copy at any time, or close the clinic on your own terms.
        </p>
      </div>

      {/* Read-only closure banner */}
      <AnimatePresence>
        {closing && (
          <motion.div
            key="closing-banner"
            role="status"
            initial={{ opacity: 0, y: -12, height: 0 }}
            animate={{ opacity: 1, y: 0, height: 'auto' }}
            exit={{ opacity: 0, y: -12, height: 0 }}
            transition={{ duration: 0.45, ease: EASE_OUT }}
            className="overflow-hidden"
          >
            <div className="relative overflow-hidden rounded-2xl border border-amber-300/80 bg-gradient-to-r from-amber-50 via-orange-50 to-rose-50 p-5 dark:border-amber-500/40 dark:from-amber-500/10 dark:via-orange-500/10 dark:to-rose-500/10">
              <motion.span
                className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 rounded-full bg-amber-400/20 blur-2xl"
                animate={{ scale: [1, 1.25, 1], opacity: [0.5, 0.9, 0.5] }}
                transition={{ duration: 4, repeat: Infinity, ease: 'easeInOut' }}
              />
              <div className="relative flex flex-wrap items-start justify-between gap-4">
                <div className="flex gap-3">
                  <span className="mt-0.5 grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300">
                    <ShieldIcon />
                  </span>
                  <div>
                    <h2 className="font-headline text-base font-extrabold text-amber-900 dark:text-amber-200">This clinic is closing — read-only mode</h2>
                    <p className="mt-1 text-sm leading-relaxed text-amber-900/80 dark:text-amber-100/80">
                      Requested {formatDateTime(org?.closureRequestedAt)}. Everyone can still sign in and read records; saving changes is paused.
                      {org?.legalHold ? (
                        <> A legal hold is in place, so automatic deletion is paused.</>
                      ) : (
                        <> All records, including uploaded lab files, will be <strong>permanently deleted on {formatDateTime(org?.closurePurgeAfter)}</strong> ({purgeDays} day{purgeDays === 1 ? '' : 's'} left).</>
                      )}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setModal('withdraw')}
                  className="rounded-xl bg-amber-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-amber-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/40"
                >
                  Withdraw closure request
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Export */}
      <Reveal>
        <section className="overflow-hidden rounded-3xl border border-neutral-200/80 bg-white shadow-sm dark:border-neutral-700/60 dark:bg-neutral-900">
          <div className="relative flex flex-wrap items-start justify-between gap-4 border-b border-neutral-200/70 p-6 dark:border-neutral-700/60">
            <div className="flex gap-4">
              <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-primary-500 to-secondary-500 text-white shadow-lg shadow-primary-500/20">
                <DownloadIcon />
              </span>
              <div>
                <h2 className="font-headline text-lg font-extrabold text-neutral-900 dark:text-white">Download your data</h2>
                <p className="mt-1 max-w-xl text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
                  Get one zip file with every record held for {clinicName}: spreadsheets (CSV), a full JSON copy, FHIR R4 files for interoperability, and your uploaded lab reports.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setModal('export')}
              disabled={hasProcessing}
              className="inline-flex items-center gap-2 rounded-xl bg-primary-600 px-4 py-2.5 text-sm font-bold text-white shadow-lg shadow-primary-600/20 transition hover:bg-primary-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/40 disabled:cursor-not-allowed disabled:bg-neutral-200 disabled:text-neutral-500 disabled:shadow-none dark:disabled:bg-neutral-700 dark:disabled:text-neutral-300"
            >
              {hasProcessing ? (
                <>
                  <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current/30 border-t-current" aria-hidden="true" />
                  Preparing…
                </>
              ) : (
                'Prepare data export'
              )}
            </button>
          </div>

          <div className="p-6">
            {exports.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-neutral-300 p-8 text-center dark:border-neutral-700">
                <p className="text-sm font-medium text-neutral-600 dark:text-neutral-300">No exports yet.</p>
                <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">Exports appear here the moment you request one, and links stay valid for {ttlHours} hours.</p>
              </div>
            ) : (
              <ul className="space-y-3">
                <AnimatePresence initial={false}>
                  {exports.map((row) => {
                    const expired = row.status === 'EXPIRED' || (row.expiresAt ? new Date(row.expiresAt).getTime() < Date.now() : false);
                    const canDownload = row.status === 'READY' && !expired;
                    return (
                      <motion.li
                        key={row.id}
                        layout
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, x: -16 }}
                        transition={{ duration: 0.35, ease: EASE_OUT }}
                        className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-neutral-200/80 bg-neutral-50/60 p-4 dark:border-neutral-700/60 dark:bg-white/[0.03]"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${STATUS_STYLE[expired && row.status === 'READY' ? 'EXPIRED' : row.status] ?? STATUS_STYLE.EXPIRED}`}>
                              {row.status === 'PROCESSING' && <span className="h-2.5 w-2.5 animate-spin rounded-full border-2 border-current/30 border-t-current" aria-hidden="true" />}
                              {STATUS_LABEL[expired && row.status === 'READY' ? 'EXPIRED' : row.status] ?? row.status}
                            </span>
                            <span className="text-sm font-semibold text-neutral-800 dark:text-neutral-100">{formatDateTime(row.createdAt)}</span>
                            <span className="text-xs text-neutral-500 dark:text-neutral-400">· {formatBytes(row.fileSizeBytes)}</span>
                          </div>
                          <p className="mt-1.5 text-xs text-neutral-600 dark:text-neutral-300">{exportSummary(row)}</p>
                          <p className="mt-0.5 text-[11px] text-neutral-500 dark:text-neutral-400">
                            {row.status === 'FAILED' ? (
                              <span className="text-error-600 dark:text-error-400">{row.errorMessage || 'Export failed'} — request a new one.</span>
                            ) : canDownload ? (
                              <>Link valid until {formatDateTime(row.expiresAt)} · downloaded {row.downloadCount} time{row.downloadCount === 1 ? '' : 's'}</>
                            ) : expired ? (
                              'Download link expired — request a fresh export.'
                            ) : (
                              'Building the archive…'
                            )}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => download(row)}
                          disabled={!canDownload || downloadingId === row.id}
                          className="inline-flex items-center gap-2 rounded-xl border border-neutral-200 bg-white px-3.5 py-2 text-sm font-semibold text-neutral-700 transition hover:border-primary-300 hover:text-primary-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/30 disabled:cursor-not-allowed disabled:opacity-45 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-200 dark:hover:border-primary-500/50 dark:hover:text-primary-300"
                        >
                          {downloadingId === row.id ? (
                            <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current/30 border-t-current" aria-hidden="true" />
                          ) : (
                            <DownloadIcon />
                          )}
                          Download ZIP
                        </button>
                      </motion.li>
                    );
                  })}
                </AnimatePresence>
              </ul>
            )}
            <p className="mt-4 text-xs leading-relaxed text-neutral-500 dark:text-neutral-400">
              Every export request and download is recorded in the activity log. Login passwords, multi-factor secrets and session tokens are never included in an export.
            </p>
          </div>
        </section>
      </Reveal>

      {/* Closure */}
      <Reveal delay={0.08}>
        <section className={`overflow-hidden rounded-3xl border shadow-sm ${closing ? 'border-neutral-200/80 bg-white dark:border-neutral-700/60 dark:bg-neutral-900' : 'border-error-200/80 bg-white dark:border-error-500/30 dark:bg-neutral-900'}`}>
          <div className="flex flex-wrap items-start justify-between gap-4 p-6">
            <div className="flex gap-4">
              <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-rose-500 to-error-600 text-white shadow-lg shadow-error-500/20">
                <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m3 0-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                  <path d="M10 11v6M14 11v6" />
                </svg>
              </span>
              <div>
                <h2 className="font-headline text-lg font-extrabold text-neutral-900 dark:text-white">
                  {closing ? 'Closure has been requested' : 'Close this clinic'}
                </h2>
                <p className="mt-1 max-w-xl text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
                  {closing ? (
                    <>
                      {clinicName} is read-only until {org?.legalHold ? 'the legal hold is released' : `its data is permanently deleted on ${formatDateTime(org?.closurePurgeAfter)}`}.
                      You can download your data above, or withdraw the request to restore full access.
                    </>
                  ) : (
                    <>
                      Closing puts the clinic into read-only mode straight away and permanently deletes all of its records after your retention period of <strong>{retentionDays} days</strong>. Nothing is deleted until then — you can withdraw at any time before the deletion date.
                    </>
                  )}
                </p>
              </div>
            </div>
            {closing ? (
              <button
                type="button"
                onClick={() => setModal('withdraw')}
                className="rounded-xl border border-neutral-200 bg-white px-4 py-2.5 text-sm font-bold text-neutral-700 transition hover:bg-neutral-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400/40 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-200 dark:hover:bg-neutral-700"
              >
                Withdraw closure
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setModal('close')}
                className="rounded-xl border border-error-200 bg-error-50 px-4 py-2.5 text-sm font-bold text-error-700 transition hover:bg-error-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-error-500/30 dark:border-error-500/40 dark:bg-error-500/10 dark:text-error-300 dark:hover:bg-error-500/20"
              >
                Request clinic closure…
              </button>
            )}
          </div>
          {latestReady && !latestReady.downloadedAt && closing && (
            <div className="border-t border-neutral-200/70 bg-primary-50/60 px-6 py-3 text-xs font-medium text-primary-800 dark:border-neutral-700/60 dark:bg-primary-500/10 dark:text-primary-200">
              You have an export ready to download — grab it above before the deletion date. Need a newer one afterwards? Request a fresh export from this page.
            </div>
          )}
        </section>
      </Reveal>

      <p className="text-xs leading-relaxed text-neutral-500 dark:text-neutral-400">
        {clinicName} is the data controller for all patient and clinical records. MediCore EMR acts as data processor and hosting provider under a data-processing agreement. Backups are encrypted, kept for 35 days, and mirrored off-site; the platform owner can place a legal hold to pause any deletion during a dispute. See the Terms of Service and Data Processing Agreement for the full retention and deletion terms.
      </p>

      <ConfirmActionModal
        open={modal === 'export'}
        tone="warning"
        title="Prepare a copy of all clinic data?"
        subject={clinicName}
        description="We will build a fresh archive of every record for this clinic and notify its administrators by email when it is ready."
        consequences={[
          'Includes patients, appointments, visits, vitals, labs, prescriptions, invoices, payments and uploaded lab files',
          'Does not include passwords, MFA secrets or session tokens',
          `The download link is personal to administrators and expires ${ttlHours} hours after it is created`,
          'The request and every download are written to the activity log',
        ]}
        secret={{ label: 'Your current password', placeholder: 'Enter your password', hint: 'Required for every data export, so a stolen session cannot pull data out on its own.' }}
        confirmLabel="Prepare export"
        busyLabel="Preparing…"
        errorFallback="Could not start the export. Please try again."
        onClose={() => setModal(null)}
        onConfirm={requestExport}
      />

      <ConfirmActionModal
        open={modal === 'close'}
        tone="danger"
        title="Close this clinic?"
        subject={clinicName}
        description={`This is a destructive request. Once the retention period ends the clinic's data cannot be recovered.`}
        consequences={[
          'The clinic becomes read-only immediately — nobody can add or change records',
          'Everyone can still sign in, view records and download an export',
          `If not withdrawn, ALL clinic records (including uploaded lab files) are permanently deleted on a date ${retentionDays} days from now`,
          `A deletion certificate is emailed to all administrators when the data is erased`,
          'Active billing is stopped — no further renewals are charged',
        ]}
        requireText={{ label: `Type the clinic name to confirm: ${clinicName}`, expected: clinicName, placeholder: clinicName }}
        secret={{ label: 'Your current password', placeholder: 'Enter your password' }}
        reason={{ label: 'Why is the clinic closing?', placeholder: 'Optional — helps our support team follow up', required: false, maxLength: 300 }}
        confirmLabel="Request closure"
        busyLabel="Submitting…"
        errorFallback="Could not submit the closure request. Please try again."
        onClose={() => setModal(null)}
        onConfirm={requestClosure}
      />

      <ConfirmActionModal
        open={modal === 'withdraw'}
        tone="warning"
        title="Withdraw the closure request?"
        subject={clinicName}
        description="The clinic goes back to full access and nothing will be deleted. Any export you made stays available until its link expires."
        secret={{ label: 'Your current password', placeholder: 'Enter your password' }}
        confirmLabel="Withdraw closure"
        busyLabel="Restoring access…"
        errorFallback="Could not withdraw the closure. Please try again."
        onClose={() => setModal(null)}
        onConfirm={withdrawClosure}
      />
    </PageTransition>
  );
};

export default DataPrivacyPage;
