import { Router, Request, Response, NextFunction } from 'express';
import os from 'os';
import prisma from '../lib/prisma';
import { authenticate, adminOnly } from '../middleware/auth';
import { logActivity } from '../middleware/activityLogger';
import { ApiError } from '../middleware/errorHandler';
import { getRequestSamples, hourlySeries, recentRequestSummary } from '../middleware/metrics';

const router = Router();
router.use(authenticate, adminOnly);

const formatUptime = (seconds: number): string => {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return `${d}d ${h}h ${m}m`;
};

const formatBytes = (bytes: number): string => {
  if (bytes >= 1_073_741_824) return `${(bytes / 1_073_741_824).toFixed(2)} GB`;
  if (bytes >= 1_048_576) return `${(bytes / 1_048_576).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
};

// GET /api/system/monitor — live system health, metrics and active sessions of the caller's clinic
router.get('/monitor', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const now = new Date();
    let dbStatus: 'operational' | 'down' = 'operational';
    let dbQueryMs = 0;
    let databaseVersion = 'unknown';
    let dbStartedAt: Date | null = null;
    let dbSizeBytes = 0;

    const dbStart = process.hrtime.bigint();
    try {
      await prisma.$queryRaw`SELECT 1`;
      dbQueryMs = Number(Number(process.hrtime.bigint() - dbStart) / 1_000_000);
      const info = await prisma.$queryRaw<Array<{ version: string; started: Date; size: bigint }>>`
        SELECT version() AS version, pg_postmaster_start_time() AS started,
               pg_database_size(current_database()) AS size
      `;
      if (info[0]) {
        databaseVersion = String(info[0].version).split(' ').slice(0, 2).join(' ');
        dbStartedAt = info[0].started ? new Date(info[0].started) : null;
        dbSizeBytes = Number(info[0].size);
      }
    } catch {
      dbStatus = 'down';
    }

    const dbUptimeSeconds = dbStartedAt ? Math.max(0, (now.getTime() - dbStartedAt.getTime()) / 1000) : process.uptime();
    const processUptimeSeconds = process.uptime();
    const memory = process.memoryUsage();
    const totalMem = os.totalmem();
    const rssMb = Math.round(memory.rss / 1_048_576);
    const heapUsedMb = Math.round(memory.heapUsed / 1_048_576);

    const recent = recentRequestSummary(60 * 60 * 1000);
    const apiUptimePct = 100; // process is up if this handler is running
    const smtpConfigured = Boolean(process.env.SMTP_HOST);

    // Clinic admins only ever see sessions belonging to their own clinic (tenant boundary).
    const sessionWhere = {
      expiresAt: { gt: now },
      user: { organisationId: req.user!.organisationId },
    };
    const [sessions, activeSessionCount] = dbStatus === 'operational'
      ? await Promise.all([
          prisma.session.findMany({
            where: sessionWhere,
            orderBy: { createdAt: 'desc' },
            take: 50,
            include: { user: { select: { firstName: true, lastName: true, role: true } } },
          }),
          prisma.session.count({ where: sessionWhere }),
        ])
      : [[], 0];

    const storageLimitBytes = 1024 ** 3; // 1 GB reference quota shown as a percentage
    const storagePercent = Math.min(100, Math.round((dbSizeBytes / storageLimitBytes) * 1000) / 10);

    const services = [
      {
        key: 'api',
        name: 'API Server',
        icon: '⚡',
        status: 'operational',
        uptime: `${apiUptimePct.toFixed(2)}%`,
        responseTime: `${recent.avgMs || 0}ms`,
        detail: `${recent.count} request(s) in the last hour`,
      },
      {
        key: 'database',
        name: 'Database',
        icon: '🗄️',
        status: dbStatus,
        uptime: dbStatus === 'operational' ? formatUptime(dbUptimeSeconds) : '—',
        responseTime: dbStatus === 'operational' ? `${Math.round(dbQueryMs)}ms` : '—',
        detail: databaseVersion,
      },
      {
        key: 'email',
        name: 'Email Service',
        icon: '📧',
        status: smtpConfigured ? 'operational' : 'degraded',
        uptime: smtpConfigured ? 'Configured' : '—',
        responseTime: smtpConfigured ? 'Configured' : 'SMTP not configured',
        detail: smtpConfigured ? `SMTP host ${process.env.SMTP_HOST}` : 'Outgoing mail falls back to a dev transport',
      },
      {
        key: 'sessions',
        name: 'Session Store',
        icon: '🔐',
        status: dbStatus,
        uptime: dbStatus === 'operational' ? formatUptime(dbUptimeSeconds) : '—',
        responseTime: `${activeSessionCount} active`,
        detail: 'Database-backed JWT sessions',
      },
    ];

    res.json({
      success: true,
      data: {
        generatedAt: now.toISOString(),
        overall: services.every((s) => s.status === 'operational') ? 'operational' : 'degraded',
        services,
        metrics: {
          apiAvgMs: recent.avgMs,
          apiRequestsLastHour: recent.count,
          dbQueryMs: Math.round(dbQueryMs),
          dbStatus,
          databaseVersion,
          dbSizeBytes,
          dbSize: formatBytes(dbSizeBytes),
          storagePercent,
          memoryRssMb: rssMb,
          heapUsedMb,
          memoryTotalMb: Math.round(totalMem / 1_048_576),
          nodeVersion: process.version,
          platform: `${os.type()} ${os.release()}`,
          cpus: os.cpus().length,
          processUptimeSeconds: Math.round(processUptimeSeconds),
          processUptime: formatUptime(processUptimeSeconds),
          dbUptime: formatUptime(dbUptimeSeconds),
          activeSessions: activeSessionCount,
        },
        responseSeries: hourlySeries(now),
        sampleCount: getRequestSamples().length,
        sessions: sessions.map((s) => ({
          id: s.id,
          user: s.user ? `${s.user.firstName} ${s.user.lastName}` : 'Unknown user',
          role: s.user?.role || 'UNKNOWN',
          loginTime: s.createdAt,
          expiresAt: s.expiresAt,
          ip: s.ipAddress || '—',
        })),
      },
    });
  } catch (error) {
    next(error);
  }
});

// POST /api/system/sessions/:id/logout — clinic admin revokes an active session in their clinic
router.post('/sessions/:id/logout', async (req: Request, res: Response, next: NextFunction) => {
  try {
    // Scoped to the caller's clinic so an admin cannot revoke another clinic's session
    // (including the platform owner's) by guessing or replaying an id.
    const session = await prisma.session.findFirst({
      where: { id: req.params.id, user: { organisationId: req.user!.organisationId } },
    });
    if (!session) throw new ApiError(404, 'Session not found.');
    // deleteMany scoped to the same clinic id: no-op if it was revoked a moment ago.
    const deleted = await prisma.session.deleteMany({
      where: { id: session.id, user: { organisationId: req.user!.organisationId } },
    });
    if (deleted.count === 0) throw new ApiError(404, 'Session not found.');
    await logActivity(req.user!.userId, 'SESSION_REVOKED', 'sessions', session.id, { targetUserId: session.userId }, req);
    res.json({ success: true, message: 'Session revoked.' });
  } catch (error) {
    next(error);
  }
});

export default router;
