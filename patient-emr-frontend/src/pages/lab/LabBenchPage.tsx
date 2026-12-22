import React, { useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ToastContainer, useToast } from '../../components/Toast';
import { EmptyState } from '../../components/dashboard/EmptyState';
import { AmbientOrbs, AnimatedNumber, ErrorPanel, Flyout, MotionCard, PageTransition, Skeleton, fadeUp, staggerContainer } from '../../components/motion';
import { useLiveData } from '../../hooks/useLiveData';
import {
  apiMessage,
  fullName,
  labOrderService,
  labOrderStatusLabel,
  LabOrder,
  LabResult,
} from '../../services/emrService';
import { Confetti, Field, PatientAvatar, StatusPill, inputCls, whenTime } from '../clinical/ui';

const SAMPLE_TYPES = ['Venous blood', 'Capillary blood', 'Urine', 'Stool', 'Sputum', 'Swab', 'Other'];

const COLUMNS: Array<{ status: LabOrder['status']; title: string; hint: string; accent: string; icon: string }> = [
  { status: 'ORDERED', title: 'Awaiting sample', hint: 'Patient arrived — receive & collect', accent: 'from-fuchsia-500 to-rose-500', icon: '🩸' },
  { status: 'SAMPLE_COLLECTED', title: 'On the bench', hint: 'Run tests and enter results', accent: 'from-violet-500 to-fuchsia-500', icon: '🔬' },
  { status: 'RESULT_READY', title: 'Sent to doctor', hint: 'Awaiting doctor review', accent: 'from-emerald-500 to-teal-500', icon: '📤' },
];

