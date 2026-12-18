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
import {
  reportService,
  patientService,
  apiMessage,
  fullName,
  formatDate,
  Report,
  UserBrief,
} from '../../services/emrService';

interface ReportsBundle {
  reports: Report[];
  patients: UserBrief[];
}

const fieldClass =
  'w-full px-3 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-sm text-neutral-900 dark:text-white placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-purple-500/40 focus:border-purple-400 transition-all';

export const ReportsPage: React.FC = () => {
  const { toasts, success, error: toastError, removeToast } = useToast();

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Report | null>(null);
  const [form, setForm] = useState({ patient: '', title: '', content: '' });
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const { data, loading, error, reload } = useApi<ReportsBundle>(async () => {
    const [reports, patients] = await Promise.all([reportService.list(), patientService.list({ limit: 100 })]);
    return { reports: reports || [], patients: patients || [] };
  }, []);

  const selected = useMemo(
    () => (selectedId && data ? data.reports.find((r) => r.id === selectedId) || null : null),
    [selectedId, data]
  );

  if (loading) return <PageLoader label="Loading reports…" />;
  if (error || !data) return <ErrorPanel message={error || 'Reports unavailable.'} onRetry={reload} />;

  const reports = data.reports;
  const patients = data.patients;

  const patientName = (r: Report) =>
    fullName(r.consultation?.patientProfile?.user, 'Unassigned patient');
  const patientCode = (r: Report) => r.consultation?.patientProfile?.patientId || '';
  const authorName = (r: Report) => fullName(r.doctorProfile?.user, '');

  const openCreate = () => {
    setEditing(null);
    setForm({ patient: '', title: '', content: '' });
    setShowForm(true);
  };

  const openEdit = (r: Report) => {
    setEditing(r);
    setForm({ patient: r.consultation?.patientProfile?.user?.id || '', title: r.title, content: r.content });
    setShowForm(true);
  };

  const closeForm = () => {
    if (saving) return;
    setShowForm(false);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.title.trim() || !form.content.trim()) return;
    if (!editing && !form.patient) return;
    setSaving(true);
    try {
      if (editing) {
        await reportService.update(editing.id, { title: form.title.trim(), content: form.content.trim() });
        success('Report updated.');
      } else {
        await reportService.create({
          title: form.title.trim(),
          content: form.content.trim(),
          patientId: form.patient,
        });
        success('Report saved! Added to patient\'s medical record.');
      }
      setShowForm(false);
      setEditing(null);
      await reload();
    } catch (err) {
      toastError(apiMessage(err, editing ? 'Failed to update report.' : 'Failed to save report.'));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (r: Report) => {
    setDeletingId(r.id);
    try {
      await reportService.remove(r.id);
      success('Report deleted.');
      if (selectedId === r.id) setSelectedId(null);
      await reload();
    } catch (err) {
      toastError(apiMessage(err, 'Failed to delete report.'));
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <PageTransition>
      <div className="space-y-6">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="text-2xl font-bold font-headline text-neutral-900 dark:text-white">Clinical Reports</h1>
            <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-0.5">Write and manage patient clinical documentation</p>
          </div>
          <button
            onClick={openCreate}
            className="flex items-center gap-2 px-5 py-2.5 rounded-xl font-semibold text-sm text-white bg-gradient-to-r from-purple-500 to-indigo-400 hover:from-purple-600 hover:to-indigo-500 shadow-elevation-2 transition-all hover:scale-[1.03]"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" /></svg>
            New Report
          </button>
        </div>

        <div className="grid lg:grid-cols-5 gap-4">
          {/* Reports list */}
          <div className="lg:col-span-2 space-y-3">
            {reports.length === 0 ? (
              <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-8">
                <EmptyState
                  icon="📋"
                  title="No reports yet"
                  description="Write your first clinical report to document a patient encounter."
                  action={
                    <button onClick={openCreate} className="px-4 py-2 rounded-xl text-xs font-semibold text-white bg-gradient-to-r from-purple-500 to-indigo-400">
                      New Report
                    </button>
                  }
                />
              </div>
            ) : (
              <motion.div variants={staggerContainer} initial="hidden" animate="show" className="space-y-3">
                {reports.map((report) => (
                  <motion.div key={report.id} variants={fadeUp}>
                    <MotionCard
                      onClick={() => setSelectedId(report.id)}
                      className={`bg-white dark:bg-neutral-900 rounded-2xl border shadow-elevation-1 hover:shadow-elevation-2 transition-all duration-300 hover:-translate-y-0.5 cursor-pointer ${selectedId === report.id ? 'border-purple-300 dark:border-purple-700 ring-2 ring-purple-200 dark:ring-purple-900/40' : 'border-neutral-100 dark:border-neutral-800'}`}
                    >
                      <div className="p-4">
                        <div className="flex items-start gap-3">
                          <div className="w-10 h-10 rounded-xl bg-purple-100 dark:bg-purple-900/40 flex items-center justify-center text-lg flex-shrink-0">📋</div>
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-bold text-neutral-800 dark:text-neutral-100 truncate">{report.title}</p>
                            <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
                              {patientName(report)}{patientCode(report) ? ` · ${patientCode(report)}` : ''}
                            </p>
                            <div className="flex items-center gap-2 mt-1.5">
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300">Report</span>
                              <span className="text-[10px] text-neutral-400">{formatDate(report.createdAt)}</span>
                            </div>
                          </div>
                        </div>
                      </div>
                    </MotionCard>
                  </motion.div>
                ))}
              </motion.div>
            )}
          </div>

          {/* Report detail */}
          <div className="lg:col-span-3 bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 shadow-elevation-1 overflow-hidden">
            <AnimatePresence mode="wait">
              {selected ? (
                <motion.div key={selected.id} variants={fadeIn} initial="hidden" animate="show" exit="exit" className="h-full flex flex-col">
                  <div className="p-5 border-b border-neutral-100 dark:border-neutral-800">
                    <div className="flex items-start gap-3">
                      <div className="w-10 h-10 rounded-xl bg-purple-100 dark:bg-purple-900/40 flex items-center justify-center text-xl flex-shrink-0">📋</div>
                      <div className="flex-1 min-w-0">
                        <h3 className="font-bold text-neutral-900 dark:text-white">{selected.title}</h3>
                        <p className="text-sm text-neutral-500 dark:text-neutral-400">{patientName(selected)}</p>
                        <div className="flex items-center gap-2 mt-1 flex-wrap">
                          <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300">Report</span>
                          <span className="text-xs text-neutral-400">{formatDate(selected.createdAt)}</span>
                          {authorName(selected) && <span className="text-xs text-neutral-400">· Dr. {authorName(selected)}</span>}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 flex-shrink-0">
                        <button
                          onClick={() => openEdit(selected)}
                          className="px-3 py-1.5 rounded-lg text-xs font-semibold text-purple-600 dark:text-purple-400 hover:bg-purple-50 dark:hover:bg-purple-950/30 transition-colors"
                        >
                          Edit
                        </button>
                        <button
                          onClick={() => void handleDelete(selected)}
                          disabled={deletingId === selected.id}
                          className="px-3 py-1.5 rounded-lg text-xs font-semibold text-error-600 dark:text-error-400 hover:bg-error-50 dark:hover:bg-error-950/30 transition-colors disabled:opacity-50"
                        >
                          {deletingId === selected.id ? 'Deleting...' : 'Delete'}
                        </button>
                      </div>
                    </div>
                  </div>
                  <div className="flex-1 p-5">
                    <p className="text-sm text-neutral-700 dark:text-neutral-300 leading-relaxed whitespace-pre-wrap">{selected.content}</p>
                  </div>
                </motion.div>
              ) : (
                <motion.div key="empty" variants={fadeUp} initial="hidden" animate="show" exit="exit" className="h-full flex items-center justify-center p-8">
                  <EmptyState icon="📋" title="Select a report" description="Click on a report to view its contents." />
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* New / Edit Report flyout */}
        <Flyout
          open={showForm}
          onClose={closeForm}
          title={editing ? 'Edit Clinical Report' : 'Write Clinical Report'}
          subtitle={editing ? `Update "${editing.title}"` : 'Document a patient clinical encounter'}
          widthClass="max-w-2xl"
        >
          <form onSubmit={handleSave} className="space-y-4">
            {!editing && (
              <div>
                <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-400 mb-1.5">Patient *</label>
                <select
                  required
                  value={form.patient}
                  onChange={(e) => setForm({ ...form, patient: e.target.value })}
                  className={fieldClass}
                >
                  <option value="">Select patient...</option>
                  {patients.map((p) => (
                    <option key={p.id} value={p.id}>{fullName(p)}</option>
                  ))}
                </select>
                {patients.length === 0 && (
                  <p className="text-xs text-neutral-400 mt-1.5">No patients are available to attach a report to.</p>
                )}
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-400 mb-1.5">Report Title *</label>
              <input
                required
                type="text"
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                placeholder="e.g. Annual Physical Examination"
                className={fieldClass}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-400 mb-1.5">Clinical Content *</label>
              <textarea
                required
                value={form.content}
                onChange={(e) => setForm({ ...form, content: e.target.value })}
                rows={8}
                placeholder="Document your clinical findings, assessment, diagnosis, and treatment plan..."
                className={`${fieldClass} resize-none`}
              />
            </div>
            <div className="flex gap-3 pt-2">
              <button type="button" onClick={closeForm} className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-neutral-600 dark:text-neutral-300 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-all">
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || (!editing && !form.patient)}
                className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-purple-500 to-indigo-400 disabled:opacity-60 transition-all"
              >
                {saving ? (
                  <span className="flex items-center justify-center gap-2">
                    <svg className="animate-spin w-4 h-4" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" /></svg>
                    Saving...
                  </span>
                ) : editing ? 'Update Report' : 'Save Report'}
              </button>
            </div>
          </form>
        </Flyout>

        <ToastContainer toasts={toasts} onClose={removeToast} />
      </div>
    </PageTransition>
  );
};
