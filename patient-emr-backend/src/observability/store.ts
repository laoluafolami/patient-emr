import os from 'os';
import v8 from 'v8';

/**
 * Process-local observability store. It keeps rolling 24-hour request and
 * business-event aggregates in bounded memory and never records patient data.
 * Counters reset when the process restarts (single-instance App Service plan).
 */
export const SERVICE_AREAS = [
  'signup',
  'login',
  'patient_registration',
  'lab_upload',
  'paystack_webhook',
  'email',
  'background_job',
  'backup',
] as const;

export type ServiceArea = (typeof SERVICE_AREAS)[number];
export type AlertSeverity = 'critical' | 'warning' | 'info';

const MINUTE_MS = 60_000;
const DAY_MINUTES = 24 * 60;
const DURATION_BOUNDS_MS = [50, 100, 250, 500, 1_000, 2_500, 5_000, 10_000];
const HIST_SLOTS = DURATION_BOUNDS_MS.length + 1;

interface RequestBucket {
  requests: number;
  errors: number;
  clientErrors: number;
  totalMs: number;
  maxMs: number;
  hist: number[];
}

interface BusinessBucket {
  ok: number;
  fail: number;
  totalMs: number;
}

interface RouteStat {
  method: string;
  route: string;
  count: number;
  errors: number;
  totalMs: number;
  maxMs: number;
  lastAt: number;
}

const emptyRequestBucket = (): RequestBucket => ({
  requests: 0,
  errors: 0,
  clientErrors: 0,
  totalMs: 0,
  maxMs: 0,
  hist: new Array<number>(HIST_SLOTS).fill(0),
});

const requestBuckets = new Map<number, RequestBucket>();
const businessBuckets = new Map<ServiceArea, Map<number, BusinessBucket>>();
const lastBusinessFailure = new Map<ServiceArea, { at: number; code?: string }>();
const routeStats = new Map<string, RouteStat>();

let startedAt = Date.now();
let totalRequests = 0;
let totalErrors = 0;
let totalClientErrors = 0;
let totalDurationMs = 0;
let lifetimeHist = new Array<number>(HIST_SLOTS).fill(0);
let totalBusinessEvents = 0;
let totalBusinessFailures = 0;

const minuteOf = (ts: number): number => Math.floor(ts / MINUTE_MS);
const histSlot = (durationMs: number): number => {
  const index = DURATION_BOUNDS_MS.findIndex((bound) => durationMs <= bound);
  return index === -1 ? DURATION_BOUNDS_MS.length : index;
};
const addHist = (target: number[], source: number[]): void => {
  for (let i = 0; i < source.length; i += 1) target[i] += source[i];
};
const p95FromHist = (hist: number[], maxMs: number): number => {
  const total = hist.reduce((sum, n) => sum + n, 0);
  if (!total) return 0;
  const target = Math.ceil(total * 0.95);
  let seen = 0;
  for (let i = 0; i < hist.length; i += 1) {
    seen += hist[i];
    if (seen >= target) return i < DURATION_BOUNDS_MS.length ? DURATION_BOUNDS_MS[i] : Math.round(maxMs);
  }
  return Math.round(maxMs);
};

const pruneRequestBuckets = (nowMinute: number): void => {
  if (requestBuckets.size < DAY_MINUTES * 1.2) return;
  for (const key of requestBuckets.keys()) {
    if (key < nowMinute - DAY_MINUTES) requestBuckets.delete(key);
  }
};

