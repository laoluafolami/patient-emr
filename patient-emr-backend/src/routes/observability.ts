import { Router, Request, Response } from 'express';
import { checkReadiness } from '../observability/monitor';
import { measureEventLoopLag, renderPrometheusMetrics } from '../observability/store';
import { metricsAuth } from '../observability/middleware';

const router = Router();

// Liveness: the process is up and able to answer HTTP. Deliberately does not touch the database.
router.get('/health/live', (_req: Request, res: Response) => {
  res.status(200).json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    environment: process.env.NODE_ENV || 'development',
  });
});

// Readiness: database reachable and required configuration present; 503 lets Azure Monitor alert on it.
router.get('/health/ready', async (_req: Request, res: Response) => {
  try {
    const result = await checkReadiness();
    res.status(result.ready ? 200 : 503).json(result);
  } catch (error) {
    res.status(503).json({
      ready: false,
      status: 'degraded',
      timestamp: new Date().toISOString(),
      error: error instanceof Error ? error.name : 'ReadinessCheckFailed',
    });
  }
});

// Prometheus-compatible scrape endpoint, gated by METRICS_TOKEN in production.
router.get('/metrics', metricsAuth, async (_req: Request, res: Response) => {
  const lag = await measureEventLoopLag();
  res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).send(renderPrometheusMetrics(Date.now(), lag));
});

export default router;
