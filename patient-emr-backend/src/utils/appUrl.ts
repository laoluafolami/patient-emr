import { Request } from 'express';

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
  const configured = process.env.FRONTEND_URL || process.env.APP_URL;
  if (configured) return configured.replace(/\/+$/, '');

  // Without explicit config, trust the browser's Origin only if it is not the API itself.
  const origin = req?.headers.origin;
  if (origin && !isOwnOrigin(origin, req)) return origin.replace(/\/+$/, '');

  return 'http://localhost:3000';
};
