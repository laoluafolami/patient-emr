import React, { useCallback, useEffect, useState } from 'react';
import { useReducedMotion } from 'framer-motion';
import {
  Flyout,
  ErrorPanel,
  Skeleton,
  staggerContainer,
  fadeUp,
  motion,
} from './motion';
import { patientService, PatientAuditData, PatientAuditEvent, PatientAuditGrant, Role } from '../services/emrService';
import { timeAgo } from '../utils/device';

interface AuditPatient {
  id: string;
  firstName: string;
  lastName: string;
  email?: string;
}

interface Props {
  open: boolean;
  onClose: () => void;
  patient: AuditPatient | null;
}

interface ActionStyle {
  icon: string;
  bubble: string;
  label: string;
}

const NEUTRAL: ActionStyle = {
  icon: '•',
  bubble: 'bg-neutral-100 text-neutral-500 dark:bg-neutral-800 dark:text-neutral-300',
  label: 'Activity',
};

const STYLES: Array<{ test: RegExp; style: ActionStyle }> = [
  { test: /^PATIENT_REGISTERED$/, style: { icon: '🪪', bubble: 'bg-blue-100 text-blue-600 dark:bg-blue-950/50 dark:text-blue-300', label: 'Patient registered' } },
  { test: /^EMERGENCY_RECORD_VIEWED$/, style: { icon: '🚨', bubble: 'bg-red-100 text-red-600 dark:bg-red-950/50 dark:text-red-300', label: 'Emergency chart view' } },
  { test: /^PATIENT_RECORD_VIEWED$/, style: { icon: '👁️', bubble: 'bg-emerald-100 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-300', label: 'Chart viewed' } },
  { test: /^EMERGENCY_ACCESS_GRANTED$/, style: { icon: '🔓', bubble: 'bg-amber-100 text-amber-600 dark:bg-amber-950/50 dark:text-amber-300', label: 'Emergency access granted' } },
  { test: /^EMERGENCY_ACCESS_REVOKED$/, style: { icon: '🔒', bubble: 'bg-neutral-200 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300', label: 'Emergency access closed' } },
  { test: /^VISIT_/, style: { icon: '🏥', bubble: 'bg-indigo-100 text-indigo-600 dark:bg-indigo-950/50 dark:text-indigo-300', label: 'Visit' } },
  { test: /^VITALS_/, style: { icon: '🩺', bubble: 'bg-teal-100 text-teal-600 dark:bg-teal-950/50 dark:text-teal-300', label: 'Vitals' } },
  { test: /^CONSULTATION_/, style: { icon: '📋', bubble: 'bg-purple-100 text-purple-600 dark:bg-purple-950/50 dark:text-purple-300', label: 'Consultation' } },
  { test: /^LAB_/, style: { icon: '🧪', bubble: 'bg-fuchsia-100 text-fuchsia-600 dark:bg-fuchsia-950/50 dark:text-fuchsia-300', label: 'Laboratory' } },
  { test: /^PRESCRIPTION_/, style: { icon: '💊', bubble: 'bg-cyan-100 text-cyan-600 dark:bg-cyan-950/50 dark:text-cyan-300', label: 'Prescription' } },
  { test: /^RECORD_/, style: { icon: '📝', bubble: 'bg-sky-100 text-sky-600 dark:bg-sky-950/50 dark:text-sky-300', label: 'Clinical record' } },
  { test: /^REPORT_/, style: { icon: '📄', bubble: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300', label: 'Report' } },
  { test: /^MESSAGE_/, style: { icon: '✉️', bubble: 'bg-violet-100 text-violet-600 dark:bg-violet-950/50 dark:text-violet-300', label: 'Message' } },
  { test: /^(USER_|ADMIN_)/, style: { icon: '🛡️', bubble: 'bg-orange-100 text-orange-600 dark:bg-orange-950/50 dark:text-orange-300', label: 'Account administration' } },
];

const styleFor = (action: string): ActionStyle => STYLES.find((s) => s.test.test(action))?.style ?? NEUTRAL;

const roleColors: Record<string, string> = {
  DOCTOR: 'bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300',
  NURSE: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300',
  PATIENT: 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300',
  ADMIN: 'bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-300',
  FRONT_DESK: 'bg-sky-100 text-sky-700 dark:bg-sky-900/40 dark:text-sky-300',
  LAB_TECHNICIAN: 'bg-fuchsia-100 text-fuchsia-700 dark:bg-fuchsia-900/40 dark:text-fuchsia-300',
  ACCOUNTS: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300',
  PHARMACIST: 'bg-teal-100 text-teal-700 dark:bg-teal-900/40 dark:text-teal-300',
};

const roleLabel = (role?: Role | string | null) => (role ? role.replace(/_/g, ' ') : 'SYSTEM');

/** Flatten a JSON details blob into short, readable key/value pairs. */
const parseDetails = (details?: string | null): Array<[string, string]> => {
  if (!details) return [];
  try {
    const obj = JSON.parse(details);
    if (!obj || typeof obj !== 'object') return [['detail', String(details)]];
    return Object.entries(obj)
      .filter(([, v]) => v !== null && v !== undefined && v !== '')
      .map(([k, v]) => {
        const text = typeof v === 'string' ? v : Array.isArray(v) ? v.map(String).join(', ') : typeof v === 'object' ? JSON.stringify(v) : String(v);
        const prettyKey = k.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()).replace(/Id$/, '');
        return [prettyKey, text.length > 64 ? `${text.slice(0, 61)}…` : text] as [string, string];
      })
      .slice(0, 5);
  } catch {
    return [['detail', details.length > 64 ? `${details.slice(0, 61)}…` : details]];
  }
};

const fullName = (u?: { firstName: string; lastName: string } | null) => (u ? `${u.firstName} ${u.lastName}` : 'System');

const grantStatus = (g: PatientAuditGrant): { label: string; cls: string } => {
  if (g.revokedAt) return { label: 'Closed', cls: 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300' };
  if (new Date(g.expiresAt).getTime() < Date.now()) return { label: 'Expired', cls: 'bg-neutral-100 text-neutral-500 dark:bg-neutral-800 dark:text-neutral-400' };
  return { label: 'Active', cls: 'bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300' };
};

const EventRow: React.FC<{ event: PatientAuditEvent; first: boolean }> = ({ event, first }) => {
  const style = styleFor(event.action);
  const pairs = parseDetails(event.details);
  return (
    <motion.li variants={fadeUp} className="relative flex gap-3 pb-5 last:pb-0">
      {/* timeline rail */}
      <span className="absolute left-[15px] top-8 bottom-0 w-px bg-neutral-200 dark:bg-neutral-800" aria-hidden="true" />
      <span className={`relative z-10 shrink-0 w-8 h-8 rounded-full flex items-center justify-center text-sm shadow-sm ${style.bubble}`}>
        {style.icon}
      </span>
      <div className={`flex-1 min-w-0 rounded-xl border border-neutral-100 dark:border-neutral-800 bg-white dark:bg-neutral-900/60 px-3.5 py-2.5 hover:border-orange-200 dark:hover:border-orange-900/60 transition-colors ${first ? 'ring-1 ring-orange-100 dark:ring-orange-950/40' : ''}`}>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-neutral-900 dark:text-white leading-tight">{style.label}</p>
            <span className="inline-block mt-1 text-[10px] font-bold font-mono tracking-wide px-1.5 py-0.5 rounded bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
              {event.action}
            </span>
          </div>
          <time className="shrink-0 text-[11px] text-neutral-400 dark:text-neutral-500 text-right" dateTime={event.createdAt} title={new Date(event.createdAt).toLocaleString()}>
            {timeAgo(event.createdAt)}
          </time>
        </div>

        <div className="flex items-center gap-1.5 mt-2 flex-wrap">
          <span className="text-xs font-medium text-neutral-700 dark:text-neutral-200">{fullName(event.user)}</span>
          <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${roleColors[event.user?.role ?? ''] ?? 'bg-neutral-100 text-neutral-500 dark:bg-neutral-800 dark:text-neutral-400'}`}>
            {roleLabel(event.user?.role)}
          </span>
        </div>

        {pairs.length > 0 && (
          <dl className="mt-2 flex flex-wrap gap-1.5">
            {pairs.map(([k, v]) => (
              <div key={k} className="max-w-full inline-flex items-center gap-1 rounded-lg bg-neutral-50 dark:bg-neutral-800/70 px-2 py-0.5 text-[11px]">
                <dt className="text-neutral-400">{k}:</dt>
                <dd className="text-neutral-700 dark:text-neutral-200 truncate max-w-[180px]" title={v}>{v}</dd>
              </div>
            ))}
          </dl>
        )}

        {(event.ipAddress || event.userAgent) && (
          <p className="mt-1.5 text-[10px] text-neutral-400 font-mono truncate">
            {[event.ipAddress?.replace(/^::ffff:/i, ''), event.userAgent?.slice(0, 48)].filter(Boolean).join(' · ')}
          </p>
        )}
      </div>
    </motion.li>
  );
};

/**
 * Admin-only slide-over showing everything the system recorded about one patient:
 * who opened the chart, who handled visits/labs/prescriptions, and every break-glass grant.
 */
export const PatientAuditFlyout: React.FC<Props> = ({ open, onClose, patient }) => {
  const reduce = useReducedMotion();
  const [data, setData] = useState<PatientAuditData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (id: string) => {
    setLoading(true);
    setError(null);
    try {
      setData(await patientService.audit(id));
    } catch (e: any) {
      setError(e?.response?.data?.message || e?.message || 'Could not load this patient’s audit trail.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open && patient) {
      setData(null);
      void load(patient.id);
    }
  }, [open, patient, load]);

  const actors = data ? new Set(data.events.map((e) => e.user?.id ?? 'system')).size : 0;
  const emergencyViews = data ? data.events.filter((e) => e.action === 'EMERGENCY_RECORD_VIEWED').length : 0;

  return (
    <Flyout
      open={open}
      onClose={onClose}
      widthClass="max-w-xl"
      title={patient ? `${patient.firstName} ${patient.lastName}` : 'Patient audit trail'}
      subtitle={
        data?.patient.chartNumber
          ? `Chart ${data.patient.chartNumber} · audit trail`
          : patient?.email
          ? `${patient.email} · audit trail`
          : 'Every recorded action on this patient'
      }
    >
      {loading && (
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-2">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-16" />
            ))}
          </div>
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="flex gap-3">
              <Skeleton className="w-8 h-8 rounded-full shrink-0" />
              <Skeleton className="h-20 flex-1" />
            </div>
          ))}
        </div>
      )}

      {!loading && error && <ErrorPanel message={error} onRetry={() => patient && void load(patient.id)} />}

      {!loading && !error && data && (
        <div className="space-y-5">
          {/* Summary tiles */}
          <motion.div
            initial={reduce ? false : 'hidden'}
            animate="show"
            variants={reduce ? undefined : staggerContainer}
            className="grid grid-cols-3 gap-2"
          >
            {[
              { label: 'Recorded events', value: data.total, tint: 'from-orange-500 to-amber-400', icon: '📜' },
              { label: 'People involved', value: actors, tint: 'from-blue-500 to-sky-400', icon: '👥' },
              { label: 'Emergency views', value: emergencyViews, tint: 'from-red-500 to-rose-400', icon: '🚨' },
            ].map((tile) => (
              <motion.div
                key={tile.label}
                variants={reduce ? undefined : fadeUp}
                className="relative overflow-hidden rounded-2xl border border-neutral-100 dark:border-neutral-800 bg-gradient-to-br from-neutral-50 to-white dark:from-neutral-900 dark:to-neutral-900/60 p-3"
              >
                <span className={`absolute left-0 top-0 h-full w-1 bg-gradient-to-b ${tile.tint}`} />
                <div className="flex items-center gap-1.5 text-[11px] text-neutral-500 dark:text-neutral-400">
                  <span>{tile.icon}</span>
                  <span className="truncate">{tile.label}</span>
                </div>
                <p className="mt-1 text-2xl font-bold text-neutral-900 dark:text-white font-headline tabular-nums">{tile.value}</p>
              </motion.div>
            ))}
          </motion.div>

          {/* Break-glass / emergency access history */}
          {data.grants.length > 0 && (
            <section>
              <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 mb-2 flex items-center gap-2">
                <span>🔓</span> Emergency access history
              </h3>
              <motion.div initial={reduce ? false : 'hidden'} animate="show" variants={reduce ? undefined : staggerContainer} className="space-y-2">
                {data.grants.map((g) => {
                  const st = grantStatus(g);
                  return (
                    <motion.div
                      key={g.id}
                      variants={reduce ? undefined : fadeUp}
                      className="rounded-2xl border border-amber-200/80 dark:border-amber-900/50 bg-gradient-to-br from-amber-50 to-orange-50/60 dark:from-amber-950/30 dark:to-orange-950/10 px-3.5 py-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-neutral-900 dark:text-white truncate">{fullName(g.grantedTo)}</p>
                          <span className={`mt-1 inline-block text-[10px] font-bold px-1.5 py-0.5 rounded-full ${roleColors[g.grantedTo.role] ?? 'bg-neutral-100 text-neutral-600'}`}>
                            {roleLabel(g.grantedTo.role)}
                          </span>
                        </div>
                        <span className={`shrink-0 text-[10px] font-bold px-2 py-0.5 rounded-full ${st.cls}`}>{st.label}</span>
                      </div>
                      <p className="mt-2 text-xs text-neutral-700 dark:text-neutral-200 leading-relaxed">
                        <span className="text-neutral-400 dark:text-neutral-500">Reason: </span>{g.reason}
                      </p>
                      <p className="mt-1.5 text-[11px] text-neutral-500 dark:text-neutral-400">
                        Opened {new Date(g.createdAt).toLocaleString()} · {g.revokedAt ? `closed ${new Date(g.revokedAt).toLocaleString()}` : `valid until ${new Date(g.expiresAt).toLocaleTimeString()}`}
                      </p>
                    </motion.div>
                  );
                })}
              </motion.div>
            </section>
          )}

          {/* Timeline */}
          <section>
            <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 mb-3 flex items-center gap-2">
              <span>🕘</span> Activity timeline
              <span className="text-[10px] font-medium normal-case tracking-normal text-neutral-400">
                {data.events.length < data.total ? `showing latest ${data.events.length} of ${data.total}` : `${data.total} events`}
              </span>
            </h3>
            {data.events.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-neutral-200 dark:border-neutral-800 py-10 text-center">
                <p className="text-2xl">🗂️</p>
                <p className="mt-2 text-sm font-medium text-neutral-700 dark:text-neutral-200">Nothing recorded yet</p>
                <p className="text-xs text-neutral-400 mt-1">Actions on this patient will appear here as staff work with the chart.</p>
              </div>
            ) : (
              <motion.ol
                key={data.events.length}
                initial={reduce ? false : 'hidden'}
                animate="show"
                variants={reduce ? undefined : staggerContainer}
                className="relative"
              >
                {data.events.map((e, i) => (
                  <EventRow key={e.id} event={e} first={i === 0} />
                ))}
              </motion.ol>
            )}
          </section>

          <p className="text-[11px] text-neutral-400 dark:text-neutral-500 leading-relaxed border-t border-neutral-100 dark:border-neutral-800 pt-3">
            This trail is read-only and cannot be edited from the portal. Every new chart open, visit step, lab action and emergency grant is appended automatically.
          </p>
        </div>
      )}
      {!loading && !error && !data && (
        <p className="text-sm text-neutral-500 py-10 text-center">Choose a patient to view their audit trail.</p>
      )}
    </Flyout>
  );
};

export default PatientAuditFlyout;
