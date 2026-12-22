import React, { useMemo, useState } from 'react';
import { EmptyState } from '../../components/dashboard/EmptyState';
import { ToastContainer, useToast } from '../../components/Toast';
import {
  AnimatePresence,
  ErrorPanel,
  Flyout,
  PageLoader,
  PageTransition,
  fadeUp,
  motion,
  staggerContainer,
} from '../../components/motion';
import { useAuth } from '../../context/AuthContext';
import { useApi } from '../../hooks/useApi';
import {
  apiMessage,
  formatDate,
  fullName,
  patientService,
  prescriptionService,
  Prescription,
  UserBrief,
} from '../../services/emrService';

const emptyForm = { patientId: '', medicationName: '', dosage: '', frequency: '', instructions: '', startDate: '', endDate: '' };
type PrescriptionForm = typeof emptyForm;

const inputClass =
  'w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-sm text-neutral-900 dark:text-white placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-purple-500/40 focus:border-purple-400';

export const DoctorPrescriptionsPage: React.FC = () => {
  const { user } = useAuth();
  const toast = useToast();
  const { data, loading, error, reload, setData } = useApi<Prescription[]>(() => prescriptionService.list(), []);
  const { data: patients } = useApi<UserBrief[]>(() => patientService.list({ limit: 200 }), []);

  const [tab, setTab] = useState<'all' | 'active' | 'inactive'>('all');
  const [search, setSearch] = useState('');
  const [flyoutOpen, setFlyoutOpen] = useState(false);
  const [form, setForm] = useState<PrescriptionForm>(emptyForm);
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const all = useMemo(() => data || [], [data]);
  const patientList = useMemo(() => patients || [], [patients]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return all.filter((rx) => {
      const tabOk = tab === 'all' || (tab === 'active' ? rx.isActive : !rx.isActive);
      if (!tabOk) return false;
      if (!q) return true;
      const patient = fullName(rx.patientProfile?.user).toLowerCase();
      return rx.medicationName.toLowerCase().includes(q) || patient.includes(q) || rx.dosage.toLowerCase().includes(q);
    });
  }, [all, tab, search]);

  const counts = { all: all.length, active: all.filter((r) => r.isActive).length, inactive: all.filter((r) => !r.isActive).length };

  const setField = (key: keyof PrescriptionForm, value: string) => setForm((prev) => ({ ...prev, [key]: value }));

  const openCompose = () => {
    setForm(emptyForm);
    setFlyoutOpen(true);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.patientId || !form.medicationName.trim() || !form.dosage.trim() || !form.frequency.trim()) {
      toast.error('Patient, medication, dosage and frequency are required.');
      return;
    }
    setSubmitting(true);
    try {
      await prescriptionService.create({
        patientId: form.patientId,
        medicationName: form.medicationName.trim(),
        dosage: form.dosage.trim(),
        frequency: form.frequency.trim(),
        instructions: form.instructions.trim() || undefined,
        startDate: form.startDate || undefined,
        endDate: form.endDate || undefined,
      });
      toast.success('Prescription issued.');
      setFlyoutOpen(false);
      reload();
    } catch (err) {
      toast.error(apiMessage(err, 'Could not create prescription.'));
    } finally {
      setSubmitting(false);
    }
  };

  const toggleActive = async (rx: Prescription) => {
    setBusyId(rx.id);
    try {
      const res = await prescriptionService.update(rx.id, { isActive: !rx.isActive });
      const updated = (res as { data?: { prescription?: Prescription } })?.data?.prescription;
      setData((prev) => (prev || []).map((item) => (item.id === rx.id ? updated || { ...item, isActive: !rx.isActive } : item)));
      toast.success(rx.isActive ? 'Prescription discontinued.' : 'Prescription reactivated.');
    } catch (err) {
      toast.error(apiMessage(err, 'Could not update prescription.'));
    } finally {
      setBusyId(null);
    }
  };

  if (loading) return <PageLoader label="Loading prescriptions…" />;
  if (error) return <ErrorPanel message={error} onRetry={reload} />;

  return (
    <PageTransition>
      <div className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold font-headline text-neutral-900 dark:text-white">Prescriptions</h1>
            <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-0.5">Issue, review and discontinue medication orders</p>
          </div>
          <motion.button
            whileHover={{ scale: 1.03 }}
            whileTap={{ scale: 0.97 }}
            onClick={openCompose}
            className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 text-white text-sm font-semibold shadow-elevation-2 inline-flex items-center gap-2"
          >
            <span aria-hidden>＋</span> New Prescription
          </motion.button>
        </div>

        <motion.div className="grid grid-cols-3 gap-4" variants={staggerContainer} initial="hidden" animate="show">
          {[
            { label: 'All Prescriptions', value: counts.all, icon: '📋', color: 'from-purple-500 to-indigo-500' },
            { label: 'Active', value: counts.active, icon: '💊', color: 'from-emerald-500 to-teal-400' },
            { label: 'Discontinued', value: counts.inactive, icon: '🚫', color: 'from-neutral-500 to-neutral-400' },
          ].map((card) => (
            <motion.div
              key={card.label}
              variants={fadeUp}
              whileHover={{ y: -3 }}
              className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-4 shadow-elevation-1"
            >
              <div className={`w-10 h-10 rounded-xl bg-gradient-to-br ${card.color} flex items-center justify-center text-lg mb-3`}>{card.icon}</div>
              <p className="text-2xl font-bold text-neutral-900 dark:text-white">{card.value}</p>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">{card.label}</p>
            </motion.div>
          ))}
        </motion.div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex gap-1 p-1 bg-neutral-100 dark:bg-neutral-800 rounded-xl w-fit relative">
            {(['all', 'active', 'inactive'] as const).map((t) => (
              <button
                key={t}
                onClick={() => setTab(t)}
                className={`relative px-4 py-1.5 rounded-lg text-sm font-semibold capitalize transition-colors ${tab === t ? 'text-neutral-900 dark:text-white' : 'text-neutral-500 dark:text-neutral-400'}`}
              >
                {tab === t && (
                  <motion.span layoutId="doctor-rx-tab" className="absolute inset-0 bg-white dark:bg-neutral-700 rounded-lg shadow-elevation-1" transition={{ type: 'spring', stiffness: 400, damping: 32 }} />
                )}
                <span className="relative">{t === 'inactive' ? 'Discontinued' : t} ({counts[t]})</span>
              </button>
            ))}
          </div>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search medication or patient…"
            className={`${inputClass} flex-1 min-w-[200px]`}
          />
        </div>

        {filtered.length === 0 ? (
          <EmptyState
            icon="💊"
            title="No prescriptions found"
            description="Adjust the filters or issue a new prescription."
            action={
              <button onClick={openCompose} className="px-4 py-2 rounded-xl bg-purple-600 text-white text-sm font-semibold">
                New Prescription
              </button>
            }
          />
        ) : (
          <motion.div className="space-y-3" variants={staggerContainer} initial="hidden" animate="show">
            <AnimatePresence initial={false}>
              {filtered.map((rx) => {
                const mine = rx.doctorProfile?.user?.id === user?.id;
                return (
                  <motion.div
                    key={rx.id}
                    layout
                    variants={fadeUp}
                    exit={{ opacity: 0, x: 30 }}
                    className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-4 shadow-elevation-1 flex flex-wrap items-center gap-4"
                  >
                    <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-purple-500 to-indigo-500 flex items-center justify-center text-lg shrink-0">💊</div>
                    <div className="flex-1 min-w-[200px]">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="font-semibold text-neutral-900 dark:text-white">{rx.medicationName}</p>
                        <span className="text-xs px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300">{rx.dosage}</span>
                        <span className={`text-xs px-2 py-0.5 rounded-full ${rx.isActive ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300' : 'bg-neutral-100 text-neutral-500 dark:bg-neutral-800 dark:text-neutral-400'}`}>
                          {rx.isActive ? 'Active' : 'Discontinued'}
                        </span>
                      </div>
                      <p className="text-sm text-neutral-600 dark:text-neutral-300 mt-0.5">{fullName(rx.patientProfile?.user)} · {rx.frequency}</p>
                      <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                        {formatDate(rx.startDate)} → {rx.endDate ? formatDate(rx.endDate) : 'ongoing'}
                        {rx.doctorProfile?.user?.id ? ` · Issued by Dr. ${fullName(rx.doctorProfile.user)}` : ''}
                      </p>
                      {rx.instructions && <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">{rx.instructions}</p>}
                    </div>
                    {mine ? (
                      <motion.button
                        whileHover={{ scale: 1.03 }}
                        whileTap={{ scale: 0.97 }}
                        disabled={busyId === rx.id}
                        onClick={() => toggleActive(rx)}
                        className={`px-3 py-2 rounded-xl text-xs font-semibold border transition-colors disabled:opacity-50 ${rx.isActive ? 'border-red-200 text-red-600 hover:bg-red-50 dark:border-red-900/50 dark:text-red-400 dark:hover:bg-red-900/20' : 'border-emerald-200 text-emerald-700 hover:bg-emerald-50 dark:border-emerald-900/50 dark:text-emerald-300 dark:hover:bg-emerald-900/20'}`}
                      >
                        {busyId === rx.id ? 'Saving…' : rx.isActive ? 'Discontinue' : 'Reactivate'}
                      </motion.button>
                    ) : (
                      <span className="text-xs text-neutral-400 dark:text-neutral-500 italic">Issued by another doctor</span>
                    )}
                  </motion.div>
                );
              })}
            </AnimatePresence>
          </motion.div>
        )}

        <Flyout open={flyoutOpen} onClose={() => setFlyoutOpen(false)} title="New Prescription" subtitle="Create a medication order for a patient">
          <form onSubmit={submit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-300 mb-1">Patient *</label>
              <select value={form.patientId} onChange={(e) => setField('patientId', e.target.value)} className={inputClass}>
                <option value="">Select patient…</option>
                {patientList.map((p) => (
                  <option key={p.id} value={p.id}>{fullName(p)}{p.patientProfile?.patientId ? ` — ${p.patientProfile.patientId}` : ''}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-300 mb-1">Medication *</label>
              <input value={form.medicationName} onChange={(e) => setField('medicationName', e.target.value)} placeholder="e.g. Amoxicillin" className={inputClass} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-300 mb-1">Dosage *</label>
                <input value={form.dosage} onChange={(e) => setField('dosage', e.target.value)} placeholder="e.g. 500 mg" className={inputClass} />
              </div>
              <div>
                <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-300 mb-1">Frequency *</label>
                <input value={form.frequency} onChange={(e) => setField('frequency', e.target.value)} placeholder="e.g. Twice daily" className={inputClass} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-300 mb-1">Start date</label>
                <input type="date" value={form.startDate} onChange={(e) => setField('startDate', e.target.value)} className={inputClass} />
              </div>
              <div>
                <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-300 mb-1">End date</label>
                <input type="date" value={form.endDate} onChange={(e) => setField('endDate', e.target.value)} className={inputClass} />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-300 mb-1">Instructions</label>
              <textarea rows={3} value={form.instructions} onChange={(e) => setField('instructions', e.target.value)} placeholder="Take with food…" className={inputClass} />
            </div>
            <div className="flex gap-3 pt-2">
              <button type="button" onClick={() => setFlyoutOpen(false)} className="flex-1 px-4 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 text-sm font-semibold text-neutral-700 dark:text-neutral-200">Cancel</button>
              <button type="submit" disabled={submitting} className="flex-1 px-4 py-2.5 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 text-white text-sm font-semibold disabled:opacity-60">
                {submitting ? 'Issuing…' : 'Issue Prescription'}
              </button>
            </div>
          </form>
        </Flyout>

        <ToastContainer toasts={toast.toasts} onClose={toast.removeToast} />
      </div>
    </PageTransition>
  );
};
