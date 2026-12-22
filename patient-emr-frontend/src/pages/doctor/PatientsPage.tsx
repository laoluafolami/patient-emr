import React, { useCallback, useEffect, useRef, useState } from 'react';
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
  apiMessage,
  isNotInCareError,
  patientService,
  fullName,
  PatientAccess,
  PatientLookupResult,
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

/** Amber strip shown while a chart is open under a time-boxed emergency (break-glass) grant. */
const EmergencyBanner: React.FC<{ access: PatientAccess; onEnd: () => void; ending: boolean }> = ({ access, onEnd, ending }) => {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(t);
  }, []);
  const msLeft = access.expiresAt ? Math.max(0, new Date(access.expiresAt).getTime() - now) : 0;
  const minutes = Math.ceil(msLeft / 60000);
  const until = access.expiresAt
    ? new Date(access.expiresAt).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })
    : '—';

  return (
    <motion.div
      initial={{ opacity: 0, y: -10, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
      className="relative overflow-hidden rounded-2xl border border-amber-300 dark:border-amber-800 bg-gradient-to-r from-amber-50 via-orange-50 to-rose-50 dark:from-amber-950/40 dark:via-orange-950/30 dark:to-rose-950/30 p-4"
    >
      <motion.span
        aria-hidden
        className="absolute inset-y-0 left-0 w-1.5 bg-gradient-to-b from-amber-400 to-rose-500 origin-top"
        initial={{ scaleY: 0 }}
        animate={{ scaleY: 1 }}
        transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
      />
      <div className="pl-2">
        <div className="flex items-center gap-2">
          <span className="relative flex h-2.5 w-2.5">
            <span className="absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75 animate-ping" />
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-amber-500" />
          </span>
          <p className="text-xs font-bold uppercase tracking-wide text-amber-800 dark:text-amber-300">Emergency access</p>
          <span className="ml-auto text-[11px] font-semibold text-amber-700 dark:text-amber-300">
            {minutes > 0 ? `${minutes} min left · until ${until}` : 'Expired'}
          </span>
        </div>
        <p className="text-sm text-neutral-800 dark:text-neutral-200 mt-1.5">
          <span className="font-semibold">Reason:</span> {access.reason || '—'}
        </p>
        <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-1">
          This chart is outside your usual care team. The grant is logged and visible to administrators.
        </p>
        <button
          onClick={onEnd}
          disabled={ending}
          className="mt-2.5 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-white dark:bg-neutral-900 border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40 transition-colors disabled:opacity-60"
        >
          {ending ? 'Ending access…' : 'End emergency access'}
        </button>
      </div>
    </motion.div>
  );
};

export const PatientsPage: React.FC = () => {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<UserBrief | null>(null);

  const { data: patients, loading, error, reload } = useApi<UserBrief[]>(() => patientService.list({ limit: 100 }), []);

  const selectedId = selected?.id || null;
  const [overview, setOverview] = useState<PatientOverview | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [accessDenied, setAccessDenied] = useState(false);
  const [endingAccess, setEndingAccess] = useState(false);
  const overviewReq = useRef(0);

  const loadOverview = useCallback(async (id: string) => {
    const req = ++overviewReq.current;
    setOverviewLoading(true);
    setOverviewError(null);
    setAccessDenied(false);
    try {
      const data = await patientService.overview(id);
      if (req === overviewReq.current) setOverview(data);
    } catch (err: any) {
      if (req !== overviewReq.current) return;
      setOverview(null);
      if (isNotInCareError(err)) setAccessDenied(true);
      else setOverviewError(apiMessage(err, 'Failed to load the patient chart.'));
    } finally {
      if (req === overviewReq.current) setOverviewLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedId) loadOverview(selectedId);
    else {
      overviewReq.current += 1;
      setOverview(null);
      setOverviewError(null);
      setAccessDenied(false);
      setOverviewLoading(false);
    }
  }, [selectedId, loadOverview]);

  // ── Break-glass (emergency access) state ──────────────────────────────────
  const [emergencyOpen, setEmergencyOpen] = useState(false);
  const [lookupQuery, setLookupQuery] = useState('');
  const [lookupResults, setLookupResults] = useState<PatientLookupResult[] | null>(null);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [candidate, setCandidate] = useState<PatientLookupResult | null>(null);
  const [reason, setReason] = useState('');
  const [chartReason, setChartReason] = useState('');
  const [granting, setGranting] = useState(false);
  const [grantError, setGrantError] = useState<string | null>(null);

  const runLookup = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const q = lookupQuery.trim();
    if (q.length < 2) {
      setLookupError('Enter at least two characters of the patient ID, name, email or phone.');
      return;
    }
    setLookupLoading(true);
    setLookupError(null);
    try {
      setLookupResults(await patientService.lookup(q));
    } catch (err) {
      setLookupError(apiMessage(err, 'Search failed. Please try again.'));
      setLookupResults(null);
    } finally {
      setLookupLoading(false);
    }
  };

  const openEmergencyFor = async (patient: PatientLookupResult, why: string): Promise<boolean> => {
    setGranting(true);
    setGrantError(null);
    try {
      await patientService.requestEmergencyAccess(patient.id, why);
      return true;
    } catch (err) {
      setGrantError(apiMessage(err, 'Could not open emergency access.'));
      return false;
    } finally {
      setGranting(false);
    }
  };

  const submitEmergencyLookup = async () => {
    if (!candidate) return;
    const ok = await openEmergencyFor(candidate, reason.trim());
    if (!ok) return;
    setEmergencyOpen(false);
    setCandidate(null);
    setReason('');
    setLookupResults(null);
    setLookupQuery('');
    const next: UserBrief = {
      id: candidate.id,
      firstName: candidate.firstName,
      lastName: candidate.lastName,
      dateOfBirth: candidate.dateOfBirth,
      patientProfile: candidate.patientProfile as UserBrief['patientProfile'],
    };
    setSelected(next);
    if (candidate.id === selectedId) loadOverview(candidate.id);
  };

  const submitChartEmergency = async () => {
    if (!selected) return;
    const ok = await openEmergencyFor(selected as PatientLookupResult, chartReason.trim());
    if (!ok) return;
    setChartReason('');
    loadOverview(selected.id);
  };

  const endEmergency = async () => {
    if (!selectedId) return;
    setEndingAccess(true);
    try {
      await patientService.endEmergencyAccess(selectedId);
      await loadOverview(selectedId);
    } catch (err) {
      setOverviewError(apiMessage(err, 'Could not end emergency access.'));
    } finally {
      setEndingAccess(false);
    }
  };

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
  const recentConsultations = (overview?.consultations || []).slice(0, 3);
  const lastVisit = (overview?.appointments || [])
    .filter((a) => a.status === 'COMPLETED')
    .sort((a, b) => new Date(b.scheduledAt).getTime() - new Date(a.scheduledAt).getTime())[0];
  const nextVisit = (overview?.appointments || [])
    .filter((a) => (a.status === 'SCHEDULED' || a.status === 'CONFIRMED') && new Date(a.scheduledAt).getTime() >= Date.now())
    .sort((a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime())[0];
  const emergency = overview?.access?.basis === 'emergency';

  const reasonTooShort = reason.trim().length < 5;
  const chartReasonTooShort = chartReason.trim().length < 5;

  return (
    <PageTransition>
      <div className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold font-headline text-neutral-900 dark:text-white">My Patients</h1>
            <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-0.5">
              {allPatients.length} patient{allPatients.length === 1 ? '' : 's'} under your care
            </p>
          </div>
          <button
            onClick={() => {
              setEmergencyOpen(true);
              setCandidate(null);
              setReason('');
              setGrantError(null);
            }}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/50 transition-colors"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01M5.07 19h13.86a2 2 0 001.74-3L13.74 4a2 2 0 00-3.48 0L3.33 16a2 2 0 001.74 3z" />
            </svg>
            Emergency access
          </button>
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
                description={
                  allPatients.length === 0
                    ? 'Patients with an appointment, visit or consultation with you will appear here.'
                    : 'Try adjusting your search.'
                }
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
                      className={`bg-white dark:bg-neutral-900 rounded-2xl border shadow-elevation-1 hover:shadow-elevation-2 transition-all duration-300 cursor-pointer ${
                        isSelected
                          ? 'border-purple-300 dark:border-purple-700 ring-2 ring-purple-200 dark:ring-purple-900/40'
                          : 'border-neutral-100 dark:border-neutral-800'
                      }`}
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
                          <motion.span
                            whileHover={{ scale: 1.06 }}
                            className="text-xs font-bold px-2.5 py-1 rounded-full bg-primary-100 text-primary-700 dark:bg-primary-900/40 dark:text-primary-300"
                          >
                            {visits} visit{visits === 1 ? '' : 's'}
                          </motion.span>
                        </div>
                      </div>
                    </MotionCard>
                  </motion.div>
                );
              })}
            </motion.div>
          )}
        </div>

        {/* Emergency access flyout */}
        <Flyout
          open={emergencyOpen}
          onClose={() => setEmergencyOpen(false)}
          title="Emergency access"
          subtitle="Break-glass access to a chart outside your care team"
          widthClass="max-w-md"
        >
          <div className="space-y-4">
            <div className="rounded-2xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/20 p-4 text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
              Use this only when a patient needs urgent care and their usual doctor is unavailable. Access lasts{' '}
              <span className="font-bold">60 minutes</span>, needs a written reason, and every view is logged and visible to administrators.
            </div>

            {!candidate ? (
              <>
                <form onSubmit={runLookup} className="flex gap-2">
                  <input
                    type="text"
                    value={lookupQuery}
                    onChange={(e) => setLookupQuery(e.target.value)}
                    placeholder="Patient ID, name, email or phone"
                    className="flex-1 px-3.5 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-sm text-neutral-900 dark:text-white placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-amber-400/40 focus:border-amber-400"
                  />
                  <button
                    type="submit"
                    disabled={lookupLoading}
                    className="px-4 py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 transition-all disabled:opacity-60"
                  >
                    {lookupLoading ? 'Searching…' : 'Find'}
                  </button>
                </form>
                {lookupError && <p className="text-xs text-error-600 dark:text-error-400">{lookupError}</p>}

                {lookupResults && lookupResults.length === 0 && (
                  <p className="text-sm text-neutral-500 dark:text-neutral-400">No patient matched that search.</p>
                )}
                {lookupResults && lookupResults.length > 0 && (
                  <motion.ul variants={staggerContainer} initial="hidden" animate="show" className="space-y-2">
                    {lookupResults.map((p) => (
                      <motion.li key={p.id} variants={fadeUp}>
                        <motion.button
                          whileHover={{ y: -2 }}
                          whileTap={{ scale: 0.98 }}
                          onClick={() => {
                            setCandidate(p);
                            setGrantError(null);
                          }}
                          className="w-full text-left rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 hover:border-amber-300 dark:hover:border-amber-800 p-3 transition-colors"
                        >
                          <div className="flex items-center gap-3">
                            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-400 to-orange-400 text-white text-xs font-bold flex items-center justify-center shrink-0">
                              {initials(fullName(p))}
                            </div>
                            <div className="min-w-0">
                              <p className="font-semibold text-sm text-neutral-900 dark:text-white truncate">{fullName(p)}</p>
                              <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
                                {p.patientProfile?.patientId || 'No chart ID'}
                                {ageOf(p.dateOfBirth) != null ? ` · Age ${ageOf(p.dateOfBirth)}` : ''}
                                {p.patientProfile?.hmoProvider ? ` · ${p.patientProfile.hmoProvider}` : ''}
                              </p>
                            </div>
                          </div>
                        </motion.button>
                      </motion.li>
                    ))}
                  </motion.ul>
                )}
              </>
            ) : (
              <motion.div initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.3 }} className="space-y-3">
                <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-3 flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-400 to-orange-400 text-white text-xs font-bold flex items-center justify-center shrink-0">
                    {initials(fullName(candidate))}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-sm text-neutral-900 dark:text-white truncate">{fullName(candidate)}</p>
                    <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
                      {candidate.patientProfile?.patientId || 'No chart ID'}
                      {ageOf(candidate.dateOfBirth) != null ? ` · Age ${ageOf(candidate.dateOfBirth)}` : ''}
                    </p>
                  </div>
                  <button
                    onClick={() => {
                      setCandidate(null);
                      setGrantError(null);
                    }}
                    className="text-xs font-semibold text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200"
                  >
                    Change
                  </button>
                </div>

                <label className="block">
                  <span className="text-xs font-semibold text-neutral-600 dark:text-neutral-300">Clinical reason for emergency access</span>
                  <textarea
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    rows={3}
                    placeholder="e.g. Patient collapsed on the ward; usual doctor is off-site and I am covering."
                    className="mt-1.5 w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-sm text-neutral-900 dark:text-white placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-amber-400/40 focus:border-amber-400"
                  />
                </label>
                <p className="text-[11px] text-neutral-400">Minimum 5 characters. This reason is stored with the grant and shown to admins.</p>
                {grantError && <p className="text-xs text-error-600 dark:text-error-400">{grantError}</p>}

                <button
                  onClick={submitEmergencyLookup}
                  disabled={granting || reasonTooShort}
                  className="w-full py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 shadow-elevation-1 transition-all enabled:hover:scale-[1.01] disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {granting ? 'Opening emergency access…' : 'Open emergency access for 60 minutes'}
                </button>
              </motion.div>
            )}
          </div>
        </Flyout>

        {/* Patient detail flyout */}
        <Flyout
          open={!!selected}
          onClose={() => setSelected(null)}
          title={selectedName}
          subtitle={
            selected
              ? `${selected.patientProfile?.patientId || 'Patient'}${selected.email ? ` · ${selected.email}` : ''}`
              : ''
          }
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
                  <div className="min-w-0 flex-1">
                    <h3 className="font-bold text-white text-lg truncate">{selectedName}</h3>
                    <p className="text-purple-100 text-sm">{selected.patientProfile?.patientId || 'Patient'}</p>
                  </div>
                  {overview?.access?.basis === 'care_team' && (
                    <span className="text-[10px] font-bold uppercase tracking-wide px-2 py-1 rounded-full bg-white/20 text-white shrink-0">
                      In your care
                    </span>
                  )}
                </div>
              </div>

              {emergency && overview?.access && (
                <EmergencyBanner access={overview.access} onEnd={endEmergency} ending={endingAccess} />
              )}

              {overviewLoading ? (
                <div className="space-y-3">
                  <Skeleton className="h-20 rounded-2xl" />
                  <Skeleton className="h-28 rounded-2xl" />
                  <Skeleton className="h-20 rounded-2xl" />
                </div>
              ) : accessDenied ? (
                <motion.div
                  initial={{ opacity: 0, scale: 0.98 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ duration: 0.3 }}
                  className="space-y-4 rounded-2xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/60 dark:bg-amber-950/20 p-4"
                >
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-xl bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
                      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                      </svg>
                    </div>
                    <div>
                      <p className="text-sm font-bold text-neutral-900 dark:text-white">This patient is not in your care</p>
                      <p className="text-xs text-neutral-600 dark:text-neutral-300 mt-1 leading-relaxed">
                        A chart is visible to doctors with an appointment, visit or consultation for that patient. If this is an emergency and
                        their usual doctor is unavailable, open time-boxed emergency access with a written reason.
                      </p>
                    </div>
                  </div>
                  <label className="block">
                    <span className="text-xs font-semibold text-neutral-600 dark:text-neutral-300">Clinical reason for emergency access</span>
                    <textarea
                      value={chartReason}
                      onChange={(e) => setChartReason(e.target.value)}
                      rows={3}
                      placeholder="e.g. Patient collapsed on the ward; usual doctor is off-site and I am covering."
                      className="mt-1.5 w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-sm text-neutral-900 dark:text-white placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-amber-400/40 focus:border-amber-400"
                    />
                  </label>
                  {grantError && <p className="text-xs text-error-600 dark:text-error-400">{grantError}</p>}
                  <button
                    onClick={submitChartEmergency}
                    disabled={granting || chartReasonTooShort}
                    className="w-full py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 shadow-elevation-1 transition-all enabled:hover:scale-[1.01] disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {granting ? 'Opening emergency access…' : 'Open emergency access for 60 minutes'}
                  </button>
                </motion.div>
              ) : overviewError ? (
                <ErrorPanel message={overviewError} onRetry={() => selectedId && loadOverview(selectedId)} />
              ) : overview ? (
                <motion.div initial="hidden" animate="show" variants={staggerContainer} className="space-y-5">
                  {/* Quick info */}
                  <motion.div variants={fadeUp} className="grid grid-cols-2 gap-3">
                    {[
                      { label: 'Age', value: ageOf(selected.dateOfBirth) != null ? `${ageOf(selected.dateOfBirth)} years` : '—' },
                      { label: 'Blood Type', value: selected.patientProfile?.bloodType || '—' },
                      { label: 'Phone', value: selected.phone || '—' },
                      { label: 'Visits', value: String(overview.appointments?.length ?? selected._count?.patientAppointments ?? 0) },
                    ].map((item) => (
                      <div key={item.label} className="bg-neutral-50 dark:bg-neutral-800/50 rounded-xl p-3">
                        <p className="text-[10px] text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">{item.label}</p>
                        <p className="text-sm font-bold text-neutral-800 dark:text-neutral-100 mt-0.5 truncate">{item.value}</p>
                      </div>
                    ))}
                  </motion.div>

                  {/* Allergies */}
                  <motion.div variants={fadeUp} className="p-3 rounded-xl bg-accent-50 dark:bg-accent-950/20 border border-accent-100 dark:border-accent-900/40">
                    <p className="text-xs font-semibold text-accent-700 dark:text-accent-300 mb-1">⚠ Allergies</p>
                    <p className="text-sm text-neutral-700 dark:text-neutral-300">{selected.patientProfile?.allergies || 'None known'}</p>
                  </motion.div>

                  {/* Latest vitals */}
                  <motion.div variants={fadeUp}>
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
                  </motion.div>

                  {/* Current medications */}
                  <motion.div variants={fadeUp}>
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
                  </motion.div>

                  {/* Recent consultations from any doctor — continuity of care */}
                  <motion.div variants={fadeUp}>
                    <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide mb-2">Recent Consultations</p>
                    {recentConsultations.length === 0 ? (
                      <p className="text-sm text-neutral-500 dark:text-neutral-400">No consultations recorded yet.</p>
                    ) : (
                      <ul className="space-y-2">
                        {recentConsultations.map((c) => {
                          const doctor = fullName(c.doctorProfile?.user, 'Care team');
                          return (
                            <li key={c.id} className="rounded-xl bg-neutral-50 dark:bg-neutral-800/50 p-3">
                              <div className="flex items-center justify-between gap-2">
                                <p className="text-sm font-semibold text-neutral-800 dark:text-neutral-100 truncate">
                                  {c.diagnosis || c.chiefComplaint || 'Consultation'}
                                </p>
                                <span
                                  className={`text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full shrink-0 ${
                                    c.status === 'completed'
                                      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
                                      : 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'
                                  }`}
                                >
                                  {c.status === 'completed' ? 'Signed' : 'In progress'}
                                </span>
                              </div>
                              <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-1">
                                {fmtDate(c.startedAt || c.createdAt)} · {doctor}
                              </p>
                              {c.notes && <p className="text-xs text-neutral-600 dark:text-neutral-300 mt-1 line-clamp-2">{c.notes}</p>}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </motion.div>

                  {/* Visits */}
                  <motion.div variants={fadeUp} className="grid grid-cols-2 gap-3">
                    <div className="bg-neutral-50 dark:bg-neutral-800/50 rounded-xl p-3">
                      <p className="text-[10px] text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">Last Visit</p>
                      <p className="text-xs font-bold text-neutral-800 dark:text-neutral-100 mt-0.5">{lastVisit ? fmtDate(lastVisit.scheduledAt) : '—'}</p>
                    </div>
                    <div className="bg-neutral-50 dark:bg-neutral-800/50 rounded-xl p-3">
                      <p className="text-[10px] text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">Next Visit</p>
                      <p className="text-xs font-bold text-neutral-800 dark:text-neutral-100 mt-0.5">{nextVisit ? fmtDate(nextVisit.scheduledAt) : '—'}</p>
                    </div>
                  </motion.div>
                </motion.div>
              ) : null}

              {/* Actions */}
              {!overviewLoading && !accessDenied && (
                <div className="space-y-2 pt-2">
                  {!emergency && (
                    <button
                      onClick={() => navigate('/doctor/consultations', { state: { patientId: selected.id } })}
                      className="w-full py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-purple-500 to-indigo-400 hover:from-purple-600 hover:to-indigo-500 shadow-elevation-1 transition-all hover:scale-[1.02]"
                    >
                      Start Consultation
                    </button>
                  )}
                  <button
                    onClick={() => navigate('/doctor/consultations', { state: { patientId: selected.id } })}
                    className="w-full py-2.5 rounded-xl text-sm font-semibold text-purple-600 dark:text-purple-400 bg-purple-50 dark:bg-purple-950/20 hover:bg-purple-100 dark:hover:bg-purple-950/40 transition-all"
                  >
                    View Full History
                  </button>
                </div>
              )}
            </div>
          )}
        </Flyout>

      </div>
    </PageTransition>
  );
};
