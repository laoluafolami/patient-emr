import React, { useMemo, useState } from 'react';
import { ToastContainer, useToast } from '../../components/Toast';
import { EmptyState } from '../../components/dashboard/EmptyState';
import {
  AnimatePresence,
  ErrorPanel,
  Flyout,
  MotionCard,
  PageLoader,
  PageTransition,
  fadeIn,
  fadeUp,
  motion,
  staggerContainer,
} from '../../components/motion';
import { useApi } from '../../hooks/useApi';
import { useLiveData } from '../../hooks/useLiveData';
import {
  labService,
  patientService,
  apiMessage,
  fullName,
  LabResult,
  UserBrief,
} from '../../services/emrService';
import { downloadLabReport } from '../../utils/labReport';

interface LabRow {
  name: string;
  value: string;
  abnormal: boolean;
}

interface DraftRow {
  name: string;
  value: string;
  flag: 'normal' | 'high' | 'low';
}

const parseRows = (raw?: string | null): LabRow[] => {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return Object.entries(parsed).map(([name, val]) => {
        const v = val as { value?: unknown; flag?: unknown } | string | number;
        const value = v && typeof v === 'object' && 'value' in v ? String(v.value) : String(v);
        const flag = v && typeof v === 'object' && 'flag' in v ? String(v.flag || 'normal') : 'normal';
        return { name, value, abnormal: flag !== 'normal' && flag !== '' };
      });
    }
    if (Array.isArray(parsed)) {
      return parsed.map((item: any, i: number) => {
        const flag = String(item?.flag || '').toLowerCase();
        return {
          name: String(item?.name || item?.test || `Result ${i + 1}`),
          value: String(item?.value ?? item?.result ?? ''),
          abnormal: Boolean(item?.abnormal) || flag === 'high' || flag === 'low' || flag === 'abnormal',
        };
      });
    }
    return [{ name: 'Result', value: String(parsed), abnormal: false }];
  } catch {
    return [{ name: 'Result', value: raw, abnormal: false }];
  }
};

const statusConfig: Record<string, { label: string; color: string }> = {
  PENDING: { label: 'Pending', color: 'bg-accent-100 text-accent-700 dark:bg-accent-900/40 dark:text-accent-300' },
  COMPLETED: { label: 'Completed', color: 'bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300' },
  REVIEWED: { label: 'Reviewed', color: 'bg-secondary-100 text-secondary-700 dark:bg-secondary-900/40 dark:text-secondary-300' },
};

const statusOf = (s: string) => statusConfig[s] || statusConfig.PENDING;

const fmtDate = (d?: string) =>
  d ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—';

const fieldClass =
  'w-full px-3 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-sm text-neutral-900 dark:text-white placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-purple-500/40 focus:border-purple-400 transition-all';

const todayInput = () => new Date().toISOString().slice(0, 10);

