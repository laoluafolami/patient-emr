import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  apiMessage,
  labOrderService,
  labOrderStatusLabel,
  visitService,
  Visit,
  LabOrder,
} from '../../services/emrService';
import { ConfirmActionModal } from '../../components/ConfirmActionModal';
import { StatusPill, inputCls, whenTime } from '../clinical/ui';
import { Confetti } from '../clinical/ui';

const COMMON_TESTS = [
  'Full blood count', 'Malaria parasite', 'Urinalysis', 'Fasting blood sugar',
  'Lipid profile', 'Liver function test', 'Renal function test', 'Widal test',
  'Blood group & genotype', 'HIV screening', 'Pregnancy test (β-hCG)', 'Stool microscopy',
  'Sputum AFB', 'Electrolytes (Na/K/Cl/HCO₃)', 'HbA1c', 'Thyroid function test',
];

const SAMPLE_TYPES = ['Venous blood', 'Capillary blood', 'Urine', 'Stool', 'Sputum', 'Swab', 'Other'];

const PENDING = ['ORDERED', 'SAMPLE_COLLECTED', 'RESULT_READY'];

interface Props {
  visit: Visit;
  onVisitChange: (visit: Visit) => void;
  onBusyChange?: (busy: boolean) => void;
  /** Called before the order is created — the consultation uses it to save the draft so notes aren't lost. */
  beforeSend?: () => Promise<void>;
}

export const labHasOutstanding = (visit: Visit | null) =>
  !!visit?.labOrders?.some((o) => PENDING.includes(o.status));

