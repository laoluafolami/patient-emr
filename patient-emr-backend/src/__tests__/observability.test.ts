import express from 'express';
import request from 'supertest';
import { observabilityMiddleware, businessOutcome } from '../observability/middleware';
import observabilityRoutes from '../routes/observability';
import {
  getObservabilitySnapshot,
  recordBusinessEvent,
  recordRequest,
  renderPrometheusMetrics,
  resetObservabilityStore,
} from '../observability/store';
import { evaluateAlerts, getBackupStatus, resetAlertState } from '../observability/alerts';

const buildApp = () => {
  const app = express();
  app.use(observabilityMiddleware);
  app.use(express.json());
  app.use(observabilityRoutes);
  app.get('/api/items/:id', (req, res) => {
    res.json({ id: req.params.id });
  });
  app.post('/api/register', businessOutcome('patient_registration'), (req, res) => {
    res.status(req.body?.fail ? 500 : 201).json({ ok: !req.body?.fail });
  });
  app.post('/api/webhook', businessOutcome('paystack_webhook', { onlyServerErrors: true }), (req, res) => {
    res.status(req.body?.status || 400).json({});
  });
  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });
  return app;
};

describe('Observability backend', () => {
  const savedEnv = {
    NODE_ENV: process.env.NODE_ENV,
    METRICS_TOKEN: process.env.METRICS_TOKEN,
    BACKUP_LAST_SUCCESS_AT: process.env.BACKUP_LAST_SUCCESS_AT,
    BACKUP_MAX_AGE_HOURS: process.env.BACKUP_MAX_AGE_HOURS,
  };

  beforeEach(() => {
    resetObservabilityStore();
    resetAlertState();
  });

  afterAll(() => {
    Object.entries(savedEnv).forEach(([key, value]) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
  });

  it('adds a correlation id, echoes a valid one, and skips probe paths from request metrics', async () => {
    const app = buildApp();
    const generated = await request(app).get('/api/items/abc123');
    expect(generated.headers['x-request-id']).toMatch(/^[A-Za-z0-9._-]{8,64}$/);

    const echoed = await request(app).get('/api/items/xyz987').set('X-Request-Id', 'trace-12345678');
    expect(echoed.headers['x-request-id']).toBe('trace-12345678');

    const rejected = await request(app).get('/api/items/xyz987').set('X-Request-Id', 'bad id!');
    expect(rejected.headers['x-request-id']).not.toBe('bad id!');

    await request(app).get('/health');
    const snapshot = getObservabilitySnapshot('1h', 0);
    expect(snapshot.summary.last5m.requests).toBe(3);
    expect(snapshot.routes.some((r) => r.route === '/api/items/:id')).toBe(true);
    expect(snapshot.routes.some((r) => r.route.includes('abc123'))).toBe(false);
  });

  it('records business successes and failures, including server-only webhook failures', async () => {
    const app = buildApp();
    await request(app).post('/api/register').send({});
    await request(app).post('/api/register').send({ fail: true });
    await request(app).post('/api/webhook').send({ status: 400 });
    await request(app).post('/api/webhook').send({ status: 503 });

    const snapshot = getObservabilitySnapshot('1h', 0);
    expect(snapshot.business.patient_registration.last15m).toMatchObject({ ok: 1, fail: 1 });
    expect(snapshot.business.patient_registration.last15m.lastFailureCode).toBe('http_500');
    expect(snapshot.business.paystack_webhook.last15m).toMatchObject({ ok: 1, fail: 1 });
  });

  it('renders Prometheus text with aggregate metrics and no raw URL values', async () => {
    const app = buildApp();
    await request(app).get('/api/items/secret-patient-identifier');
    const text = renderPrometheusMetrics(Date.now(), 0);
    expect(text).toContain('# HELP medicore_http_requests_total');
    expect(text).toContain('route="GET /api/items/:id"');
    expect(text).not.toContain('secret-patient-identifier');
    expect(text).toContain('medicore_business_events_total');
  });

  it('gates /metrics by METRICS_TOKEN in production', async () => {
    const app = buildApp();
    process.env.NODE_ENV = 'production';
    delete process.env.METRICS_TOKEN;
    expect((await request(app).get('/metrics')).status).toBe(404);

    process.env.METRICS_TOKEN = 'test-metrics-token-value';
    expect((await request(app).get('/metrics')).status).toBe(401);
    expect((await request(app).get('/metrics').set('Authorization', 'Bearer wrong-token')).status).toBe(401);
    const ok = await request(app).get('/metrics').set('Authorization', 'Bearer test-metrics-token-value');
    expect(ok.status).toBe(200);
    expect(ok.headers['content-type']).toContain('text/plain');

    process.env.NODE_ENV = 'test';
    delete process.env.METRICS_TOKEN;
    expect((await request(app).get('/metrics')).status).toBe(200);
  });

  it('evaluates database, clinic flow and backup alerts with suggested actions', () => {
    for (let i = 0; i < 5; i += 1) {
      recordRequest({ method: 'POST', route: '/api/visits/patients', statusCode: i < 3 ? 500 : 201, durationMs: 120 });
    }
    recordBusinessEvent('patient_registration', false, { durationMs: 120, code: 'http_500' });
    recordBusinessEvent('patient_registration', false, { durationMs: 130, code: 'http_500' });
    const snapshot = getObservabilitySnapshot('1h', 0);
    const alerts = evaluateAlerts(
      snapshot,
      { ok: false, latencyMs: 4000, checkedAt: new Date().toISOString(), errorCode: 'ETIMEDOUT' },
      { configured: true, lastSuccessAt: new Date(Date.now() - 40 * 3_600_000).toISOString(), ageHours: 40, maxAgeHours: 26, stale: true },
    );
    const ids = alerts.map((a) => a.id);
    expect(ids).toContain('db_unavailable');
    expect(ids).toContain('http_error_rate');
    expect(ids).toContain('patient_registration_failures');
    expect(ids).toContain('backup_stale');
    expect(alerts[0].severity).toBe('critical');
    alerts.forEach((a) => expect(a.suggestedAction.length).toBeGreaterThan(10));
  });

  it('reports backup heartbeat staleness safely for missing and malformed values', () => {
    delete process.env.BACKUP_LAST_SUCCESS_AT;
    expect(getBackupStatus().configured).toBe(false);

    process.env.BACKUP_LAST_SUCCESS_AT = 'not-a-date';
    expect(getBackupStatus().configured).toBe(false);

    process.env.BACKUP_LAST_SUCCESS_AT = new Date(Date.now() - 2 * 3_600_000).toISOString();
    process.env.BACKUP_MAX_AGE_HOURS = '26';
    const fresh = getBackupStatus();
    expect(fresh.configured).toBe(true);
    expect(fresh.stale).toBe(false);
  });

  it('prefers the latest successful database backup run over the environment fallback', () => {
    const now = Date.now();
    process.env.BACKUP_MAX_AGE_HOURS = '26';
    process.env.BACKUP_LAST_SUCCESS_AT = new Date(now - 48 * 3_600_000).toISOString();

    const recorded = new Date(now - 3 * 3_600_000);
    const fresh = getBackupStatus(now, recorded);
    expect(fresh.configured).toBe(true);
    expect(fresh.stale).toBe(false);
    expect(fresh.lastSuccessAt).toBe(recorded.toISOString());

    const overdue = getBackupStatus(now, new Date(now - 30 * 3_600_000));
    expect(overdue.configured).toBe(true);
    expect(overdue.stale).toBe(true);
  });
});
