import React, { useState } from 'react';
import { AnimatePresence, ErrorPanel, fadeUp, motion, PageLoader, PageTransition, staggerContainer } from '../../components/motion';
import { EmptyState } from '../../components/dashboard/EmptyState';
import { patientService, PatientAccessGrantItem } from '../../services/emrService';
import { ConfirmActionModal } from '../../components/ConfirmActionModal';

const fmtDateTime = (iso?: string | null) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
};

const fullName = (u?: { firstName?: string; lastName?: string } | null, fallback = 'Unknown') =>
  u ? `${u.firstName || ''} ${u.lastName || ''}`.trim() || fallback : fallback;

const minutesLeft = (iso: string) => Math.max(0, Math.round((new Date(iso).getTime() - Date.now()) / 60000));

const GrantCard: React.FC<{ grant: PatientAccessGrantItem; onRevoke: (id: string) => void; revoking: boolean }> = ({ grant, onRevoke, revoking }) => {
  const patientName = fullName(grant.patient, 'Patient');
  const doctorName = fullName(grant.grantedTo, 'Doctor');
  const left = minutesLeft(grant.expiresAt);
  return (
    <motion.div
      layout
      variants={fadeUp}
      whileHover={{ y: -3 }}
      className={`rounded-2xl border p-4 bg-white dark:bg-neutral-900 shadow-elevation-1 ${
        grant.active ? 'border-amber-200 dark:border-amber-900/60' : 'border-neutral-100 dark:border-neutral-800'
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <p className="font-semibold text-sm text-neutral-900 dark:text-white truncate">{patientName}</p>
            {grant.patient?.patientProfile?.patientId && (
              <span className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400">{grant.patient.patientProfile.patientId}</span>
            )}
          </div>
          <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
            Opened by <span className="font-medium text-neutral-700 dark:text-neutral-200">{doctorName}</span>
            {grant.grantedTo?.doctorProfile?.specialization ? ` · ${grant.grantedTo.doctorProfile.specialization}` : ''}
          </p>
        </div>
        {grant.active ? (
          <span className="shrink-0 text-[10px] font-bold uppercase tracking-wide px-2 py-1 rounded-full bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">
            Active · {left} min left
          </span>
        ) : (
          <span className="shrink-0 text-[10px] font-bold uppercase tracking-wide px-2 py-1 rounded-full bg-neutral-100 text-neutral-500 dark:bg-neutral-800 dark:text-neutral-400">
            {grant.revokedAt ? 'Revoked' : 'Expired'}
          </span>
        )}
      </div>

      <div className="mt-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 p-3">
        <p className="text-[10px] uppercase tracking-wide text-neutral-400 font-semibold">Stated reason</p>
        <p className="text-sm text-neutral-700 dark:text-neutral-200 mt-0.5 leading-relaxed">{grant.reason}</p>
      </div>

      <div className="mt-3 flex items-center justify-between gap-3">
        <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
          {fmtDateTime(grant.createdAt)} → {fmtDateTime(grant.expiresAt)}
        </p>
        {grant.active && (
          <motion.button
            whileTap={{ scale: 0.96 }}
            onClick={() => onRevoke(grant.id)}
            disabled={revoking}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 hover:bg-red-100 dark:hover:bg-red-950/50 transition-colors disabled:opacity-50"
          >
            {revoking ? 'Revoking…' : 'Revoke access'}
          </motion.button>
        )}
      </div>
    </motion.div>
  );
};

export const EmergencyAccessPage: React.FC = () => {
  const [grants, setGrants] = useState<PatientAccessGrantItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<PatientAccessGrantItem | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setGrants(await patientService.accessGrants());
    } catch (err: any) {
      setError(err?.response?.data?.message || err?.message || 'Could not load emergency access grants.');
    } finally {
      setLoading(false);
    }
  };

  React.useEffect(() => {
    load();
  }, []);

  const revoke = async (id: string) => {
    setRevokingId(id);
    setActionError(null);
    try {
      await patientService.revokeAccessGrant(id);
      setGrants((prev) => prev.map((g) => (g.id === id ? { ...g, active: false, revokedAt: new Date().toISOString() } : g)));
      setRevokeTarget(null);
    } finally {
      setRevokingId(null);
    }
  };

  const active = grants.filter((g) => g.active);
  const history = grants.filter((g) => !g.active);

  if (loading && grants.length === 0) return <PageLoader label="Loading emergency access grants…" />;

  return (
    <PageTransition>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold font-headline text-neutral-900 dark:text-white">Emergency Access</h1>
          <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-0.5">
            Break-glass chart access opened by doctors outside a patient's care team. Every open is time-boxed and logged.
          </p>
        </div>

        {error && <ErrorPanel message={error} onRetry={load} />}
        {actionError && <p className="text-xs text-red-600 dark:text-red-400">{actionError}</p>}

        <section>
          <h2 className="text-xs font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400 mb-3">
            Active now ({active.length})
          </h2>
          <AnimatePresence mode="popLayout">
            {active.length === 0 ? (
              <EmptyState
                icon="🔒"
                title="No active emergency access"
                description="When a doctor opens a chart outside their care team, the grant appears here until it expires or is revoked."
              />
            ) : (
              <motion.div
                layout
                className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4"
                variants={staggerContainer}
                initial="hidden"
                animate="show"
              >
                {active.map((g) => (
                  <GrantCard key={g.id} grant={g} onRevoke={(id) => setRevokeTarget(grants.find((x) => x.id === id) ?? null)} revoking={revokingId === g.id} />
                ))}
              </motion.div>
            )}
          </AnimatePresence>
        </section>

        {history.length > 0 && (
          <section>
            <button
              onClick={() => setShowHistory((v) => !v)}
              className="text-xs font-semibold text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white mb-3 inline-flex items-center gap-1.5"
            >
              <span>{showHistory ? '▾' : '▸'}</span> Past grants ({history.length})
            </button>
            <AnimatePresence initial={false}>
              {showHistory && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  className="overflow-hidden"
                >
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 pt-1">
                    {history.map((g) => (
                      <GrantCard key={g.id} grant={g} onRevoke={(id) => setRevokeTarget(grants.find((x) => x.id === id) ?? null)} revoking={false} />
                    ))}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </section>
        )}

        <ConfirmActionModal
          open={revokeTarget !== null}
          tone="warning"
          title="Revoke this emergency access?"
          subject={revokeTarget ? `${fullName(revokeTarget.patient, 'Patient')} · opened by ${fullName(revokeTarget.grantedTo, 'Doctor')}` : undefined}
          description="The doctor loses access to this patient's record right away, unless they are already on the patient's care team."
          consequences={[
            'The doctor is cut off from the patient\'s chart immediately.',
            'The grant is marked as revoked and cannot be switched back on.',
            'If access is still needed, the doctor has to open a new emergency grant with a reason.',
          ]}
          confirmLabel="Revoke access"
          busyLabel="Revoking…"
          cancelLabel="Keep access"
          errorFallback="Revoke failed. Try again."
          onClose={() => setRevokeTarget(null)}
          onConfirm={() => (revokeTarget ? revoke(revokeTarget.id) : Promise.resolve())}
        />
      </div>
    </PageTransition>
  );
};