/** Lab ordering + results review panel shown inside an active consultation. */
export const LabOrderPanel: React.FC<Props> = ({ visit, onVisitChange, onBusyChange, beforeSend }) => {
  const [tests, setTests] = useState<string[]>([]);
  const [customTest, setCustomTest] = useState('');
  const [notes, setNotes] = useState('');
  const [sampleType, setSampleType] = useState('');
  const [sending, setSending] = useState(false);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<LabOrder | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [downloading, setDownloading] = useState<string | null>(null);

  const orders = visit.labOrders || [];
  // Mirrors the backend guard: new orders are only accepted while the doctor has the patient in consultation.
  const canOrder = visit.status === 'IN_CONSULTATION' || visit.status === 'AWAITING_REVIEW';

  useEffect(() => {
    onBusyChange?.(sending || !!busyOrderId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sending, busyOrderId]);

  // Keep a light poll while the patient is in the lab so results appear without refreshing.
  useEffect(() => {
    if (!['IN_LAB', 'AWAITING_REVIEW'].includes(visit.status)) return;
    const timer = setInterval(async () => {
      try {
        const fresh = await visitService.get(visit.id);
        onVisitChange(fresh);
      } catch {
        // Next tick retries.
      }
    }, 10000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visit.id, visit.status]);

  const toggleTest = (name: string) =>
    setTests((prev) => (prev.includes(name) ? prev.filter((t) => t !== name) : [...prev, name]));

  const addCustomTest = () => {
    const t = customTest.trim();
    if (!t) return;
    if (!tests.some((x) => x.toLowerCase() === t.toLowerCase())) setTests((prev) => [...prev, t]);
    setCustomTest('');
  };

  const refreshVisit = async () => {
    try {
      onVisitChange(await visitService.get(visit.id));
    } catch {
      // The caller already updated state from the response; a stale poll will self-heal.
    }
  };

  const handleSend = async () => {
    setError('');
    setNotice('');
    if (tests.length === 0) {
      setError('Select at least one test to order.');
      return;
    }
    setSending(true);
    try {
      if (beforeSend) await beforeSend();
      await labOrderService.create({
        visitId: visit.id,
        tests,
        clinicalNotes: notes.trim() || undefined,
        sampleType: sampleType || undefined,
      });
      setTests([]);
      setCustomTest('');
      setNotes('');
      setSampleType('');
      setNotice('Lab order sent. Direct the patient to the laboratory with the request.');
      await refreshVisit();
    } catch (err) {
      setError(apiMessage(err, 'Could not send the lab order.'));
    } finally {
      setSending(false);
    }
  };

  const handleReview = async (order: LabOrder) => {
    setError('');
    setNotice('');
    setBusyOrderId(order.id);
    try {
      await labOrderService.review(order.id);
      setNotice('Results marked as reviewed. Discuss them with the patient and complete the consultation.');
      await refreshVisit();
    } catch (err) {
      setError(apiMessage(err, 'Could not mark the results as reviewed.'));
      await refreshVisit();
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleCancel = async (order: LabOrder, reason: string) => {
    await labOrderService.cancel(order.id, reason || 'Cancelled by ordering doctor');
    setCancelTarget(null);
    await refreshVisit();
  };

  const download = async (resultId: string, name?: string | null) => {
    setDownloading(resultId);
    setError('');
    try {
      const blob = await labOrderService.fetchResultFile(resultId);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name || 'lab-result';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (err) {
      setError(apiMessage(err, 'Could not download the attachment.'));
    } finally {
      setDownloading(null);
    }
  };

  const parseResult = (raw?: string | null): string => {
    if (!raw) return '—';
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map((r: any) => `${r.name ?? r.test ?? ''}: ${r.value ?? r.result ?? ''}`).join(' · ');
      if (parsed && typeof parsed === 'object') return Object.entries(parsed).map(([k, v]) => `${k}: ${(v as any)?.value ?? v}`).join(' · ');
    } catch {
      // Plain text result.
    }
    return raw;
  };

  return (
    <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 shadow-elevation-1 overflow-hidden">
      <div className="flex items-center justify-between px-5 py-4 border-b border-neutral-100 dark:border-neutral-800 bg-gradient-to-r from-cyan-50 to-teal-50 dark:from-cyan-950/30 dark:to-teal-950/20">
        <div className="flex items-center gap-2.5">
          <span className="w-8 h-8 rounded-xl bg-gradient-to-br from-cyan-500 to-teal-500 text-white flex items-center justify-center">
            <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" className="w-4.5 h-4.5" style={{ width: 18, height: 18 }}>
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19.428 15.428a2 2 0 00-1.022-.547l-2.387-.477a6 6 0 00-3.86.517l-.318.158a6 6 0 01-3.86.517L6.05 15.21a2 2 0 00-1.806.547M8 4h8l-1 1v5.172a2 2 0 00.586 1.414l5 5c1.26 1.26.367 3.414-1.415 3.414H4.828c-1.782 0-2.674-2.154-1.414-3.414l5-5A2 2 0 009 10.172V5L8 4z" />
            </svg>
          </span>
          <div>
            <h3 className="font-bold text-neutral-900 dark:text-white text-sm">Laboratory</h3>
            <p className="text-[11px] text-neutral-500 dark:text-neutral-400">Order tests, send the patient to the lab, then review the results together.</p>
          </div>
        </div>
        <StatusPill status={visit.status} label={visit.status === 'IN_LAB' ? 'Patient in lab' : visit.status === 'AWAITING_REVIEW' ? 'Awaiting review' : 'Consultation'} />
      </div>

      <div className="p-5 space-y-5">
        {error && (
          <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} className="rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 px-4 py-2.5 text-sm text-rose-700 dark:text-rose-300">
            {error}
          </motion.div>
        )}
        {notice && (
          <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} className="relative overflow-hidden rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 px-4 py-2.5 text-sm text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
            <Confetti seed={notice.length} />
            <span className="relative">✓ {notice}</span>
          </motion.div>
        )}

        {visit.status === 'IN_LAB' && (
          <div className="rounded-xl border border-dashed border-cyan-300 dark:border-cyan-800 bg-cyan-50/60 dark:bg-cyan-950/20 px-4 py-3 text-sm text-cyan-800 dark:text-cyan-200">
            Patient is with the laboratory. Results will appear here automatically as soon as they are released.
          </div>
        )}

        {/* Order form */}
        {canOrder && (
          <div className="space-y-3">
            <p className="text-xs font-semibold text-neutral-600 dark:text-neutral-400 uppercase tracking-wide">Order tests</p>
            <div className="flex flex-wrap gap-1.5">
              {COMMON_TESTS.map((t) => {
                const on = tests.includes(t);
                return (
                  <motion.button
                    key={t}
                    type="button"
                    whileTap={{ scale: 0.94 }}
                    onClick={() => toggleTest(t)}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-all ${
                      on
                        ? 'bg-cyan-600 border-cyan-600 text-white shadow-elevation-1'
                        : 'bg-neutral-50 dark:bg-neutral-800 border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 hover:border-cyan-300'
                    }`}
                  >
                    {on ? '✓ ' : '+ '}{t}
                  </motion.button>
                );
              })}
              {tests.filter((t) => !COMMON_TESTS.includes(t)).map((t) => (
                <button key={t} type="button" onClick={() => toggleTest(t)} className="px-3 py-1.5 rounded-full text-xs font-semibold border bg-cyan-600 border-cyan-600 text-white">
                  ✓ {t} ✕
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <input
                value={customTest}
                onChange={(e) => setCustomTest(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addCustomTest(); } }}
                placeholder="Add another test and press Enter…"
                className={inputCls}
                maxLength={100}
              />
              <button type="button" onClick={addCustomTest} className="px-4 rounded-xl text-xs font-bold text-cyan-700 dark:text-cyan-300 bg-cyan-50 dark:bg-cyan-950/40 hover:bg-cyan-100 dark:hover:bg-cyan-950/60 flex-shrink-0">
                Add
              </button>
            </div>
            <div className="grid sm:grid-cols-2 gap-3">
              <select value={sampleType} onChange={(e) => setSampleType(e.target.value)} className={inputCls}>
                <option value="">Sample type (optional)</option>
                {SAMPLE_TYPES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
              <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Clinical notes for the lab (optional)" className={inputCls} maxLength={2000} />
            </div>
            <motion.button
              type="button"
              whileHover={{ scale: tests.length ? 1.015 : 1 }}
              whileTap={{ scale: tests.length ? 0.98 : 1 }}
              onClick={handleSend}
              disabled={sending || tests.length === 0}
              className="w-full py-3 rounded-xl text-sm font-bold text-white bg-gradient-to-r from-cyan-500 to-teal-500 hover:from-cyan-600 hover:to-teal-600 shadow-elevation-2 disabled:opacity-50 flex items-center justify-center gap-2"
            >
              {sending ? 'Sending to laboratory…' : `Send patient to lab${tests.length ? ` · ${tests.length} test${tests.length > 1 ? 's' : ''}` : ''} →`}
            </motion.button>
          </div>
        )}

        {/* Existing orders */}
        {orders.length === 0 ? (
          <p className="text-xs text-neutral-400 dark:text-neutral-500">No lab tests ordered for this visit yet.</p>
        ) : (
          <div className="space-y-3">
            <p className="text-xs font-semibold text-neutral-600 dark:text-neutral-400 uppercase tracking-wide">Lab orders for this visit</p>
            <AnimatePresence initial={false}>
              {orders.map((o) => (
                <motion.div
                  key={o.id}
                  layout
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  className={`rounded-2xl border p-4 ${
                    o.status === 'RESULT_READY'
                      ? 'border-amber-300 dark:border-amber-700/70 bg-amber-50/60 dark:bg-amber-950/20'
                      : o.status === 'REVIEWED'
                      ? 'border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/40 dark:bg-emerald-950/10'
                      : 'border-neutral-200 dark:border-neutral-800 bg-neutral-50/60 dark:bg-neutral-800/30'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <StatusPill status={o.status} label={labOrderStatusLabel[o.status]} />
                      <span className="text-[11px] text-neutral-500 dark:text-neutral-400">Ordered {whenTime(o.orderedAt)}{o.sampleType ? ` · ${o.sampleType}` : ''}</span>
                    </div>
                    <div className="flex gap-2">
                      {o.status === 'ORDERED' && (
                        <button onClick={() => setCancelTarget(o)} disabled={busyOrderId === o.id} className="text-[11px] font-semibold text-neutral-500 hover:text-rose-600 disabled:opacity-50">Cancel order</button>
                      )}
                      {o.status === 'RESULT_READY' && (
                        <motion.button
                          whileTap={{ scale: 0.96 }}
                          onClick={() => void handleReview(o)}
                          disabled={busyOrderId === o.id}
                          className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 shadow-elevation-1 disabled:opacity-60"
                        >
                          {busyOrderId === o.id ? 'Saving…' : '✓ Mark results reviewed'}
                        </motion.button>
                      )}
                    </div>
                  </div>
                  {o.clinicalNotes && (
                    <p className="text-xs text-neutral-600 dark:text-neutral-300 mt-2"><span className="font-semibold">Notes for lab:</span> {o.clinicalNotes}</p>
                  )}
                  <div className="mt-3 space-y-2">
                    {o.results.map((r) => (
                      <div key={r.id} className="rounded-xl bg-white dark:bg-neutral-900 border border-neutral-100 dark:border-neutral-800 px-3 py-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-sm font-bold text-neutral-800 dark:text-neutral-100">{r.testName}</p>
                          <span className={`text-[10px] font-bold uppercase tracking-wide ${r.status === 'COMPLETED' || r.status === 'REVIEWED' ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`}>
                            {r.status === 'PENDING' ? 'Awaiting lab' : r.status === 'COMPLETED' ? 'Result ready' : 'Reviewed'}
                          </span>
                        </div>
                        {r.status !== 'PENDING' && (
                          <>
                            <p className="text-sm text-neutral-700 dark:text-neutral-200 mt-1 break-words">{parseResult(r.results)}</p>
                            {r.notes && <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">Lab comment: {r.notes}</p>}
                            <div className="flex flex-wrap items-center gap-3 mt-1.5">
                              {r.resultedAt && <span className="text-[11px] text-neutral-400">Resulted {whenTime(r.resultedAt)}{r.resultedBy ? ` by ${r.resultedBy.firstName} ${r.resultedBy.lastName}` : ''}</span>}
                              {r.attachmentName && (
                                <button
                                  onClick={() => void download(r.id, r.attachmentName)}
                                  disabled={downloading === r.id}
                                  className="text-[11px] font-semibold text-cyan-700 dark:text-cyan-300 hover:underline disabled:opacity-50"
                                >
                                  {downloading === r.id ? 'Downloading…' : `📎 ${r.attachmentName}`}
                                </button>
                              )}
                            </div>
                          </>
                        )}
                      </div>
                    ))}
                  </div>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        )}
      </div>

      <ConfirmActionModal
        open={cancelTarget !== null}
        title="Cancel this lab order?"
        subject={cancelTarget ? `${cancelTarget.tests.join(', ')}${cancelTarget.sampleType ? ` · ${cancelTarget.sampleType}` : ''}` : undefined}
        description="The lab will not run any test on this order. It stays on the patient's record as cancelled."
        consequences={[
          'Pending tests on this order are withdrawn and will not be resulted.',
          'The lab is told the order was cancelled by the doctor.',
          'If testing is still needed, a new order has to be raised.',
        ]}
        reason={{ label: 'Reason for cancelling', placeholder: 'e.g. Ordered for the wrong patient', maxLength: 200 }}
        confirmLabel="Cancel order"
        busyLabel="Cancelling…"
        cancelLabel="Keep order"
        errorFallback="Could not cancel the lab order."
        onClose={() => setCancelTarget(null)}
        onConfirm={(why) => (cancelTarget ? handleCancel(cancelTarget, why) : Promise.resolve())}
      />
    </div>
  );
};