export const recordRequest = (input: { method: string; route: string; statusCode: number; durationMs: number; at?: number }): void => {
  const at = input.at ?? Date.now();
  const minute = minuteOf(at);
  const durationMs = Math.max(0, input.durationMs);
  const isError = input.statusCode >= 500;
  const isClientError = input.statusCode >= 400 && input.statusCode < 500;

  pruneRequestBuckets(minute);
  let bucket = requestBuckets.get(minute);
  if (!bucket) {
    bucket = emptyRequestBucket();
    requestBuckets.set(minute, bucket);
  }
  bucket.requests += 1;
  if (isError) bucket.errors += 1;
  if (isClientError) bucket.clientErrors += 1;
  bucket.totalMs += durationMs;
  bucket.maxMs = Math.max(bucket.maxMs, durationMs);
  const slot = histSlot(durationMs);
  bucket.hist[slot] += 1;

  totalRequests += 1;
  if (isError) totalErrors += 1;
  if (isClientError) totalClientErrors += 1;
  totalDurationMs += durationMs;
  lifetimeHist[slot] += 1;

  const route = input.route || 'unmatched';
  const key = `${input.method.toUpperCase()} ${route}`;
  const existing = routeStats.get(key);
  if (existing) {
    existing.count += 1;
    if (isError) existing.errors += 1;
    existing.totalMs += durationMs;
    existing.maxMs = Math.max(existing.maxMs, durationMs);
    existing.lastAt = at;
  } else if (routeStats.size < 120) {
    routeStats.set(key, {
      method: input.method.toUpperCase(),
      route,
      count: 1,
      errors: isError ? 1 : 0,
      totalMs: durationMs,
      maxMs: durationMs,
      lastAt: at,
    });
  }
};

export const recordBusinessEvent = (area: ServiceArea, ok: boolean, options: { durationMs?: number; code?: string; at?: number } = {}): void => {
  const at = options.at ?? Date.now();
  const minute = minuteOf(at);
  const durationMs = Math.max(0, options.durationMs ?? 0);
  let areaMap = businessBuckets.get(area);
  if (!areaMap) {
    areaMap = new Map<number, BusinessBucket>();
    businessBuckets.set(area, areaMap);
  }
  let bucket = areaMap.get(minute);
  if (!bucket) {
    bucket = { ok: 0, fail: 0, totalMs: 0 };
    areaMap.set(minute, bucket);
  }
  if (ok) bucket.ok += 1;
  else bucket.fail += 1;
  bucket.totalMs += durationMs;
  totalBusinessEvents += 1;
  if (!ok) {
    totalBusinessFailures += 1;
    // Only bounded, developer-supplied codes are stored; callers never pass user input.
    lastBusinessFailure.set(area, { at, code: options.code?.slice(0, 40) });
  }
  if (areaMap.size > DAY_MINUTES * 1.2) {
    for (const key of areaMap.keys()) {
      if (key < minute - DAY_MINUTES) areaMap.delete(key);
    }
  }
};

export interface WindowSummary {
  requests: number;
  errors: number;
  clientErrors: number;
  errorRate: number;
  avgMs: number;
  p95Ms: number;
  maxMs: number;
}

const summarizeWindow = (windowMs: number, now: number): WindowSummary => {
  const fromMinute = minuteOf(now - windowMs);
  const toMinute = minuteOf(now);
  let requests = 0;
  let errors = 0;
  let clientErrors = 0;
  let totalMs = 0;
  let maxMs = 0;
  const hist = new Array<number>(HIST_SLOTS).fill(0);
  for (let m = fromMinute; m <= toMinute; m += 1) {
    const bucket = requestBuckets.get(m);
    if (!bucket) continue;
    requests += bucket.requests;
    errors += bucket.errors;
    clientErrors += bucket.clientErrors;
    totalMs += bucket.totalMs;
    maxMs = Math.max(maxMs, bucket.maxMs);
    addHist(hist, bucket.hist);
  }
  return {
    requests,
    errors,
    clientErrors,
    errorRate: requests ? Number(((errors / requests) * 100).toFixed(2)) : 0,
    avgMs: requests ? Number((totalMs / requests).toFixed(1)) : 0,
    p95Ms: p95FromHist(hist, maxMs),
    maxMs: Math.round(maxMs),
  };
};

export interface BusinessWindow {
  ok: number;
  fail: number;
  failRate: number;
  avgMs: number;
  lastFailureAt: string | null;
  lastFailureCode: string | null;
}

const businessWindow = (area: ServiceArea, windowMs: number, now: number): BusinessWindow => {
  const areaMap = businessBuckets.get(area);
  const fromMinute = minuteOf(now - windowMs);
  const toMinute = minuteOf(now);
  let ok = 0;
  let fail = 0;
  let totalMs = 0;
  if (areaMap) {
    for (let m = fromMinute; m <= toMinute; m += 1) {
      const bucket = areaMap.get(m);
      if (!bucket) continue;
      ok += bucket.ok;
      fail += bucket.fail;
      totalMs += bucket.totalMs;
    }
  }
  const last = lastBusinessFailure.get(area);
  const total = ok + fail;
  return {
    ok,
    fail,
    failRate: total ? Number(((fail / total) * 100).toFixed(1)) : 0,
    avgMs: total ? Number((totalMs / total).toFixed(1)) : 0,
    lastFailureAt: last ? new Date(last.at).toISOString() : null,
    lastFailureCode: last?.code ?? null,
  };
};