export const DoctorLabResultsPage: React.FC = () => {
  const { toasts, success, error: toastError, removeToast } = useToast();

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState<'save' | 'review' | null>(null);
  const [filter, setFilter] = useState<'all' | 'pending' | 'abnormal'>('all');

  const [showUpload, setShowUpload] = useState(false);
  const [uploadPatient, setUploadPatient] = useState('');
  const [uploadTest, setUploadTest] = useState('');
  const [uploadDate, setUploadDate] = useState(todayInput());
  const [uploadNotes, setUploadNotes] = useState('');
  const [rows, setRows] = useState<DraftRow[]>([{ name: '', value: '', flag: 'normal' }]);
  const [uploading, setUploading] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  // Poll so results entered on the lab bench appear without a manual page reload.
  const { data: labResults, loading: labsLoading, error: labsError, lastUpdated, refresh: refreshLabs } = useLiveData<LabResult[]>(() => labService.list(), [], 12000);
  const { data: patientList, loading: patientsLoading, error: patientsError, reload: reloadPatients } = useApi<UserBrief[]>(() => patientService.list({ limit: 100 }), []);

  const selected = useMemo(
    () => (selectedId && labResults ? labResults.find((l) => l.id === selectedId) || null : null),
    [selectedId, labResults]
  );

  if (labsLoading || patientsLoading) return <PageLoader label="Loading lab results…" />;
  const error = labsError || patientsError;
  if (error || !labResults || !patientList) {
    return <ErrorPanel message={error || 'Lab results unavailable.'} onRetry={() => { void refreshLabs(false); void reloadPatients(); }} />;
  }

  const labs = [...labResults].sort((a, b) => new Date(b.testDate).getTime() - new Date(a.testDate).getTime());
  const patients = patientList;
  const hasAbnormal = (l: LabResult) => parseRows(l.results).some((r) => r.abnormal);
  const pendingCount = labs.filter((l) => l.status !== 'REVIEWED').length;
  const abnormalCount = labs.filter(hasAbnormal).length;

  const filtered = labs.filter((l) => {
    if (filter === 'pending') return l.status !== 'REVIEWED';
    if (filter === 'abnormal') return hasAbnormal(l);
    return true;
  });

  const patientName = (l: LabResult) => fullName(l.patientProfile?.user, 'Patient');
  const patientCode = (l: LabResult) => l.patientProfile?.patientId || '';

  const selectLab = (lab: LabResult) => {
    setSelectedId(lab.id);
    setNotes(lab.notes || '');
  };

  const handleSaveNotes = async () => {
    if (!selected) return;
    setBusy('save');
    try {
      await labService.update(selected.id, { notes });
      success('Clinical notes saved.');
      await refreshLabs(true);
    } catch (err) {
      toastError(apiMessage(err, 'Failed to save notes.'));
    } finally {
      setBusy(null);
    }
  };

  const handleReview = async () => {
    if (!selected) return;
    setBusy('review');
    try {
      await labService.update(selected.id, { status: 'REVIEWED', notes });
      success(`Lab result "${selected.testName}" marked as reviewed.`);
      await refreshLabs(true);
    } catch (err) {
      toastError(apiMessage(err, 'Failed to mark result as reviewed.'));
    } finally {
      setBusy(null);
    }
  };

  const closeUpload = () => {
    if (uploading) return;
    setShowUpload(false);
  };

  const resetUpload = () => {
    setUploadPatient('');
    setUploadTest('');
    setUploadDate(todayInput());
    setUploadNotes('');
    setRows([{ name: '', value: '', flag: 'normal' }]);
  };

  const updateRow = (index: number, patch: Partial<DraftRow>) => {
    setRows((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uploadPatient || !uploadTest.trim()) return;
    const filled = rows.filter((r) => r.name.trim() && r.value.trim());
    setUploading(true);
    try {
      const results: Record<string, { value: string; flag: string }> = {};
      filled.forEach((r) => { results[r.name.trim()] = { value: r.value.trim(), flag: r.flag }; });
      await labService.create({
        patientId: uploadPatient,
        testName: uploadTest.trim(),
        testDate: new Date(`${uploadDate}T00:00:00`).toISOString(),
        results: filled.length > 0 ? JSON.stringify(results) : undefined,
        notes: uploadNotes.trim() || undefined,
        status: filled.length > 0 ? 'COMPLETED' : 'PENDING',
      });
      success('Lab result uploaded.');
      resetUpload();
      setShowUpload(false);
      await refreshLabs(true);
    } catch (err) {
      toastError(apiMessage(err, 'Failed to upload lab result.'));
    } finally {
      setUploading(false);
    }
  };

  const handleOpenReport = async (lab: LabResult) => {
    setDownloadingId(lab.id);
    try {
      await downloadLabReport(lab.id, lab.attachmentName, lab.testName);
    } catch (err) {
      toastError(apiMessage(err, 'Could not open the attached report.'));
    } finally {
      setDownloadingId(null);
    }
  };

  const rowsForSelected = selected ? parseRows(selected.results) : [];

  return (
    <PageTransition>
      <div className="space-y-6">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="text-2xl font-bold font-headline text-neutral-900 dark:text-white">Lab Results</h1>
            <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-0.5">Review and manage patient lab results</p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="inline-flex items-center gap-2 text-xs text-neutral-500 dark:text-neutral-400 bg-white dark:bg-neutral-900 border border-neutral-100 dark:border-neutral-800 px-3 py-1.5 rounded-full">
              <motion.span className="w-2 h-2 rounded-full bg-secondary-500" animate={{ opacity: [1, 0.3, 1] }} transition={{ duration: 1.6, repeat: Infinity }} />
              Live · {lastUpdated ? `updated ${lastUpdated.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' })}` : 'connecting…'}
            </span>
            <button
              onClick={() => { resetUpload(); setShowUpload(true); }}
              className="flex items-center gap-2 px-5 py-2.5 rounded-xl font-semibold text-sm text-white bg-gradient-to-r from-purple-500 to-indigo-400 hover:from-purple-600 hover:to-indigo-500 shadow-elevation-2 transition-all hover:scale-[1.03]"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" /></svg>
              Upload Result
            </button>
          </div>
        </div>

        {/* Filter tabs */}
        <div className="flex gap-1 p-1 bg-neutral-100 dark:bg-neutral-800 rounded-xl w-fit">
          {[
            { key: 'all' as const, label: `All (${labs.length})` },
            { key: 'pending' as const, label: `Pending (${pendingCount})` },
            { key: 'abnormal' as const, label: `Abnormal (${abnormalCount})` },
          ].map((f) => (
            <button
              key={f.key}
              onClick={() => setFilter(f.key)}
              className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition-all duration-200 ${filter === f.key ? 'bg-white dark:bg-neutral-700 text-neutral-900 dark:text-white shadow-elevation-1' : 'text-neutral-500 dark:text-neutral-400'}`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="grid lg:grid-cols-5 gap-4">
          {/* Results list */}
          <div className="lg:col-span-2">
            {filtered.length === 0 ? (
              <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-8">
                <EmptyState
                  icon="🔬"
                  title={labs.length === 0 ? 'No lab results' : 'No results'}
                  description={labs.length === 0 ? 'Uploaded lab results will appear here.' : 'No lab results match your filter.'}
                />
              </div>
            ) : (
              <motion.div variants={staggerContainer} initial="hidden" animate="show" className="space-y-3">
                {filtered.map((result) => {
                  const isSelected = selectedId === result.id;
                  const st = statusOf(result.status);
                  const abnormal = hasAbnormal(result);
                  return (
                    <motion.div key={result.id} variants={fadeUp}>
                      <MotionCard
                        onClick={() => selectLab(result)}
                        className={`bg-white dark:bg-neutral-900 rounded-2xl border shadow-elevation-1 hover:shadow-elevation-2 transition-all duration-300 hover:-translate-y-0.5 cursor-pointer ${isSelected ? 'border-purple-300 dark:border-purple-700 ring-2 ring-purple-200 dark:ring-purple-900/40' : abnormal ? 'border-accent-200 dark:border-accent-800/50' : 'border-neutral-100 dark:border-neutral-800'}`}
                      >
                        <div className="flex items-center gap-3 p-4">
                          <div className={`w-10 h-10 rounded-xl flex items-center justify-center text-lg flex-shrink-0 ${abnormal ? 'bg-accent-100 dark:bg-accent-900/40' : 'bg-purple-100 dark:bg-purple-900/40'}`}>
                            🔬
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2">
                              <p className="text-sm font-bold text-neutral-800 dark:text-neutral-100 truncate">{result.testName}</p>
                              {abnormal && <span className="text-[10px] font-bold text-accent-600 dark:text-accent-400 flex-shrink-0">⚠ Abnormal</span>}
                            </div>
                            <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
                              {patientName(result)} · {fmtDate(result.testDate)}
                              {result.attachmentName ? ' · 📎 Report attached' : ''}
                            </p>
                          </div>
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full flex-shrink-0 ${st.color}`}>{st.label}</span>
                        </div>
                      </MotionCard>
                    </motion.div>
                  );
                })}
              </motion.div>
            )}
          </div>

          {/* Detail panel */}
          <div className="lg:col-span-3 bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 shadow-elevation-1 overflow-hidden">
            <AnimatePresence mode="wait">
              {selected ? (
                <motion.div key={selected.id} variants={fadeIn} initial="hidden" animate="show" exit="exit" className="h-full flex flex-col">
                  <div className="p-5 border-b border-neutral-100 dark:border-neutral-800">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="font-bold text-neutral-900 dark:text-white">{selected.testName}</h3>
                        <p className="text-sm text-neutral-500 dark:text-neutral-400">
                          {patientName(selected)}{patientCode(selected) ? ` · ${patientCode(selected)}` : ''}
                        </p>
                        <p className="text-xs text-neutral-400 mt-0.5">{fmtDate(selected.testDate)}</p>
                      </div>
                      <span className={`px-3 py-1 rounded-full text-xs font-bold flex-shrink-0 ${statusOf(selected.status).color}`}>
                        {statusOf(selected.status).label}
                      </span>
                    </div>
                  </div>

                  <div className="flex-1 overflow-y-auto p-5 space-y-4">
                    {/* Results table */}
                    {rowsForSelected.length === 0 ? (
                      <p className="text-sm text-neutral-500 dark:text-neutral-400">No structured result values were recorded for this lab.</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead>
                            <tr className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">
                              <th className="text-left pb-3">Test</th>
                              <th className="text-right pb-3">Result</th>
                              <th className="text-right pb-3">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-neutral-50 dark:divide-neutral-800">
                            {rowsForSelected.map((r, j) => (
                              <tr key={`${r.name}-${j}`} className={r.abnormal ? 'bg-accent-50/50 dark:bg-accent-950/10' : ''}>
                                <td className="py-2.5 font-medium text-neutral-800 dark:text-neutral-100">{r.name}</td>
                                <td className={`py-2.5 text-right font-bold font-mono ${r.abnormal ? 'text-accent-600 dark:text-accent-400' : 'text-neutral-800 dark:text-neutral-100'}`}>{r.value}</td>
                                <td className="py-2.5 text-right">
                                  {r.abnormal ? <span className="text-accent-600 dark:text-accent-400 font-semibold text-xs">⚠ Abnormal</span> : <span className="text-secondary-600 dark:text-secondary-400 font-semibold text-xs">Normal</span>}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {selected.fileUrl && (
                      <button
                        type="button"
                        onClick={() => void handleOpenReport(selected)}
                        disabled={downloadingId === selected.id}
                        className="w-full flex items-center gap-3 p-3 rounded-xl border border-purple-200 dark:border-purple-800/60 bg-purple-50 dark:bg-purple-950/20 hover:bg-purple-100 dark:hover:bg-purple-900/30 transition-colors text-left disabled:opacity-60"
                      >
                        <span className="w-9 h-9 rounded-xl bg-purple-100 dark:bg-purple-900/40 flex items-center justify-center text-lg flex-shrink-0">📎</span>
                        <span className="flex-1 min-w-0">
                          <span className="block text-xs font-semibold text-purple-700 dark:text-purple-300 truncate">
                            {selected.attachmentName || 'Attached lab report'}
                          </span>
                          <span className="block text-[11px] text-neutral-500 dark:text-neutral-400">
                            {downloadingId === selected.id ? 'Preparing report…' : 'Lab report attached — click to download'}
                          </span>
                        </span>
                        <svg className="w-4 h-4 text-purple-500 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>
                      </button>
                    )}

                    {/* Doctor notes */}
                    <div>
                      <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-400 uppercase tracking-wide mb-2">Clinical Notes</label>
                      <textarea
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        rows={3}
                        placeholder="Add your clinical interpretation and recommendations..."
                        className={`${fieldClass} resize-none`}
                      />
                      <button
                        onClick={handleSaveNotes}
                        disabled={busy !== null}
                        className="mt-2 text-xs font-semibold text-purple-600 dark:text-purple-400 hover:underline disabled:opacity-50"
                      >
                        {busy === 'save' ? 'Saving...' : 'Save Notes'}
                      </button>
                    </div>

                    {selected.status !== 'REVIEWED' ? (
                      <button
                        onClick={handleReview}
                        disabled={busy !== null}
                        className="w-full py-3 rounded-xl font-semibold text-white bg-gradient-to-r from-purple-500 to-indigo-400 hover:from-purple-600 hover:to-indigo-500 shadow-elevation-2 transition-all hover:scale-[1.02] disabled:opacity-50"
                      >
                        {busy === 'review' ? 'Saving...' : 'Mark as Reviewed'}
                      </button>
                    ) : (
                      <div className="flex items-center gap-2 p-3 rounded-xl bg-secondary-50 dark:bg-secondary-950/20 border border-secondary-100 dark:border-secondary-900/40">
                        <svg className="w-4 h-4 text-secondary-500" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" /></svg>
                        <span className="text-sm font-semibold text-secondary-700 dark:text-secondary-300">Reviewed</span>
                      </div>
                    )}
                  </div>
                </motion.div>
              ) : (
                <motion.div key="empty" variants={fadeUp} initial="hidden" animate="show" exit="exit" className="h-full flex items-center justify-center p-8">
                  <EmptyState icon="🔬" title="Select a result" description="Click on a lab result to review it." />
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* Upload flyout */}
        <Flyout open={showUpload} onClose={closeUpload} title="Upload Lab Result" subtitle="Record results for a patient">
          <form onSubmit={handleUpload} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-400 mb-1.5">Patient *</label>
              <select required value={uploadPatient} onChange={(e) => setUploadPatient(e.target.value)} className={fieldClass}>
                <option value="">Select patient...</option>
                {patients.map((p) => (
                  <option key={p.id} value={p.id}>{fullName(p)}</option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-400 mb-1.5">Test Name *</label>
                <input required type="text" value={uploadTest} onChange={(e) => setUploadTest(e.target.value)} placeholder="e.g. Complete Blood Count" className={fieldClass} />
              </div>
              <div>
                <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-400 mb-1.5">Test Date *</label>
                <input required type="date" value={uploadDate} onChange={(e) => setUploadDate(e.target.value)} className={fieldClass} />
              </div>
            </div>
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-400">Result Values</label>
                <button
                  type="button"
                  onClick={() => setRows((prev) => [...prev, { name: '', value: '', flag: 'normal' }])}
                  className="text-xs font-semibold text-purple-600 dark:text-purple-400 hover:underline"
                >
                  + Add value
                </button>
              </div>
              <div className="space-y-2">
                {rows.map((row, i) => (
                  <div key={i} className="flex gap-2 items-center">
                    <input
                      type="text"
                      value={row.name}
                      onChange={(e) => updateRow(i, { name: e.target.value })}
                      placeholder="Analyte (e.g. HbA1c)"
                      className={`${fieldClass} flex-1`}
                    />
                    <input
                      type="text"
                      value={row.value}
                      onChange={(e) => updateRow(i, { value: e.target.value })}
                      placeholder="Value"
                      className={`${fieldClass} w-24`}
                    />
                    <select
                      value={row.flag}
                      onChange={(e) => updateRow(i, { flag: e.target.value as DraftRow['flag'] })}
                      className={`${fieldClass} w-24`}
                    >
                      <option value="normal">Normal</option>
                      <option value="high">High</option>
                      <option value="low">Low</option>
                    </select>
                    {rows.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setRows((prev) => prev.filter((_, idx) => idx !== i))}
                        className="text-neutral-400 hover:text-error-500 transition-colors flex-shrink-0"
                        aria-label="Remove value"
                      >
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                      </button>
                    )}
                  </div>
                ))}
              </div>
              <p className="text-[11px] text-neutral-400 mt-1.5">Leave values empty to record this lab as pending for later review.</p>
            </div>
            <div>
              <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-400 mb-1.5">Notes</label>
              <textarea value={uploadNotes} onChange={(e) => setUploadNotes(e.target.value)} rows={3} placeholder="Optional lab comments..." className={`${fieldClass} resize-none`} />
            </div>
            <div className="flex gap-3 pt-1">
              <button type="button" onClick={closeUpload} className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-neutral-600 dark:text-neutral-300 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-all">
                Cancel
              </button>
              <button type="submit" disabled={uploading || !uploadPatient || !uploadTest.trim()} className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-purple-500 to-indigo-400 disabled:opacity-50 transition-all">
                {uploading ? (
                  <span className="flex items-center justify-center gap-2">
                    <svg className="animate-spin w-4 h-4" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" /></svg>
                    Uploading...
                  </span>
                ) : 'Upload'}
              </button>
            </div>
          </form>
        </Flyout>

        <ToastContainer toasts={toasts} onClose={removeToast} />
      </div>
    </PageTransition>
  );
};