export const LabBenchPage: React.FC = () => {
  const { toasts, success, error: toastError, removeToast } = useToast();
  const { data: orders, loading, error, lastUpdated, refresh, setData } = useLiveData<LabOrder[]>(() => labOrderService.list(), [], 12000);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showReviewed, setShowReviewed] = useState(false);

  // sample collection state
  const [sampleType, setSampleType] = useState('');
  const [collecting, setCollecting] = useState(false);

  // result entry state, keyed by resultId
  const [resultDraft, setResultDraft] = useState<Record<string, { results: string; notes: string; file: File | null }>>({});
  const [savingResultId, setSavingResultId] = useState<string | null>(null);
  const [fileErrors, setFileErrors] = useState<Record<string, string>>({});
  const fileInputs = useRef<Record<string, HTMLInputElement | null>>({});
  const [justCompleted, setJustCompleted] = useState<LabOrder | null>(null);

  const list = orders || [];
  const selected = list.find((o) => o.id === selectedId) || null;

  const stats = useMemo(() => {
    const by = (s: LabOrder['status']) => list.filter((o) => o.status === s).length;
    return { ordered: by('ORDERED'), bench: by('SAMPLE_COLLECTED'), ready: by('RESULT_READY'), reviewed: by('REVIEWED') };
  }, [list]);

  const reviewed = useMemo(() => list.filter((o) => ['REVIEWED', 'CANCELLED'].includes(o.status)).slice(0, 30), [list]);

  const openOrder = (o: LabOrder) => {
    setSelectedId(o.id);
    setSampleType(o.sampleType || '');
    setJustCompleted(null);
  };

  const replaceOrder = (updated: LabOrder) => {
    setData((prev) => prev?.map((o) => (o.id === updated.id ? updated : o)) || prev);
  };

  const handleCollect = async () => {
    if (!selected) return;
    setCollecting(true);
    try {
      const res = await labOrderService.collectSample(selected.id, sampleType.trim() || undefined);
      replaceOrder(res.data.order);
      success(res.message || 'Sample marked as collected.');
      setSampleType('');
    } catch (err) {
      toastError(apiMessage(err, 'Could not mark the sample as collected.'));
    } finally {
      setCollecting(false);
    }
  };

  const draftFor = (r: LabResult) => resultDraft[r.id] || { results: '', notes: '', file: null };

  const setDraft = (r: LabResult, patch: Partial<{ results: string; notes: string; file: File | null }>) =>
    setResultDraft((d) => ({ ...d, [r.id]: { ...draftFor(r), ...patch } }));

  const handleFile = (r: LabResult, file: File | null) => {
    setFileErrors((e) => ({ ...e, [r.id]: '' }));
    if (!file) {
      setDraft(r, { file: null });
      return;
    }
    const allowed = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];
    if (!allowed.includes(file.type)) {
      setFileErrors((e) => ({ ...e, [r.id]: 'Only PDF, PNG, JPEG or WebP reports are accepted.' }));
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setFileErrors((e) => ({ ...e, [r.id]: 'The report file must be 10 MB or smaller.' }));
      return;
    }
    setDraft(r, { file });
  };

  const handleSaveResult = async (r: LabResult) => {
    const draft = draftFor(r);
    if (!draft.results.trim()) {
      toastError(`Enter the result for ${r.testName}.`);
      return;
    }
    setSavingResultId(r.id);
    try {
      const res = await labOrderService.enterResult(r.id, { results: draft.results.trim(), notes: draft.notes.trim() || undefined, file: draft.file });
      replaceOrder(res.data.order);
      setResultDraft((d) => {
        const next = { ...d };
        delete next[r.id];
        return next;
      });
      if (res.data.order.status === 'RESULT_READY') {
        success(res.message || 'All results complete — sent to the ordering doctor.');
        setJustCompleted(res.data.order);
        setSelectedId(null);
      } else {
        success(res.message || 'Result saved.');
      }
    } catch (err) {
      toastError(apiMessage(err, 'Could not save this result.'));
    } finally {
      setSavingResultId(null);
    }
  };

  const downloadFile = async (r: LabResult) => {
    try {
      const blob = await labOrderService.fetchResultFile(r.id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = r.attachmentName || `${r.testName.replace(/\s+/g, '-')}-report`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (err) {
      toastError(apiMessage(err, 'Could not download the report file.'));
    }
  };

  return (
    <PageTransition>
      <ToastContainer toasts={toasts} onClose={removeToast} />
      <div className="space-y-6">
        {/* Hero */}
        <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-fuchsia-600 via-rose-500 to-orange-400 text-white p-6 sm:p-7 shadow-elevation-3">
          <AmbientOrbs />
          <div className="relative flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-widest text-white/70">Laboratory · Specimen to result</p>
              <h1 className="text-2xl sm:text-3xl font-bold font-headline mt-1">Lab Bench</h1>
              <p className="text-sm text-white/80 mt-1 max-w-xl">Receive patients sent by the doctor, take samples, run tests, attach reports and send results back for review.</p>
            </div>
            <div className="flex items-center gap-2 text-xs bg-white/15 backdrop-blur px-3 py-1.5 rounded-full">
              <motion.span className="w-2 h-2 rounded-full bg-emerald-300" animate={{ opacity: [1, 0.3, 1] }} transition={{ duration: 1.6, repeat: Infinity }} />
              Live · {lastUpdated ? `updated ${lastUpdated.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' })}` : 'connecting…'}
            </div>
          </div>
          <div className="relative grid grid-cols-2 sm:grid-cols-4 gap-3 mt-6">
            {[
              { label: 'Awaiting sample', value: stats.ordered },
              { label: 'On the bench', value: stats.bench },
              { label: 'Sent to doctor', value: stats.ready },
              { label: 'Reviewed today', value: stats.reviewed },
            ].map((s) => (
              <div key={s.label} className="rounded-2xl bg-white/15 backdrop-blur px-4 py-3 border border-white/10">
                <p className="text-[11px] font-semibold text-white/75 uppercase tracking-wide">{s.label}</p>
                <AnimatedNumber value={s.value} className="text-2xl font-bold font-headline mt-0.5 block" />
              </div>
            ))}
          </div>
        </div>

        {justCompleted && (
          <motion.div initial={{ opacity: 0, y: -10, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} className="relative overflow-hidden rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-5 flex items-center gap-4">
            <Confetti seed={justCompleted.id.length} />
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-emerald-400 to-teal-400 text-white flex items-center justify-center text-lg flex-shrink-0">📤</div>
            <div className="flex-1 min-w-0">
              <p className="font-bold text-emerald-900 dark:text-emerald-200">
                Results for {justCompleted.patientProfile?.user ? fullName(justCompleted.patientProfile.user) : 'the patient'} are complete
              </p>
              <p className="text-sm text-emerald-700 dark:text-emerald-300 mt-0.5">
                Sent automatically to {justCompleted.visit?.doctor ? `Dr. ${fullName(justCompleted.visit.doctor)}` : 'the ordering doctor'} for review with the patient.
              </p>
            </div>
            <button onClick={() => setJustCompleted(null)} className="text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:underline">Dismiss</button>
          </motion.div>
        )}

        {loading ? (
          <div className="grid lg:grid-cols-3 gap-4">
            {[0, 1, 2].map((c) => (
              <div key={c} className="space-y-3">
                <Skeleton className="h-10 rounded-2xl" />
                {[0, 1].map((i) => <Skeleton key={i} className="h-36 rounded-2xl" />)}
              </div>
            ))}
          </div>
        ) : error ? (
          <ErrorPanel message={error} onRetry={() => refresh(false)} />
        ) : (
          <div className="grid lg:grid-cols-3 gap-4 items-start">
            {COLUMNS.map((col) => {
              const items = list.filter((o) => o.status === col.status).reverse();
              return (
                <div key={col.status} className="rounded-3xl bg-neutral-50/70 dark:bg-neutral-900/50 border border-neutral-100 dark:border-neutral-800 p-3 sm:p-4">
                  <div className="flex items-center justify-between px-1 mb-3">
                    <div className="flex items-center gap-2.5">
                      <span className={`w-9 h-9 rounded-xl bg-gradient-to-br ${col.accent} text-white flex items-center justify-center text-base shadow-elevation-1`}>{col.icon}</span>
                      <div>
                        <h2 className="font-bold text-sm text-neutral-900 dark:text-white">{col.title}</h2>
                        <p className="text-[11px] text-neutral-500 dark:text-neutral-400">{col.hint}</p>
                      </div>
                    </div>
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200">{items.length}</span>
                  </div>
                  {items.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-neutral-200 dark:border-neutral-700 px-4 py-8 text-center text-xs text-neutral-400">
                      Nothing here right now
                    </div>
                  ) : (
                    <motion.div variants={staggerContainer} initial="hidden" animate="show" className="space-y-3">
                      <AnimatePresence mode="popLayout">
                        {items.map((o) => {
                          const patient = o.patientProfile?.user;
                          const done = o.results.filter((r) => r.status === 'COMPLETED').length;
                          return (
                            <MotionCard key={o.id} onClick={() => openOrder(o)} className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-100 dark:border-neutral-800 p-4 shadow-elevation-1 hover:shadow-elevation-3 hover:border-fuchsia-200 dark:hover:border-fuchsia-800/60 transition-all cursor-pointer">
                              <div className="flex items-center gap-3">
                                <PatientAvatar first={patient?.firstName} last={patient?.lastName} size="sm" tone="from-fuchsia-400 to-rose-400" />
                                <div className="flex-1 min-w-0">
                                  <p className="font-bold text-sm text-neutral-900 dark:text-white truncate">{patient ? fullName(patient) : 'Patient'}</p>
                                  <p className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                                    {o.patientProfile?.patientId || '—'}{o.visit?.doctor ? ` · Dr. ${fullName(o.visit.doctor)}` : ''} · {whenTime(o.orderedAt)}
                                  </p>
                                </div>
                                <StatusPill status={o.status} label={labOrderStatusLabel[o.status]} pulse={o.status !== 'RESULT_READY'} />
                              </div>
                              <div className="flex flex-wrap gap-1.5 mt-3">
                                {o.results.map((r) => (
                                  <span
                                    key={r.id}
                                    className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                                      r.status === 'COMPLETED'
                                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60'
                                        : 'bg-neutral-50 text-neutral-600 border-neutral-200 dark:bg-neutral-800 dark:text-neutral-300 dark:border-neutral-700'
                                    }`}
                                  >
                                    {r.status === 'COMPLETED' ? '✓ ' : '○ '}{r.testName}
                                  </span>
                                ))}
                              </div>
                              {o.status === 'SAMPLE_COLLECTED' && o.results.length > 0 && (
                                <div className="mt-3">
                                  <div className="flex justify-between text-[10px] font-semibold text-neutral-400 mb-1">
                                    <span>Results entered</span><span>{done}/{o.results.length}</span>
                                  </div>
                                  <div className="h-1.5 rounded-full bg-neutral-100 dark:bg-neutral-800 overflow-hidden">
                                    <motion.div className="h-full rounded-full bg-gradient-to-r from-fuchsia-500 to-rose-500" initial={{ width: 0 }} animate={{ width: `${o.results.length ? (done / o.results.length) * 100 : 0}%` }} transition={{ duration: 0.5 }} />
                                  </div>
                                </div>
                              )}
                              {o.status === 'ORDERED' && (
                                <div className="mt-3 inline-flex items-center gap-1.5 text-xs font-bold text-fuchsia-600 dark:text-fuchsia-400">
                                  Receive patient & collect sample
                                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 5l7 7-7 7" /></svg>
                                </div>
                              )}
                              {o.status === 'SAMPLE_COLLECTED' && done < o.results.length && (
                                <div className="mt-3 inline-flex items-center gap-1.5 text-xs font-bold text-violet-600 dark:text-violet-400">
                                  Enter results
                                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 5l7 7-7 7" /></svg>
                                </div>
                              )}
                            </MotionCard>
                          );
                        })}
                      </AnimatePresence>
                    </motion.div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Reviewed / cancelled history */}
        <div>
          <button onClick={() => setShowReviewed((v) => !v)} className="inline-flex items-center gap-2 text-sm font-semibold text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white">
            <svg className={`w-4 h-4 transition-transform ${showReviewed ? 'rotate-90' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
            Completed & cancelled orders ({reviewed.length})
          </button>
          <AnimatePresence initial={false}>
            {showReviewed && (
              <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
                <div className="pt-3">
                  {reviewed.length === 0 ? (
                    <EmptyState icon="🗂️" title="No completed orders yet" description="Orders appear here once the doctor has reviewed the results or the order was cancelled." />
                  ) : (
                    <div className="space-y-2">
                      {reviewed.map((o) => (
                        <div key={o.id} className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-100 dark:border-neutral-800 px-4 py-3 flex items-center gap-3">
                          <PatientAvatar first={o.patientProfile?.user?.firstName} last={o.patientProfile?.user?.lastName} size="sm" tone="from-neutral-300 to-neutral-400" />
                          <div className="flex-1 min-w-0">
                            <p className="font-semibold text-sm text-neutral-900 dark:text-white truncate">{o.patientProfile?.user ? fullName(o.patientProfile.user) : 'Patient'}</p>
                            <p className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                              {o.results.map((r) => r.testName).join(', ')} · ordered {whenTime(o.orderedAt)}
                              {o.reviewedBy ? ` · reviewed by Dr. ${fullName(o.reviewedBy)}` : ''}
                            </p>
                          </div>
                          <StatusPill status={o.status} label={labOrderStatusLabel[o.status]} />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Order detail flyout */}
        <Flyout
          open={!!selected}
          onClose={() => setSelectedId(null)}
          widthClass="max-w-xl"
          title={selected?.patientProfile?.user ? fullName(selected.patientProfile.user) : 'Lab order'}
          subtitle={selected ? `${selected.patientProfile?.patientId || ''} · Ordered ${whenTime(selected.orderedAt)}${selected.visit?.doctor ? ` by Dr. ${fullName(selected.visit.doctor)}` : ''}` : ''}
        >
          {selected && (
            <motion.div variants={fadeUp} initial="hidden" animate="show" className="space-y-5">
              <div className="rounded-2xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-100 dark:border-neutral-800 p-4 space-y-2 text-sm">
                <div className="flex justify-between gap-3">
                  <span className="text-neutral-500 dark:text-neutral-400">Ordering doctor</span>
                  <span className="font-semibold text-neutral-900 dark:text-white">{selected.visit?.doctor ? `Dr. ${fullName(selected.visit.doctor)}` : '—'}</span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-neutral-500 dark:text-neutral-400">Visit reason</span>
                  <span className="font-semibold text-neutral-900 dark:text-white text-right">{selected.visit?.reason || '—'}</span>
                </div>
                {selected.patientProfile?.hmoProvider && (
                  <div className="flex justify-between gap-3">
                    <span className="text-neutral-500 dark:text-neutral-400">HMO</span>
                    <span className="font-semibold text-emerald-700 dark:text-emerald-300">{selected.patientProfile.hmoProvider}</span>
                  </div>
                )}
                {selected.clinicalNotes && (
                  <div className="pt-1 border-t border-neutral-200 dark:border-neutral-700">
                    <p className="text-[11px] uppercase tracking-wide font-semibold text-neutral-400 mb-1">Clinical notes from doctor</p>
                    <p className="text-neutral-700 dark:text-neutral-200">{selected.clinicalNotes}</p>
                  </div>
                )}
              </div>

              {selected.status === 'ORDERED' && (
                <div className="space-y-3">
                  <div className="rounded-2xl border border-fuchsia-200 dark:border-fuchsia-800/60 bg-fuchsia-50/60 dark:bg-fuchsia-950/20 p-4 text-sm text-fuchsia-800 dark:text-fuchsia-200">
                    <p className="font-bold">Patient received at the lab</p>
                    <p className="text-xs mt-0.5 opacity-80">Confirm the sample type you are taking, then mark the sample as collected to begin testing.</p>
                  </div>
                  <Field label="Sample type">
                    <input list="sample-types" value={sampleType} onChange={(e) => setSampleType(e.target.value)} placeholder="e.g. Venous blood" className={inputCls} />
                    <datalist id="sample-types">{SAMPLE_TYPES.map((s) => <option key={s} value={s} />)}</datalist>
                  </Field>
                  <Field label="Tests ordered">
                    <div className="flex flex-wrap gap-1.5">
                      {selected.results.map((r) => (
                        <span key={r.id} className="px-2.5 py-1 rounded-full text-xs font-semibold bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200">{r.testName}</span>
                      ))}
                    </div>
                  </Field>
                  <motion.button whileHover={{ scale: 1.015 }} whileTap={{ scale: 0.98 }} onClick={handleCollect} disabled={collecting} className="w-full py-3.5 rounded-2xl font-bold text-white bg-gradient-to-r from-fuchsia-600 to-rose-500 hover:from-fuchsia-700 hover:to-rose-600 shadow-elevation-2 disabled:opacity-60">
                    {collecting ? 'Recording sample…' : '🩸 Sample collected — start testing'}
                  </motion.button>
                </div>
              )}

              {(selected.status === 'SAMPLE_COLLECTED' || selected.status === 'RESULT_READY' || selected.status === 'REVIEWED') && (
                <div className="space-y-4">
                  {selected.sampleType && (
                    <p className="text-xs text-neutral-500 dark:text-neutral-400">
                      Sample: <span className="font-semibold text-neutral-700 dark:text-neutral-200">{selected.sampleType}</span>
                      {selected.sampleCollectedAt ? ` · collected ${whenTime(selected.sampleCollectedAt)}` : ''}
                      {selected.sampleCollectedBy ? ` by ${fullName(selected.sampleCollectedBy)}` : ''}
                    </p>
                  )}
                  {selected.results.map((r, idx) => {
                    const editable = selected.status === 'SAMPLE_COLLECTED' && r.status !== 'COMPLETED';
                    const draft = draftFor(r);
                    const existingFile = r.attachmentName;
                    return (
                      <motion.div key={r.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: idx * 0.05 }} className="rounded-2xl border border-neutral-200 dark:border-neutral-700 p-4 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <p className="font-bold text-sm text-neutral-900 dark:text-white">{r.testName}</p>
                          {r.status === 'COMPLETED' ? (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60">✓ Result entered</span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/60">Pending</span>
                          )}
                        </div>

                        {editable ? (
                          <>
                            <Field label="Result / findings" required>
                              <textarea value={draft.results} onChange={(e) => setDraft(r, { results: e.target.value })} rows={3} placeholder={`e.g. ${r.testName} — value, unit, reference range`} className={inputCls} maxLength={5000} />
                            </Field>
                            <Field label="Lab comments (optional)">
                              <input value={draft.notes} onChange={(e) => setDraft(r, { notes: e.target.value })} placeholder="Anything the doctor should note" className={inputCls} maxLength={2000} />
                            </Field>
                            <div>
                              <p className="text-xs font-semibold text-neutral-600 dark:text-neutral-300 mb-1.5">Attach report file (optional · PDF, PNG, JPEG or WebP · max 10 MB)</p>
                              <input ref={(el) => { fileInputs.current[r.id] = el; }} type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => handleFile(r, e.target.files?.[0] || null)} />
                              {draft.file ? (
                                <div className="flex items-center gap-2 rounded-xl border border-fuchsia-200 dark:border-fuchsia-800/60 bg-fuchsia-50/60 dark:bg-fuchsia-950/20 px-3 py-2.5">
                                  <span className="text-base">📎</span>
                                  <span className="text-xs font-semibold text-neutral-800 dark:text-neutral-100 truncate flex-1">{draft.file.name} · {(draft.file.size / 1024).toFixed(0)} KB</span>
                                  <button type="button" onClick={() => handleFile(r, null)} className="text-xs font-bold text-rose-600 hover:underline">Remove</button>
                                </div>
                              ) : (
                                <button type="button" onClick={() => fileInputs.current[r.id]?.click()} className="w-full rounded-xl border-2 border-dashed border-neutral-200 dark:border-neutral-700 hover:border-fuchsia-300 dark:hover:border-fuchsia-700 px-3 py-3 text-xs font-semibold text-neutral-500 dark:text-neutral-400 transition-colors">
                                  📎 Click to attach a scanned or digital report
                                </button>
                              )}
                              {fileErrors[r.id] && <p className="text-xs text-rose-600 mt-1">{fileErrors[r.id]}</p>}
                            </div>
                            <motion.button whileHover={{ scale: 1.01 }} whileTap={{ scale: 0.98 }} onClick={() => handleSaveResult(r)} disabled={savingResultId === r.id} className="w-full py-2.5 rounded-xl font-bold text-sm text-white bg-gradient-to-r from-violet-600 to-fuchsia-500 hover:from-violet-700 hover:to-fuchsia-600 disabled:opacity-60">
                              {savingResultId === r.id ? 'Saving result…' : 'Save result'}
                            </motion.button>
                          </>
                        ) : (
                          <div className="space-y-2 text-sm">
                            <p className="whitespace-pre-wrap rounded-xl bg-neutral-50 dark:bg-neutral-800/60 p-3 text-neutral-800 dark:text-neutral-100">{r.results || 'No result recorded.'}</p>
                            {r.notes && <p className="text-xs text-neutral-500 dark:text-neutral-400"><span className="font-semibold">Lab comment:</span> {r.notes}</p>}
                            {r.resultedAt && <p className="text-[11px] text-neutral-400">{r.resultedBy ? `By ${fullName(r.resultedBy)} · ` : ''}{whenTime(r.resultedAt)}</p>}
                            {existingFile && (
                              <button onClick={() => downloadFile(r)} className="inline-flex items-center gap-1.5 text-xs font-bold text-fuchsia-600 dark:text-fuchsia-400 hover:underline">
                                📎 {existingFile}
                              </button>
                            )}
                          </div>
                        )}
                      </motion.div>
                    );
                  })}
                </div>
              )}

              {selected.status === 'RESULT_READY' && (
                <div className="rounded-2xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50 dark:bg-emerald-950/30 p-4 text-sm text-emerald-800 dark:text-emerald-200">
                  <p className="font-bold">All results have been sent to {selected.visit?.doctor ? `Dr. ${fullName(selected.visit.doctor)}` : 'the ordering doctor'}.</p>
                  <p className="text-xs mt-0.5 opacity-80">The doctor will review the results with the patient. This order closes once reviewed.</p>
                </div>
              )}

              {selected.status === 'REVIEWED' && (
                <div className="rounded-2xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800/60 p-4 text-sm text-neutral-700 dark:text-neutral-200">
                  <p className="font-semibold">Reviewed{selected.reviewedBy ? ` by Dr. ${fullName(selected.reviewedBy)}` : ''}{selected.reviewedAt ? ` · ${whenTime(selected.reviewedAt)}` : ''}</p>
                </div>
              )}
            </motion.div>
          )}
        </Flyout>
      </div>
    </PageTransition>
  );
};
