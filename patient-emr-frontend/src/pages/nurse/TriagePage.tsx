import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ToastContainer, useToast } from '../../components/Toast';
import { EmptyState } from '../../components/dashboard/EmptyState';
import { AmbientOrbs, AnimatedNumber, ErrorPanel, Flyout, MotionCard, PageTransition, Skeleton, fadeUp, staggerContainer } from '../../components/motion';
import { useLiveData } from '../../hooks/useLiveData';
import { apiMessage, fullName, visitStatusLabel, visitService, Visit } from '../../services/emrService';
import { Confetti, Field, PatientAvatar, StatusPill, inputCls, ageFrom, whenTime } from '../clinical/ui';

type VitalsForm = {
  temperature: string;
  systolicBP: string;
  diastolicBP: string;
  heartRate: string;
  respiratoryRate: string;
  oxygenSaturation: string;
  weight: string;
  height: string;
  notes: string;
};

const EMPTY_VITALS: VitalsForm = {
  temperature: '', systolicBP: '', diastolicBP: '', heartRate: '', respiratoryRate: '',
  oxygenSaturation: '', weight: '', height: '', notes: '',
};

const toNum = (v: string) => {
  const t = v.trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
};

export const TriagePage: React.FC = () => {
  const { toasts, success, error: toastError, removeToast } = useToast();
  const { data: visits, loading, error, lastUpdated, refresh, setData } = useLiveData<Visit[]>(() => visitService.list(), [], 12000);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [form, setForm] = useState<VitalsForm>(EMPTY_VITALS);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [completed, setCompleted] = useState<{ name: string; visitId: string } | null>(null);

  const list = visits || [];
  const waiting = useMemo(() => list.filter((v) => v.status === 'WAITING').sort((a, b) => new Date(a.checkedInAt).getTime() - new Date(b.checkedInAt).getTime()), [list]);
  const doneToday = useMemo(
    () => list.filter((v) => v.triagedAt && v.status !== 'WAITING' && v.status !== 'CANCELLED').sort((a, b) => new Date(b.triagedAt!).getTime() - new Date(a.triagedAt!).getTime()),
    [list]
  );
  const selected = list.find((v) => v.id === selectedId) || null;

  const set = (key: keyof VitalsForm, value: string) => setForm((f) => ({ ...f, [key]: value }));

  const openVisit = (v: Visit) => {
    setSelectedId(v.id);
    setForm(EMPTY_VITALS);
    setFormError('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    setFormError('');
    const payload = {
      temperature: toNum(form.temperature),
      systolicBP: toNum(form.systolicBP),
      diastolicBP: toNum(form.diastolicBP),
      heartRate: toNum(form.heartRate),
      respiratoryRate: toNum(form.respiratoryRate),
      oxygenSaturation: toNum(form.oxygenSaturation),
      weight: toNum(form.weight),
      height: toNum(form.height),
      notes: form.notes.trim() || null,
    };
    const numeric = Object.entries(payload).filter(([k]) => k !== 'notes') as Array<[string, number | null]>;
    if (numeric.some(([, n]) => n !== null && Number.isNaN(n))) {
      setFormError('Vitals must be numbers.');
      return;
    }
    const filled = numeric.filter(([, n]) => n !== null).length;
    if (filled === 0) {
      setFormError('Record at least one measurement (for example temperature or blood pressure).');
      return;
    }
    if (payload.temperature !== null && (payload.temperature < 30 || payload.temperature > 45)) {
      setFormError('Temperature looks out of range (expected 30–45 °C).');
      return;
    }
    if (payload.oxygenSaturation !== null && (payload.oxygenSaturation < 40 || payload.oxygenSaturation > 100)) {
      setFormError('Oxygen saturation must be between 40 and 100 %.');
      return;
    }
    setSaving(true);
    try {
      const res = await visitService.triage(selected.id, payload);
      const name = selected.patient ? fullName(selected.patient) : 'Patient';
      setData((prev) => prev?.map((v) => (v.id === selected.id ? { ...v, ...res.data.visit, patient: v.patient } : v)) || prev);
      setCompleted({ name, visitId: selected.id });
      setSelectedId(null);
      success('Vitals recorded.');
      void refresh(true);
    } catch (err) {
      setFormError(apiMessage(err, 'Could not record vitals for this visit.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <PageTransition>
      <ToastContainer toasts={toasts} onClose={removeToast} />
      <div className="space-y-6">
        <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-emerald-500 via-teal-500 to-cyan-500 text-white p-6 sm:p-7 shadow-elevation-3">
          <AmbientOrbs />
          <div className="relative flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-widest text-white/70">Nursing station</p>
              <h1 className="text-2xl sm:text-3xl font-bold font-headline mt-1">Patient Check-in for Vitals</h1>
              <p className="text-sm text-white/80 mt-1 max-w-xl">Patients sent by reception arrive here. Record their vitals and send them back to reception to be directed to a doctor.</p>
            </div>
            <div className="flex items-center gap-2 text-xs bg-white/15 backdrop-blur px-3 py-1.5 rounded-full">
              <motion.span className="w-2 h-2 rounded-full bg-emerald-200" animate={{ opacity: [1, 0.3, 1] }} transition={{ duration: 1.6, repeat: Infinity }} />
              Live · {lastUpdated ? `updated ${lastUpdated.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' })}` : 'connecting…'}
            </div>
          </div>
          <div className="relative grid grid-cols-2 sm:grid-cols-3 gap-3 mt-6 max-w-lg">
            <div className="rounded-2xl bg-white/15 backdrop-blur px-4 py-3 border border-white/10">
              <p className="text-[11px] font-semibold text-white/75 uppercase tracking-wide">Waiting vitals</p>
              <AnimatedNumber value={waiting.length} className="text-2xl font-bold font-headline mt-0.5 block" />
            </div>
            <div className="rounded-2xl bg-white/15 backdrop-blur px-4 py-3 border border-white/10">
              <p className="text-[11px] font-semibold text-white/75 uppercase tracking-wide">Done today</p>
              <AnimatedNumber value={doneToday.length} className="text-2xl font-bold font-headline mt-0.5 block" />
            </div>
          </div>
        </div>

        {completed && (
          <motion.div initial={{ opacity: 0, y: -10, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} className="relative overflow-hidden rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-5 flex items-center gap-4">
            <Confetti seed={completed.visitId.length} />
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-emerald-400 to-teal-400 text-white flex items-center justify-center text-lg flex-shrink-0">✓</div>
            <div className="flex-1 min-w-0">
              <p className="font-bold text-emerald-900 dark:text-emerald-200">Vitals recorded for {completed.name}</p>
              <p className="text-sm text-emerald-700 dark:text-emerald-300 mt-0.5">Please tell the patient to return to reception so the front desk can direct them to a doctor.</p>
            </div>
            <button onClick={() => setCompleted(null)} className="text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:underline">Dismiss</button>
          </motion.div>
        )}

        {loading ? (
          <div className="space-y-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-100 dark:border-neutral-800 p-5 flex items-center gap-4">
                <Skeleton className="w-11 h-11 rounded-xl" />
                <div className="flex-1 space-y-2"><Skeleton className="h-4 w-40" /><Skeleton className="h-3 w-56" /></div>
                <Skeleton className="h-9 w-36 rounded-xl" />
              </div>
            ))}
          </div>
        ) : error ? (
          <ErrorPanel message={error} onRetry={() => refresh(false)} />
        ) : (
          <div className="grid lg:grid-cols-5 gap-5">
            <div className="lg:col-span-3">
              <h2 className="font-bold text-neutral-900 dark:text-white text-sm mb-3 flex items-center gap-2">
                Waiting for vitals
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300">{waiting.length}</span>
              </h2>
              {waiting.length === 0 ? (
                <EmptyState icon="🩺" title="No patients waiting" description="Patients checked in at reception will appear here automatically." />
              ) : (
                <motion.div variants={staggerContainer} initial="hidden" animate="show" className="space-y-3">
                  <AnimatePresence mode="popLayout">
                    {waiting.map((v) => {
                      const p = v.patient;
                      return (
                        <MotionCard key={v.id} onClick={() => openVisit(v)} className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-100 dark:border-neutral-800 p-4 sm:p-5 shadow-elevation-1 hover:shadow-elevation-3 hover:border-emerald-200 dark:hover:border-emerald-800/60 transition-all cursor-pointer">
                          <div className="flex items-center gap-4">
                            <PatientAvatar first={p?.firstName} last={p?.lastName} tone="from-emerald-400 to-teal-400" />
                            <div className="flex-1 min-w-0">
                              <p className="font-bold text-neutral-900 dark:text-white truncate">{p ? fullName(p) : 'Patient'}</p>
                              <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 truncate">
                                {p?.patientProfile?.patientId || '—'}
                                {ageFrom(p?.dateOfBirth) != null ? ` · Age ${ageFrom(p?.dateOfBirth)}` : ''}
                                {v.reason ? ` · ${v.reason}` : ''} · Checked in {whenTime(v.checkedInAt)}
                              </p>
                            </div>
                            <button
                              onClick={(e) => { e.stopPropagation(); openVisit(v); }}
                              className="px-4 py-2.5 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-600 hover:to-teal-600 shadow-elevation-1 flex-shrink-0"
                            >
                              Record vitals
                            </button>
                          </div>
                        </MotionCard>
                      );
                    })}
                  </AnimatePresence>
                </motion.div>
              )}
            </div>

            <div className="lg:col-span-2">
              <h2 className="font-bold text-neutral-900 dark:text-white text-sm mb-3">Triaged today</h2>
              {doneToday.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-neutral-200 dark:border-neutral-700 px-4 py-8 text-center text-xs text-neutral-400">No vitals recorded yet today.</div>
              ) : (
                <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-100 dark:border-neutral-800 divide-y divide-neutral-100 dark:divide-neutral-800">
                  {doneToday.slice(0, 15).map((v) => {
                    const vs = v.vitalSigns?.[0];
                    return (
                      <div key={v.id} className="p-3.5 flex items-center gap-3">
                        <PatientAvatar first={v.patient?.firstName} last={v.patient?.lastName} size="sm" tone="from-neutral-300 to-neutral-400" />
                        <div className="flex-1 min-w-0">
                          <p className="font-semibold text-sm text-neutral-900 dark:text-white truncate">{v.patient ? fullName(v.patient) : 'Patient'}</p>
                          <p className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                            {vs
                              ? [vs.temperature != null ? `${vs.temperature}°C` : '', vs.systolicBP != null ? `BP ${vs.systolicBP}/${vs.diastolicBP ?? '—'}` : '', vs.heartRate != null ? `HR ${vs.heartRate}` : '', vs.oxygenSaturation != null ? `SpO₂ ${vs.oxygenSaturation}%` : ''].filter(Boolean).join(' · ')
                              : `Triaged ${whenTime(v.triagedAt)}`}
                          </p>
                        </div>
                        <StatusPill status={v.status} label={visitStatusLabel[v.status]} />
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        <Flyout
          open={!!selected}
          onClose={() => setSelectedId(null)}
          widthClass="max-w-lg"
          title={selected?.patient ? fullName(selected.patient) : 'Record vitals'}
          subtitle={selected ? `${selected.patient?.patientProfile?.patientId || ''} · Checked in ${whenTime(selected.checkedInAt)}` : ''}
        >
          {selected && (
            <motion.form variants={fadeUp} initial="hidden" animate="show" onSubmit={handleSubmit} className="space-y-4">
              {formError && (
                <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} className="rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
                  {formError}
                </motion.div>
              )}
              <div className="rounded-2xl bg-neutral-50 dark:bg-neutral-800/60 p-3 text-xs text-neutral-600 dark:text-neutral-300">
                {selected.reason ? <><span className="font-semibold">Reason for visit:</span> {selected.reason}</> : 'No reason recorded at check-in.'}
              </div>
              <div className="grid grid-cols-2 gap-4">
                <Field label="Temperature (°C)"><input type="number" step="0.1" inputMode="decimal" value={form.temperature} onChange={(e) => set('temperature', e.target.value)} placeholder="36.8" className={inputCls} /></Field>
                <Field label="Weight (kg)"><input type="number" step="0.1" inputMode="decimal" value={form.weight} onChange={(e) => set('weight', e.target.value)} placeholder="70" className={inputCls} /></Field>
                <Field label="Blood pressure — systolic"><input type="number" inputMode="numeric" value={form.systolicBP} onChange={(e) => set('systolicBP', e.target.value)} placeholder="120" className={inputCls} /></Field>
                <Field label="Blood pressure — diastolic"><input type="number" inputMode="numeric" value={form.diastolicBP} onChange={(e) => set('diastolicBP', e.target.value)} placeholder="80" className={inputCls} /></Field>
                <Field label="Heart rate (bpm)"><input type="number" inputMode="numeric" value={form.heartRate} onChange={(e) => set('heartRate', e.target.value)} placeholder="72" className={inputCls} /></Field>
                <Field label="Respiratory rate (breaths/min)"><input type="number" inputMode="numeric" value={form.respiratoryRate} onChange={(e) => set('respiratoryRate', e.target.value)} placeholder="16" className={inputCls} /></Field>
                <Field label="Oxygen saturation (SpO₂ %)"><input type="number" inputMode="numeric" value={form.oxygenSaturation} onChange={(e) => set('oxygenSaturation', e.target.value)} placeholder="98" className={inputCls} /></Field>
                <Field label="Height (cm)"><input type="number" step="0.1" inputMode="decimal" value={form.height} onChange={(e) => set('height', e.target.value)} placeholder="168" className={inputCls} /></Field>
              </div>
              <Field label="Nursing notes (optional)">
                <textarea value={form.notes} onChange={(e) => set('notes', e.target.value)} rows={2} placeholder="e.g. Patient febrile and pale; appears in mild distress" className={inputCls} maxLength={1000} />
              </Field>
              <motion.button whileHover={{ scale: 1.015 }} whileTap={{ scale: 0.98 }} type="submit" disabled={saving} className="w-full py-3.5 rounded-2xl font-bold text-white bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-600 hover:to-teal-600 shadow-elevation-2 disabled:opacity-60 flex items-center justify-center gap-2">
                {saving ? 'Saving vitals…' : '✓ Save vitals & return patient to reception'}
              </motion.button>
            </motion.form>
          )}
        </Flyout>
      </div>
    </PageTransition>
  );
};
