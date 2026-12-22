import React, { useMemo, useState } from 'react';
import { EmptyState } from '../../components/dashboard/EmptyState';
import {
  ErrorPanel,
  Flyout,
  PageLoader,
  PageTransition,
  Skeleton,
  fadeUp,
  motion,
  staggerContainer,
} from '../../components/motion';
import { useApi } from '../../hooks/useApi';
import { formatDate, fullName, patientService, PatientOverview, UserBrief } from '../../services/emrService';

const ageOf = (dob?: string | null) =>
  dob ? Math.max(0, Math.floor((Date.now() - new Date(dob).getTime()) / 31557600000)) : null;

const initials = (name: string) =>
  name.split(' ').map((n) => n[0]).join('').slice(0, 2).toUpperCase() || '?';

export const NursePatientsPage: React.FC = () => {
  const { data: patients, loading, error, reload } = useApi<UserBrief[]>(() => patientService.list({ limit: 200 }), []);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<UserBrief | null>(null);

  const selectedId = selected?.id || null;
  const { data: overview, loading: overviewLoading, error: overviewError, reload: reloadOverview } = useApi<PatientOverview | null>(
    () => (selectedId ? patientService.overview(selectedId) : Promise.resolve(null)),
    [selectedId]
  );

  const all = useMemo(() => patients || [], [patients]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return all;
    return all.filter((p) => {
      const name = fullName(p).toLowerCase();
      return (
        name.includes(q) ||
        (p.patientProfile?.patientId || '').toLowerCase().includes(q) ||
        (p.patientProfile?.allergies || '').toLowerCase().includes(q) ||
        (p.email || '').toLowerCase().includes(q)
      );
    });
  }, [all, search]);

  if (loading) return <PageLoader label="Loading patients…" />;
  if (error) return <ErrorPanel message={error} onRetry={reload} />;

  const latest = overview?.latestVitals || overview?.vitals?.[0] || null;
  const activeMeds = (overview?.prescriptions || []).filter((rx) => rx.isActive);
  const recentRecords = (overview?.records || []).slice(0, 3);
  const recentConsultations = (overview?.consultations || []).slice(0, 3);

  return (
    <PageTransition>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold font-headline text-neutral-900 dark:text-white">My Patients</h1>
          <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-0.5">
            {all.length} active patient{all.length === 1 ? '' : 's'} · tap a card to review their chart
          </p>
        </div>

        <div className="relative">
          <svg className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, ID, allergy or email…"
            className="w-full pl-9 pr-4 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-sm text-neutral-900 dark:text-white placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-purple-500/40 focus:border-purple-400"
          />
        </div>

        {filtered.length === 0 ? (
          <EmptyState icon="👥" title="No patients found" description="Try a different search term." />
        ) : (
          <motion.div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4" variants={staggerContainer} initial="hidden" animate="show">
            {filtered.map((p) => {
              const name = fullName(p);
              return (
                <motion.button
                  key={p.id}
                  layout
                  variants={fadeUp}
                  whileHover={{ y: -4, boxShadow: '0 12px 30px -12px rgba(124,58,237,0.35)' }}
                  whileTap={{ scale: 0.98 }}
                  onClick={() => setSelected(p)}
                  className="text-left bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-4 shadow-elevation-1"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-11 h-11 rounded-full bg-gradient-to-br from-purple-500 to-indigo-500 text-white text-sm font-bold flex items-center justify-center shrink-0">
                      {initials(name)}
                    </div>
                    <div className="min-w-0">
                      <p className="font-semibold text-neutral-900 dark:text-white truncate">{name}</p>
                      <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
                        {p.patientProfile?.patientId || 'No chart ID'}
                        {ageOf(p.dateOfBirth) !== null ? ` · Age ${ageOf(p.dateOfBirth)}` : ''}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 mt-3 flex-wrap">
                    {p.patientProfile?.bloodType && (
                      <span className="text-xs px-2 py-0.5 rounded-full bg-red-50 text-red-600 dark:bg-red-900/30 dark:text-red-300">Blood {p.patientProfile.bloodType}</span>
                    )}
                    {p.patientProfile?.allergies && (
                      <span className="text-xs px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300 truncate max-w-[140px]">
                        ⚠ {p.patientProfile.allergies}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-3">
                    {p._count?.patientAppointments ?? 0} visit{(p._count?.patientAppointments ?? 0) === 1 ? '' : 's'} on record
                  </p>
                </motion.button>
              );
            })}
          </motion.div>
        )}

        <Flyout
          open={!!selected}
          onClose={() => setSelected(null)}
          title={selected ? fullName(selected) : 'Patient'}
          subtitle={selected ? `${selected.patientProfile?.patientId || 'No chart ID'}${ageOf(selected.dateOfBirth) !== null ? ` · Age ${ageOf(selected.dateOfBirth)}` : ''}` : ''}
          widthClass="max-w-lg"
        >
          {overviewLoading && (
            <div className="space-y-3">
              <Skeleton className="h-20 rounded-2xl" />
              <Skeleton className="h-28 rounded-2xl" />
              <Skeleton className="h-28 rounded-2xl" />
            </div>
          )}
          {overviewError && <ErrorPanel message={overviewError} onRetry={reloadOverview} />}
          {!overviewLoading && !overviewError && overview && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-2xl border border-neutral-100 dark:border-neutral-800 p-3">
                  <p className="text-[11px] uppercase tracking-wide text-neutral-400">Blood type</p>
                  <p className="text-lg font-bold text-neutral-900 dark:text-white">{overview.patient.patientProfile?.bloodType || '—'}</p>
                </div>
                <div className="rounded-2xl border border-neutral-100 dark:border-neutral-800 p-3">
                  <p className="text-[11px] uppercase tracking-wide text-neutral-400">Allergies</p>
                  <p className="text-sm font-semibold text-neutral-900 dark:text-white">{overview.patient.patientProfile?.allergies || 'None recorded'}</p>
                </div>
              </div>

              <div className="rounded-2xl border border-neutral-100 dark:border-neutral-800 p-3">
                <p className="text-xs font-semibold text-neutral-700 dark:text-neutral-200 mb-2">Latest vitals</p>
                {latest ? (
                  <div className="grid grid-cols-2 gap-2 text-sm">
                    <p className="text-neutral-600 dark:text-neutral-300">BP <span className="font-semibold text-neutral-900 dark:text-white">{latest.systolicBP ?? '—'}/{latest.diastolicBP ?? '—'}</span> mmHg</p>
                    <p className="text-neutral-600 dark:text-neutral-300">HR <span className="font-semibold text-neutral-900 dark:text-white">{latest.heartRate ?? '—'}</span> bpm</p>
                    <p className="text-neutral-600 dark:text-neutral-300">Temp <span className="font-semibold text-neutral-900 dark:text-white">{latest.temperature ?? '—'}</span> °C</p>
                    <p className="text-neutral-600 dark:text-neutral-300">SpO₂ <span className="font-semibold text-neutral-900 dark:text-white">{latest.oxygenSaturation ?? '—'}</span> %</p>
                    <p className="col-span-2 text-xs text-neutral-400">Recorded {formatDate(latest.recordedAt)}</p>
                  </div>
                ) : (
                  <p className="text-xs text-neutral-400">No vitals recorded yet.</p>
                )}
              </div>

              <div className="rounded-2xl border border-neutral-100 dark:border-neutral-800 p-3">
                <p className="text-xs font-semibold text-neutral-700 dark:text-neutral-200 mb-2">Active medications ({activeMeds.length})</p>
                {activeMeds.length === 0 ? (
                  <p className="text-xs text-neutral-400">No active prescriptions.</p>
                ) : (
                  <ul className="space-y-1.5">
                    {activeMeds.map((rx) => (
                      <li key={rx.id} className="text-sm text-neutral-700 dark:text-neutral-200 flex justify-between gap-2">
                        <span className="font-medium">{rx.medicationName} <span className="text-neutral-400 font-normal">{rx.dosage}</span></span>
                        <span className="text-xs text-neutral-500 dark:text-neutral-400">{rx.frequency}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="rounded-2xl border border-neutral-100 dark:border-neutral-800 p-3">
                <p className="text-xs font-semibold text-neutral-700 dark:text-neutral-200 mb-2">Recent records</p>
                {recentRecords.length === 0 ? (
                  <p className="text-xs text-neutral-400">No records yet.</p>
                ) : (
                  <ul className="space-y-2">
                    {recentRecords.map((r) => (
                      <li key={r.id} className="text-sm">
                        <p className="font-medium text-neutral-800 dark:text-neutral-100">{r.chiefComplaint || 'Record'}</p>
                        <p className="text-xs text-neutral-500 dark:text-neutral-400">{formatDate(r.recordedAt)}{r.observations ? ` · ${r.observations}` : ''}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="rounded-2xl border border-neutral-100 dark:border-neutral-800 p-3">
                <p className="text-xs font-semibold text-neutral-700 dark:text-neutral-200 mb-2">Recent consultations</p>
                {recentConsultations.length === 0 ? (
                  <p className="text-xs text-neutral-400">No consultations yet.</p>
                ) : (
                  <ul className="space-y-2">
                    {recentConsultations.map((c) => (
                      <li key={c.id} className="text-sm">
                        <p className="font-medium text-neutral-800 dark:text-neutral-100">{c.diagnosis || c.chiefComplaint || 'Consultation'}</p>
                        <p className="text-xs text-neutral-500 dark:text-neutral-400">
                          {formatDate(c.startedAt || c.createdAt)} · {fullName(c.doctorProfile?.user, 'Care team')}
                          {c.status === 'completed' ? '' : ' · in progress'}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </Flyout>
      </div>
    </PageTransition>
  );
};