export interface SeriesPoint {
  time: string;
  requests: number;
  errors: number;
  clientErrors: number;
  avgMs: number;
  p95Ms: number;
  failures: number;
}

const RANGE_CONFIG: Record<string, { hours: number; bucketMinutes: number }> = {
  '1h': { hours: 1, bucketMinutes: 1 },
  '6h': { hours: 6, bucketMinutes: 5 },
  '24h': { hours: 24, bucketMinutes: 15 },
};

export const normalizeRange = (value: unknown): '1h' | '6h' | '24h' => {
  return value === '1h' || value === '6h' ? value : '24h';
};

const buildSeries = (range: '1h' | '6h' | '24h', now: number): SeriesPoint[] => {
  const config = RANGE_CONFIG[range];
  const bucketMs = config.bucketMinutes * MINUTE_MS;
  const rangeMs = config.hours * 60 * MINUTE_MS;
  const end = Math.floor(now / bucketMs) * bucketMs + bucketMs;
  const start = end - rangeMs;
  const count = Math.round(rangeMs / bucketMs);
  const points: Array<{ requests: number; errors: number; clientErrors: number; totalMs: number; maxMs: number; hist: number[]; failures: number }> =
    Array.from({ length: count }, () => ({ requests: 0, errors: 0, clientErrors: 0, totalMs: 0, maxMs: 0, hist: new Array<number>(HIST_SLOTS).fill(0), failures: 0 }));

  for (const [minute, bucket] of requestBuckets.entries()) {
    const minuteStart = minute * MINUTE_MS;
    if (minuteStart < start || minuteStart >= end) continue;
    const index = Math.min(count - 1, Math.max(0, Math.floor((minuteStart - start) / bucketMs)));
    const point = points[index];
    point.requests += bucket.requests;
    point.errors += bucket.errors;
    point.clientErrors += bucket.clientErrors;
    point.totalMs += bucket.totalMs;
    point.maxMs = Math.max(point.maxMs, bucket.maxMs);
    addHist(point.hist, bucket.hist);
  }
  for (const areaMap of businessBuckets.values()) {
    for (const [minute, bucket] of areaMap.entries()) {
      const minuteStart = minute * MINUTE_MS;
      if (minuteStart < start || minuteStart >= end) continue;
      const index = Math.min(count - 1, Math.max(0, Math.floor((minuteStart - start) / bucketMs)));
      points[index].failures += bucket.fail;
    }
  }

  return points.map((point, index) => ({
    time: new Date(start + index * bucketMs).toISOString(),
    requests: point.requests,
    errors: point.errors,
    clientErrors: point.clientErrors,
    avgMs: point.requests ? Number((point.totalMs / point.requests).toFixed(1)) : 0,
    p95Ms: p95FromHist(point.hist, point.maxMs),
    failures: point.failures,
  }));
};

export const measureEventLoopLag = (): Promise<number> =>
  new Promise((resolve) => {
    const started = process.hrtime.bigint();
    setImmediate(() => resolve(Number(process.hrtime.bigint() - started) / 1_000_000));
  });

export interface ObservabilitySnapshot {
  generatedAt: string;
  range: '1h' | '6h' | '24h';
  series: SeriesPoint[];
  summary: { last5m: WindowSummary; last1h: WindowSummary; last24h: WindowSummary };
  requestsSinceStart: { total: number; errors: number; clientErrors: number; avgMs: number };
  business: Record<ServiceArea, { last15m: BusinessWindow; last1h: BusinessWindow }>;
  routes: Array<{ method: string; route: string; count: number; errors: number; avgMs: number; maxMs: number; lastAt: string }>;
  system: {
    startedAt: string;
    uptimeSeconds: number;
    nodeVersion: string;
    environment: string;
    platform: string;
    cpus: number;
    memory: {
      rssMb: number;
      heapUsedMb: number;
      heapTotalMb: number;
      heapLimitMb: number;
      systemTotalMb: number;
      systemUsedPct: number;
      heapUsedPct: number;
    };
    eventLoopLagMs: number;
  };
  lifetime: { businessEvents: number; businessFailures: number };
}

