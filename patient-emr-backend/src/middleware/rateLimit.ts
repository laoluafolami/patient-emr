import { Request, Response, NextFunction } from 'express';

export interface RateLimitOptions {
  /** Bucket namespace so unrelated routes never share a counter. */
  name: string;
  windowMs: number;
  /** Requests allowed per window. A function is read per request (e.g. env-configurable limits). */
  max: number | (() => number);
  /** Keys this request counts against; each key gets its own counter. Unknown keys are skipped. */
  keys: (req: Request) => Array<string | undefined | null>;
  /**
   * Responses with a status below this value refund the hit. Used for sign-in so only failed
   * attempts count toward the limit and normal successful logins never lock anyone out.
   */
  refundStatusBelow?: number;
  message?: string;
}

interface Bucket {
  count: number;
  resetAt: number;
}

const MAX_BUCKETS = 20_000;
const store = new Map<string, Bucket>();

const prune = (now: number): void => {
  for (const [key, bucket] of store) {
    if (bucket.resetAt <= now) store.delete(key);
  }
};

const normalizeKeys = (keys: Array<string | undefined | null>): string[] =>
  keys
    .map((key) => (typeof key === 'string' ? key.trim().toLowerCase() : ''))
    .filter((key): key is string => key.length > 0);

/** Test helper: forget every counter. */
export const resetRateLimits = (): void => {
  store.clear();
};

/**
 * Small fixed-window in-memory limiter for brute-force and abuse protection on auth routes.
 * Keyed by client IP and/or account identifier; for multi-instance deployments the key can be
 * IP-based only, which still bounds attempts from a single source behind the load balancer.
 */
export const rateLimit = (options: RateLimitOptions) => {
  const { name, windowMs, max, keys, refundStatusBelow, message } = options;
  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const limit = typeof max === 'function' ? max() : max;
    if (store.size >= MAX_BUCKETS) prune(now);

    const requestKeys = normalizeKeys(keys(req)).map((key) => `${name}:${key}`);
    if (requestKeys.length === 0) {
      next();
      return;
    }

    const buckets: Array<{ key: string; bucket: Bucket }> = [];
    let retryAfterSeconds = 0;
    let limited = false;

    for (const key of requestKeys) {
      let bucket = store.get(key);
      if (!bucket || bucket.resetAt <= now) {
        bucket = { count: 0, resetAt: now + windowMs };
        store.set(key, bucket);
      }
      buckets.push({ key, bucket });
      if (bucket.count >= limit) {
        limited = true;
        retryAfterSeconds = Math.max(retryAfterSeconds, Math.ceil((bucket.resetAt - now) / 1000));
      }
    }

    if (limited) {
      res.setHeader('Retry-After', String(Math.max(1, retryAfterSeconds)));
      res.status(429).json({
        success: false,
        message: message || 'Too many requests. Please wait a few minutes and try again.',
      });
      return;
    }

    for (const { bucket } of buckets) bucket.count += 1;

    if (refundStatusBelow !== undefined) {
      res.on('finish', () => {
        if (res.statusCode >= refundStatusBelow) return;
        const finishedAt = Date.now();
        for (const { key, bucket } of buckets) {
          const current = store.get(key);
          if (current === bucket && current.resetAt > finishedAt && current.count > 0) {
            current.count -= 1;
          }
        }
      });
    }

    next();
  };
};
