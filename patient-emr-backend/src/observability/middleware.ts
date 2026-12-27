import crypto from 'crypto';
import { NextFunction, Request, Response } from 'express';
import { recordBusinessEvent, recordRequest, ServiceArea } from './store';

type RequestWithId = Request & { requestId?: string };

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{8,64}$/;

const normalisePath = (originalUrl: string): string => {
  const path = originalUrl.split('?')[0];
  return path
    .replace(/\/[0-9a-fA-F]{24,}(?=\/|$)/g, '/:id')
    .replace(/\/[A-Za-z0-9_-]{16,}(?=\/|$)/g, '/:id')
    .replace(/\/\d+(?=\/|$)/g, '/:id')
    .slice(0, 120);
};

/**
 * Assigns a correlation ID, records request count/latency on completion, and
 * leaves health probes and metric scrapes out of the application metrics.
 */
export const observabilityMiddleware = (req: Request, res: Response, next: NextFunction): void => {
  const incoming = req.headers['x-request-id'];
  const requestId = typeof incoming === 'string' && REQUEST_ID_PATTERN.test(incoming) ? incoming : crypto.randomUUID();
  (req as RequestWithId).requestId = requestId;
  res.setHeader('X-Request-Id', requestId);

  const path = req.originalUrl.split('?')[0];
  if (path === '/health' || path.startsWith('/health/') || path === '/metrics') {
    next();
    return;
  }

  const started = process.hrtime.bigint();
  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - started) / 1_000_000;
    // Prefer Express's matched route pattern (e.g. /api/patients/:id) so identifiers never become labels.
    const matchedPath = (req as Request & { route?: { path?: string } }).route?.path;
    const base = req.baseUrl || '';
    const route = matchedPath
      ? `${base}${matchedPath === '/' ? '' : matchedPath}` || '/'
      : normalisePath(req.originalUrl);
    recordRequest({
      method: req.method,
      route,
      statusCode: res.statusCode,
      durationMs,
    });
  });
  next();
};

/** Counts an endpoint's outcomes for the business-health panel, including 4xx failures. */
export const businessOutcome = (area: ServiceArea, options: { onlyServerErrors?: boolean } = {}) => (req: Request, res: Response, next: NextFunction): void => {
  const started = process.hrtime.bigint();
  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - started) / 1_000_000;
    const ok = options.onlyServerErrors ? res.statusCode < 500 : res.statusCode < 400;
    recordBusinessEvent(area, ok, {
      durationMs,
      code: !ok ? `http_${res.statusCode}` : undefined,
    });
  });
  next();
};

const digest = (value: string): Buffer => crypto.createHash('sha256').update(value).digest();

/** Bearer-token gate for /metrics. Without a configured token the endpoint is development-only. */
export const metricsAuth = (req: Request, res: Response, next: NextFunction): void => {
  const configured = process.env.METRICS_TOKEN;
  if (!configured) {
    if (process.env.NODE_ENV === 'production') {
      res.status(404).json({ success: false, message: 'Not found.' });
      return;
    }
    next();
    return;
  }
  const header = req.headers.authorization;
  const supplied = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!supplied || !crypto.timingSafeEqual(digest(supplied), digest(configured))) {
    res.status(401).json({ success: false, message: 'Metrics authentication required.' });
    return;
  }
  next();
};