export const getObservabilitySnapshot = (rangeInput: unknown, eventLoopLagMs: number, now = Date.now()): ObservabilitySnapshot => {
  const range = normalizeRange(rangeInput);
  const business = {} as Record<ServiceArea, { last15m: BusinessWindow; last1h: BusinessWindow }>;
  for (const area of SERVICE_AREAS) {
    business[area] = {
      last15m: businessWindow(area, 15 * MINUTE_MS, now),
      last1h: businessWindow(area, 60 * MINUTE_MS, now),
    };
  }
  const memory = process.memoryUsage();
  const heapStats = v8.getHeapStatistics();
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const routes = Array.from(routeStats.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 12)
    .map((r) => ({
      method: r.method,
      route: r.route,
      count: r.count,
      errors: r.errors,
      avgMs: Number((r.totalMs / r.count).toFixed(1)),
      maxMs: Math.round(r.maxMs),
      lastAt: new Date(r.lastAt).toISOString(),
    }));

  return {
    generatedAt: new Date(now).toISOString(),
    range,
    series: buildSeries(range, now),
    summary: {
      last5m: summarizeWindow(5 * MINUTE_MS, now),
      last1h: summarizeWindow(60 * MINUTE_MS, now),
      last24h: summarizeWindow(24 * 60 * MINUTE_MS, now),
    },
    requestsSinceStart: {
      total: totalRequests,
      errors: totalErrors,
      clientErrors: totalClientErrors,
      avgMs: totalRequests ? Number((totalDurationMs / totalRequests).toFixed(1)) : 0,
    },
    business,
    routes,
    system: {
      startedAt: new Date(startedAt).toISOString(),
      uptimeSeconds: Math.round((now - startedAt) / 1000),
      nodeVersion: process.version,
      environment: process.env.NODE_ENV || 'development',
      platform: `${os.type()} ${os.release()}`,
      cpus: os.cpus().length,
      memory: {
        rssMb: Math.round(memory.rss / 1_048_576),
        heapUsedMb: Math.round(memory.heapUsed / 1_048_576),
        heapTotalMb: Math.round(memory.heapTotal / 1_048_576),
        heapLimitMb: Math.round(heapStats.heap_size_limit / 1_048_576),
        systemTotalMb: Math.round(totalMem / 1_048_576),
        systemUsedPct: totalMem ? Number((((totalMem - freeMem) / totalMem) * 100).toFixed(1)) : 0,
        heapUsedPct: heapStats.heap_size_limit ? Number(((memory.heapUsed / heapStats.heap_size_limit) * 100).toFixed(1)) : 0,
      },
      eventLoopLagMs: Number(eventLoopLagMs.toFixed(2)),
    },
    lifetime: { businessEvents: totalBusinessEvents, businessFailures: totalBusinessFailures },
  };
};

