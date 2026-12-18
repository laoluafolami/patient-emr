import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { EmptyState } from '../../components/dashboard/EmptyState';
import {
  ErrorPanel,
  Flyout,
  MotionCard,
  PageLoader,
  PageTransition,
  Skeleton,
  fadeUp,
  motion,
  staggerContainer,
} from '../../components/motion';
import { useApi } from '../../hooks/useApi';
import {
  patientService,
  fullName,
  PatientOverview,
  UserBrief,
  VitalSign,
} from '../../services/emrService';

const ageOf = (dob?: string | null) =>
  dob ? Math.max(0, Math.floor((Date.now() - new Date(dob).getTime()) / 31557600000)) : null;

const initials = (name: string) =>
  name.split(' ').map((n) => n[0]).join('').slice(0, 2).toUpperCase() || '?';

const fmtDate = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—';

const vitalTiles = (v?: VitalSign | null) => {
  if (!v) return [];
  return [
    { label: 'Blood Pressure', value: v.systolicBP != null && v.diastolicBP != null ? `${v.systolicBP}/${v.diastolicBP}` : '—', unit: 'mmHg' },
    { label: 'Heart Rate', value: v.heartRate != null ? String(v.heartRate) : '—', unit: 'bpm' },
    { label: 'Temperature', value: v.temperature != null ? String(v.temperature) : '—', unit: '°C' },
    { label: 'O₂ Saturation', value: v.oxygenSaturation != null ? String(v.oxygenSaturation) : '—', unit: '%' },
  ];
};

