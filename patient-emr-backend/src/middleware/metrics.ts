import { Request, Response, NextFunction } from 'express';

export interface RequestSample {
  timestamp: number;
  durationMs: number;
}

const MAX_SAMPLES = 5000;
const samples: RequestSample[] = [];

/** Records API response durations in memory for the System Monitor. */
export const metricsMiddleware = (_req: Request, res: Response, next: NextFunction): void => {
  const startedAt = process.hrtime.bigint();
  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    samples.push({ timestamp: Date.now(), durationMs });
    if (samples.length > MAX_SAMPLES) samples.splice(0, samples.length - MAX_SAMPLES);
  });
  next();
};

export const getRequestSamples = (): RequestSample[] => samples;

/** Average + count of requests that finished within the last `windowMs`. */
export const recentRequestSummary = (windowMs: number): { avgMs: number; count: number } => {
  const cutoff = Date.now() - windowMs;
  let total = 0;
  let count = 0;
  for (const s of samples) {
    if (s.timestamp >= cutoff) {
      total += s.durationMs;
      count += 1;
    }
  }
  return { avgMs: count ? Number((total / count).toFixed(1)) : 0, count };
};

/** Hourly averages over the last 24 hours (oldest first, 24 buckets). */
export const hourlySeries = (now = new Date()): Array<{ hour: string; avgMs: number; count: number }> => {
  const buckets: Array<{ total: number; count: number }> = Array.from({ length: 24 }, () => ({ total: 0, count: 0 }));
  const start = new Date(now);
  start.setMinutes(0, 0, 0);
  start.setHours(start.getHours() - 23);
  const startMs = start.getTime();

  for (const s of samples) {
    if (s.timestamp < startMs || s.timestamp > now.getTime()) continue;
    const idx = Math.min(23, Math.floor((s.timestamp - startMs) / 3_600_000));
    buckets[idx].total += s.durationMs;
    buckets[idx].count += 1;
  }

  return buckets.map((b, i) => ({
    hour: new Date(startMs + i * 3_600_000).toISOString(),
    avgMs: b.count ? Number((b.total / b.count).toFixed(1)) : 0,
    count: b.count,
  }));
};