/** Prometheus text exposition, process-lifetime counters plus rolling business failure gauges. */
export const renderPrometheusMetrics = (now = Date.now(), eventLoopLagMs = 0): string => {
  const lines: string[] = [];
  const add = (line: string) => lines.push(line);
  const summary = summarizeWindow(60 * MINUTE_MS, now);
  const memory = process.memoryUsage();

  add('# HELP medicore_http_requests_total Total HTTP requests recorded since process start.');
  add('# TYPE medicore_http_requests_total counter');
  add(`medicore_http_requests_total ${totalRequests}`);
  add('# HELP medicore_http_errors_total Total 5xx responses recorded since process start.');
  add('# TYPE medicore_http_errors_total counter');
  add(`medicore_http_errors_total ${totalErrors}`);
  add('# HELP medicore_http_client_errors_total Total 4xx responses recorded since process start.');
  add('# TYPE medicore_http_client_errors_total counter');
  add(`medicore_http_client_errors_total ${totalClientErrors}`);
  add('# HELP medicore_http_request_duration_seconds HTTP request duration histogram since process start.');
  add('# TYPE medicore_http_request_duration_seconds histogram');
  let cumulative = 0;
  DURATION_BOUNDS_MS.forEach((boundMs, index) => {
    cumulative += lifetimeHist[index];
    add(`medicore_http_request_duration_seconds_bucket{le="${boundMs / 1000}"} ${cumulative}`);
  });
  cumulative += lifetimeHist[DURATION_BOUNDS_MS.length];
  add(`medicore_http_request_duration_seconds_bucket{le="+Inf"} ${cumulative}`);
  add(`medicore_http_request_duration_seconds_sum ${(totalDurationMs / 1000).toFixed(3)}`);
  add(`medicore_http_request_duration_seconds_count ${totalRequests}`);
  add('# HELP medicore_http_avg_duration_ms Average HTTP duration over the last hour.');
  add('# TYPE medicore_http_avg_duration_ms gauge');
  add(`medicore_http_avg_duration_ms ${summary.avgMs}`);
  add('# HELP medicore_http_p95_duration_ms Approximate p95 HTTP duration over the last hour.');
  add('# TYPE medicore_http_p95_duration_ms gauge');
  add(`medicore_http_p95_duration_ms ${summary.p95Ms}`);

  add('# HELP medicore_business_events_total Business outcomes recorded since process start.');
  add('# TYPE medicore_business_events_total counter');
  add(`medicore_business_events_total ${totalBusinessEvents}`);
  add('# HELP medicore_business_failures_total Failed business outcomes recorded since process start.');
  add('# TYPE medicore_business_failures_total counter');
  add(`medicore_business_failures_total ${totalBusinessFailures}`);
  add('# HELP medicore_business_failures_last_15m Failed business outcomes in the last 15 minutes.');
  add('# TYPE medicore_business_failures_last_15m gauge');
  for (const area of SERVICE_AREAS) {
    const win = businessWindow(area, 15 * MINUTE_MS, now);
    add(`medicore_business_failures_last_15m{area="${area}"} ${win.fail}`);
  }
  add('# HELP medicore_business_events_last_15m Business outcomes in the last 15 minutes by area and result.');
  add('# TYPE medicore_business_events_last_15m gauge');
  for (const area of SERVICE_AREAS) {
    const win = businessWindow(area, 15 * MINUTE_MS, now);
    add(`medicore_business_events_last_15m{area="${area}",result="ok"} ${win.ok}`);
    add(`medicore_business_events_last_15m{area="${area}",result="fail"} ${win.fail}`);
  }

  add('# HELP medicore_process_resident_memory_bytes Resident memory size in bytes.');
  add('# TYPE medicore_process_resident_memory_bytes gauge');
  add(`medicore_process_resident_memory_bytes ${memory.rss}`);
  add('# HELP medicore_process_heap_used_bytes JavaScript heap used in bytes.');
  add('# TYPE medicore_process_heap_used_bytes gauge');
  add(`medicore_process_heap_used_bytes ${memory.heapUsed}`);
  add('# HELP medicore_process_uptime_seconds Process uptime in seconds.');
  add('# TYPE medicore_process_uptime_seconds gauge');
  add(`medicore_process_uptime_seconds ${((now - startedAt) / 1000).toFixed(1)}`);
  add('# HELP medicore_event_loop_lag_ms Event loop lag measured while serving this scrape.');
  add('# TYPE medicore_event_loop_lag_ms gauge');
  add(`medicore_event_loop_lag_ms ${Number(eventLoopLagMs.toFixed(2))}`);

  add('# HELP medicore_route_requests_total Requests per route since process start.');
  add('# TYPE medicore_route_requests_total counter');
  for (const stat of routeStats.values()) {
    const label = `${stat.method} ${stat.route}`.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
    add(`medicore_route_requests_total{route="${label}"} ${stat.count}`);
    add(`medicore_route_errors_total{route="${label}"} ${stat.errors}`);
  }
  add('# HELP medicore_route_errors_total 5xx responses per route since process start.');
  add('# TYPE medicore_route_errors_total counter');

  return `${lines.join('\n')}\n`;
};

/** Test hook: clear all rolling aggregates and lifetime counters. */
export const resetObservabilityStore = (): void => {
  requestBuckets.clear();
  businessBuckets.clear();
  lastBusinessFailure.clear();
  routeStats.clear();
  startedAt = Date.now();
  totalRequests = 0;
  totalErrors = 0;
  totalClientErrors = 0;
  totalDurationMs = 0;
  lifetimeHist = new Array<number>(HIST_SLOTS).fill(0);
  totalBusinessEvents = 0;
  totalBusinessFailures = 0;
};
