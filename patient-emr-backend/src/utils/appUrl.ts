import { Request } from 'express';

const normalizeOrigin = (value: unknown): string | null => {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.origin;
  } catch {
    return null;
  }
};

const isOwnOrigin = (origin: string, req?: Request): boolean => {
  const host = req?.headers.host;
  if (!host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
};

/**
 * Public URL of the web app, used for links sent by email (invites, password reset).
 * FRONTEND_URL is canonical: the Origin header the API receives is unreliable behind
 * the dev proxy or a reverse proxy — it can be the API's own origin (e.g. :3001), which
 * produces a link that opens the API, not the app.
 */
export const publicAppUrl = (req?: Request): string => {
  const configured = (process.env.FRONTEND_URL || process.env.APP_URL || '').trim();
  if (configured) return configured.replace(/\/+$/, '');

  // Never derive the app URL from request headers in production: a forged Origin header
  // would redirect password-reset and invite links to an attacker-controlled host.
  if (process.env.NODE_ENV === 'production') {
    throw new Error('FRONTEND_URL is not configured.');
  }

  // Development without explicit config: trust the browser's Origin only if it is not the API itself.
  const origin = req?.headers.origin;
  if (origin && !isOwnOrigin(origin, req)) return origin.replace(/\/+$/, '');

  return 'http://localhost:3000';
};

/**
 * Origin of the page the admin is actually using, declared by the frontend in X-App-Origin.
 * FRONTEND_URL can be unreachable from where the app is being viewed (workspace preview,
 * dev proxy, staging host), so links an admin opens or shares from their own tab are built
 * from this first. Caller-controlled: never use it on public (unauthenticated) endpoints.
 */
export const browserAppOrigin = (req?: Request): string | null => {
  const declared = normalizeOrigin(req?.headers['x-app-origin']);
  if (!declared || isOwnOrigin(declared, req)) return null;
  return declared;
};

/** Base URL for invite links: the admin's own app origin when declared, else publicAppUrl. */
export const inviteAppUrl = (req?: Request): string => browserAppOrigin(req) || publicAppUrl(req);