export const PatientsPage: React.FC = () => {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<UserBrief | null>(null);

  const { data: patients, loading, error, reload } = useApi<UserBrief[]>(() => patientService.list({ limit: 100 }), []);

  const selectedId = selected?.id || null;
  const {
    data: overview,
    loading: overviewLoading,
    error: overviewError,
    reload: reloadOverview,
  } = useApi<PatientOverview | null>(
    () => (selectedId ? patientService.overview(selectedId) : Promise.resolve(null)),
    [selectedId]
  );

  if (loading) return <PageLoader label="Loading patients…" />;
  if (error) return <ErrorPanel message={error} onRetry={reload} />;

  const allPatients = patients || [];
  const q = search.trim().toLowerCase();
  const filtered = allPatients.filter((p) => {
    const name = fullName(p).toLowerCase();
    return (
      name.includes(q) ||
      (p.patientProfile?.patientId || '').toLowerCase().includes(q) ||
      (p.patientProfile?.allergies || '').toLowerCase().includes(q) ||
      (p.email || '').toLowerCase().includes(q)
    );
  });

  const selectedName = selected ? fullName(selected) : '';
  const latestVitals = overview?.latestVitals || overview?.vitals?.[0] || null;
  const activeMeds = (overview?.prescriptions || []).filter((rx) => rx.isActive).slice(0, 3);
  const lastVisit = (overview?.appointments || [])
    .filter((a) => a.status === 'COMPLETED')
    .sort((a, b) => new Date(b.scheduledAt).getTime() - new Date(a.scheduledAt).getTime())[0];
  const nextVisit = (overview?.appointments || [])
    .filter((a) => (a.status === 'SCHEDULED' || a.status === 'CONFIRMED') && new Date(a.scheduledAt).getTime() >= Date.now())
    .sort((a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime())[0];

  return (
    <PageTransition>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold font-headline text-neutral-900 dark:text-white">My Patients</h1>
          <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-0.5">
            {allPatients.length} patient{allPatients.length === 1 ? '' : 's'} under your care
          </p>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <svg className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
            <input
              type="text"
              placeholder="Search by name, ID, or email..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-4 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-sm text-neutral-900 dark:text-white placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-purple-500/40 focus:border-purple-400 transition-all"
            />
          </div>
        </div>

        {/* Patient list */}
        <div className="space-y-3">
          {filtered.length === 0 ? (
            <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-8">
              <EmptyState
                icon="👥"
                title={allPatients.length === 0 ? 'No patients yet' : 'No patients found'}
                description={allPatients.length === 0 ? 'Patients you have appointments with will appear here.' : 'Try adjusting your search.'}
              />
            </div>
          ) : (
            <motion.div variants={staggerContainer} initial="hidden" animate="show" className="space-y-3">
              {filtered.map((patient) => {
                const name = fullName(patient);
                const age = ageOf(patient.dateOfBirth);
                const visits = patient._count?.patientAppointments ?? 0;
                const isSelected = selected?.id === patient.id;
                return (
                  <motion.div key={patient.id} variants={fadeUp}>
                    <MotionCard
                      onClick={() => setSelected(patient)}
                      className={`bg-white dark:bg-neutral-900 rounded-2xl border shadow-elevation-1 hover:shadow-elevation-2 transition-all duration-300 cursor-pointer ${isSelected ? 'border-purple-300 dark:border-purple-700 ring-2 ring-purple-200 dark:ring-purple-900/40' : 'border-neutral-100 dark:border-neutral-800'}`}
                    >
                      <div className="flex items-center gap-4 p-4">
                        <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-purple-400 to-indigo-400 flex items-center justify-center text-white font-bold text-sm flex-shrink-0 shadow-elevation-1">
                          {initials(name)}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="font-bold text-neutral-900 dark:text-white">{name}</h3>
                            <span className="text-xs text-neutral-400 font-mono">{patient.patientProfile?.patientId || '—'}</span>
                          </div>
                          <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 truncate">
                            {patient.email || 'No email on file'}
                          </p>
                          <div className="flex items-center gap-3 mt-1.5 text-xs text-neutral-400 flex-wrap">
                            {age != null && <span>Age {age}</span>}
                            {patient.patientProfile?.bloodType && (
                              <>
                                <span>•</span>
                                <span>Blood {patient.patientProfile.bloodType}</span>
                              </>
                            )}
                            <span>•</span>
                            <span>{visits} visit{visits === 1 ? '' : 's'}</span>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 flex-shrink-0">
                          <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-primary-100 text-primary-700 dark:bg-primary-900/40 dark:text-primary-300">
                            {visits} visit{visits === 1 ? '' : 's'}
                          </span>
                        </div>
                      </div>
                    </MotionCard>
                  </motion.div>
                );
              })}
            </motion.div>
          )}
        </div>

        {/* Patient detail flyout */}
        <Flyout
          open={!!selected}
          onClose={() => setSelected(null)}
          title={selectedName}
          subtitle={selected ? `${selected.patientProfile?.patientId || 'Patient'} · ${selected.email || ''}` : ''}
          widthClass="max-w-lg"
        >
          {selected && (
            <div className="space-y-5">
              {/* Header */}
              <div className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-purple-500 to-indigo-400 p-5">
                <div className="flex items-center gap-3">
                  <div className="w-14 h-14 rounded-2xl bg-white/20 flex items-center justify-center text-white font-bold text-lg">
                    {initials(selectedName)}
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-bold text-white text-lg truncate">{selectedName}</h3>
                    <p className="text-purple-100 text-sm">{selected.patientProfile?.patientId || 'Patient'}</p>
                  </div>
                </div>
              </div>

              {overviewLoading ? (
                <div className="space-y-3">
                  <Skeleton className="h-20 rounded-2xl" />
                  <Skeleton className="h-28 rounded-2xl" />
                  <Skeleton className="h-20 rounded-2xl" />
                </div>
              ) : overviewError ? (
                <ErrorPanel message={overviewError} onRetry={reloadOverview} />
              ) : (
                <>
                  {/* Quick info */}
                  <div className="grid grid-cols-2 gap-3">
                    {[
                      { label: 'Age', value: ageOf(selected.dateOfBirth) != null ? `${ageOf(selected.dateOfBirth)} years` : '—' },
                      { label: 'Blood Type', value: selected.patientProfile?.bloodType || '—' },
                      { label: 'Phone', value: selected.phone || '—' },
                      { label: 'Visits', value: String(overview?.appointments?.length ?? selected._count?.patientAppointments ?? 0) },
                    ].map((item) => (
                      <div key={item.label} className="bg-neutral-50 dark:bg-neutral-800/50 rounded-xl p-3">
                        <p className="text-[10px] text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">{item.label}</p>
                        <p className="text-sm font-bold text-neutral-800 dark:text-neutral-100 mt-0.5 truncate">{item.value}</p>
                      </div>
                    ))}
                  </div>

                  {/* Allergies */}
                  <div className="p-3 rounded-xl bg-accent-50 dark:bg-accent-950/20 border border-accent-100 dark:border-accent-900/40">
                    <p className="text-xs font-semibold text-accent-700 dark:text-accent-300 mb-1">⚠ Allergies</p>
                    <p className="text-sm text-neutral-700 dark:text-neutral-300">{selected.patientProfile?.allergies || 'None known'}</p>
                  </div>

                  {/* Latest vitals */}
                  <div>
                    <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide mb-2">
                      Latest Vitals {latestVitals?.recordedAt ? `· ${fmtDate(latestVitals.recordedAt)}` : ''}
                    </p>
                    {latestVitals ? (
                      <div className="grid grid-cols-2 gap-3">
                        {vitalTiles(latestVitals).map((v) => (
                          <div key={v.label} className="bg-neutral-50 dark:bg-neutral-800/50 rounded-xl p-3">
                            <p className="text-[10px] text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">{v.label}</p>
                            <p className="text-sm font-bold text-neutral-800 dark:text-neutral-100 mt-0.5">
                              {v.value} <span className="text-[10px] font-medium text-neutral-400">{v.unit}</span>
                            </p>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-sm text-neutral-500 dark:text-neutral-400">No vitals recorded yet.</p>
                    )}
                  </div>

                  {/* Current medications */}
                  <div>
                    <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide mb-2">Current Medications</p>
                    {activeMeds.length === 0 ? (
                      <p className="text-sm text-neutral-500 dark:text-neutral-400">No active prescriptions.</p>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {activeMeds.map((rx) => (
                          <span key={rx.id} className="px-2.5 py-1 rounded-full text-xs font-medium bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300">
                            {rx.medicationName} {rx.dosage}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Visits */}
                  <div className="grid grid-cols-2 gap-3">
                    <div className="bg-neutral-50 dark:bg-neutral-800/50 rounded-xl p-3">
                      <p className="text-[10px] text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">Last Visit</p>
                      <p className="text-xs font-bold text-neutral-800 dark:text-neutral-100 mt-0.5">{lastVisit ? fmtDate(lastVisit.scheduledAt) : '—'}</p>
                    </div>
                    <div className="bg-neutral-50 dark:bg-neutral-800/50 rounded-xl p-3">
                      <p className="text-[10px] text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">Next Visit</p>
                      <p className="text-xs font-bold text-neutral-800 dark:text-neutral-100 mt-0.5">{nextVisit ? fmtDate(nextVisit.scheduledAt) : '—'}</p>
                    </div>
                  </div>
                </>
              )}

              {/* Actions */}
              <div className="space-y-2 pt-2">
                <button
                  onClick={() => navigate('/doctor/consultations', { state: { patientId: selected.id } })}
                  className="w-full py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-purple-500 to-indigo-400 hover:from-purple-600 hover:to-indigo-500 shadow-elevation-1 transition-all hover:scale-[1.02]"
                >
                  Start Consultation
                </button>
                <button
                  onClick={() => navigate('/doctor/reports')}
                  className="w-full py-2.5 rounded-xl text-sm font-semibold text-purple-600 dark:text-purple-400 bg-purple-50 dark:bg-purple-950/20 hover:bg-purple-100 dark:hover:bg-purple-950/40 transition-all"
                >
                  View Full History
                </button>
              </div>
            </div>
          )}
        </Flyout>
      </div>
    </PageTransition>
  );
};
