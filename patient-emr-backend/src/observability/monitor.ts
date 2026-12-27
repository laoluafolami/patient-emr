import prisma from '../lib/prisma';
import {
  BackupStatus,
  DatabaseStatus,
  evaluateAlerts,
  getAlertHistory,
  getBackupStatus,
  getObservabilityConnectors,
  ObservabilityAlert,
  syncAlertNotifications,
} from './alerts';
import { getObservabilitySnapshot, measureEventLoopLag, ObservabilitySnapshot } from './store';

const PROBE_TIMEOUT_MS = 4_000;
let lastDatabaseStatus: DatabaseStatus = { ok: false, latencyMs: 0, checkedAt: new Date(0).toISOString(), errorCode: 'not_checked' };

const safeErrorCode = (error: unknown): string => {
  const candidate = (error as { code?: unknown })?.code;
  const name = (error as Error)?.name;
  const raw = typeof candidate === 'string' ? candidate : typeof name === 'string' ? name : 'unreachable';
  return raw.replace(/[^A-Za-z0-9_]/g, '').slice(0, 40) || 'unreachable';
};

/** Runs a short, read-only readiness query against PostgreSQL and measures its latency. */
export const checkDatabase = async (): Promise<DatabaseStatus> => {
  const started = process.hrtime.bigint();
  let timer: NodeJS.Timeout | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error('Database probe timed out'), { code: 'timeout' })), PROBE_TIMEOUT_MS);
    });
    await Promise.race([prisma.$queryRaw`SELECT 1`, timeout]);
    const status: DatabaseStatus = {
      ok: true,
      latencyMs: Number((Number(process.hrtime.bigint() - started) / 1_000_000).toFixed(1)),
      checkedAt: new Date().toISOString(),
    };
    lastDatabaseStatus = status;
    return status;
  } catch (error) {
    const status: DatabaseStatus = {
      ok: false,
      latencyMs: Number((Number(process.hrtime.bigint() - started) / 1_000_000).toFixed(1)),
      checkedAt: new Date().toISOString(),
      errorCode: safeErrorCode(error),
    };
    lastDatabaseStatus = status;
    return status;
  } finally {
    if (timer) clearTimeout(timer);
  }
};

export const getLastDatabaseStatus = (): DatabaseStatus => lastDatabaseStatus;

export interface ObservabilityDashboardPayload {
  generatedAt: string;
  snapshot: ObservabilitySnapshot;
  database: DatabaseStatus;
  backup: BackupStatus;
  alerts: ObservabilityAlert[];
  alertHistory: ReturnType<typeof getAlertHistory>;
  connectors: ReturnType<typeof getObservabilityConnectors>;
}

/** Collects everything the owner System Health page needs, and triggers alert delivery for new issues. */
export const collectObservability = async (rangeInput: unknown): Promise<ObservabilityDashboardPayload> => {
  const [eventLoopLagMs, database, latestBackup] = await Promise.all([
    measureEventLoopLag(),
    checkDatabase(),
    // If the heartbeat table is unavailable (e.g. before the migration runs), fall back
    // to the environment heartbeat instead of breaking the whole dashboard.
    prisma.backupRun.findFirst({ where: { status: 'SUCCESS' }, orderBy: { finishedAt: 'desc' }, select: { finishedAt: true } }).catch(() => null),
  ]);
  const snapshot = getObservabilitySnapshot(rangeInput, eventLoopLagMs);
  const backup = getBackupStatus(Date.now(), latestBackup?.finishedAt);
  const alerts = evaluateAlerts(snapshot, database, backup);
  void syncAlertNotifications(alerts).catch((error) => console.error('Alert notification sync failed:', (error as Error)?.message));
  return {
    generatedAt: new Date().toISOString(),
    snapshot,
    database,
    backup,
    alerts,
    alertHistory: getAlertHistory(),
    connectors: getObservabilityConnectors(backup.configured),
  };
};

export interface ReadinessResult {
  ready: boolean;
  status: 'ok' | 'degraded';
  timestamp: string;
  environment: string;
  release: { version: string; deploymentId: string | null; siteName: string | null; commit: string | null };
  uptimeSeconds: number;
  startedAt: string;
  checks: {
    database: { ok: boolean; latencyMs: number; errorCode?: string };
    config: { ok: boolean; missing: string[] };
  };
}

/** GET /health/ready — returns 503 when the database or required configuration is unavailable. */
export const checkReadiness = async (): Promise<ReadinessResult> => {
  const database = await checkDatabase();
  const missing: string[] = [];
  if (!process.env.DATABASE_URL) missing.push('DATABASE_URL');
  if (!process.env.JWT_SECRET) missing.push('JWT_SECRET');
  const startedAt = process.uptime();
  const configOk = missing.length === 0;
  return {
    ready: database.ok && configOk,
    status: database.ok && configOk ? 'ok' : 'degraded',
    timestamp: new Date().toISOString(),
    environment: process.env.NODE_ENV || 'development',
    release: {
      version: process.env.APP_VERSION || '1.0.0',
      deploymentId: process.env.WEBSITE_DEPLOYMENT_ID || null,
      siteName: process.env.WEBSITE_SITE_NAME || null,
      commit: process.env.GITHUB_SHA || null,
    },
    uptimeSeconds: Math.round(startedAt),
    startedAt: new Date(Date.now() - startedAt * 1000).toISOString(),
    checks: {
      database: { ok: database.ok, latencyMs: database.latencyMs, ...(database.errorCode ? { errorCode: database.errorCode } : {}) },
      config: { ok: configOk, missing },
    },
  };
};

/**
 * Background watchdog: probes PostgreSQL and dispatches notifications every minute,
 * so owners are told about failures even when nobody has the dashboard open.
 */
export const startObservabilityMonitor = (intervalMs = 60_000): (() => void) => {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const [eventLoopLagMs, database] = await Promise.all([measureEventLoopLag(), checkDatabase()]);
      const snapshot = getObservabilitySnapshot('1h', eventLoopLagMs);
      const alerts = evaluateAlerts(snapshot, database);
      await syncAlertNotifications(alerts);
    } catch (error) {
      console.error('Observability monitor failed:', (error as Error)?.message);
    } finally {
      running = false;
    }
  };
  const first = setTimeout(() => { void tick(); }, 15_000);
  const timer = setInterval(() => { void tick(); }, intervalMs);
  first.unref?.();
  timer.unref?.();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
};
