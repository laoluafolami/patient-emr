import crypto from 'crypto';

/**
 * Short-lived, scoped tickets for opening the Server-Sent Events stream.
 *
 * EventSource cannot send an Authorization header, and putting the long-lived session JWT in
 * a query string leaks it into access logs, proxy logs and browser history. Instead the SPA
 * exchanges its session (via a normal authenticated POST) for a ticket that only works for the
 * notification stream, is useless as an API credential, and expires after a couple of minutes.
 */
export const STREAM_TICKET_TTL_MS = 2 * 60 * 1000;
const MAX_TICKETS = 10_000;

interface StreamTicket {
  sessionId: string;
  userId: string;
  expiresAt: number;
}

const tickets = new Map<string, StreamTicket>();

const pruneExpired = (now: number): void => {
  for (const [key, ticket] of tickets) {
    if (ticket.expiresAt <= now) tickets.delete(key);
  }
};

export const issueStreamTicket = (
  sessionId: string,
  userId: string,
  now: number = Date.now()
): { ticket: string; expiresInSeconds: number } => {
  if (tickets.size >= MAX_TICKETS) {
    pruneExpired(now);
    if (tickets.size >= MAX_TICKETS) {
      const oldest = tickets.keys().next().value;
      if (oldest) tickets.delete(oldest);
    }
  }
  const ticket = crypto.randomBytes(32).toString('base64url');
  tickets.set(ticket, { sessionId, userId, expiresAt: now + STREAM_TICKET_TTL_MS });
  return { ticket, expiresInSeconds: Math.floor(STREAM_TICKET_TTL_MS / 1000) };
};

/** Resolves a ticket while it is valid. Tickets stay reusable until expiry so several tabs can connect. */
export const resolveStreamTicket = (
  ticket: string,
  now: number = Date.now()
): { sessionId: string; userId: string } | null => {
  if (typeof ticket !== 'string' || !ticket) return null;
  const entry = tickets.get(ticket);
  if (!entry) return null;
  if (entry.expiresAt <= now) {
    tickets.delete(ticket);
    return null;
  }
  return { sessionId: entry.sessionId, userId: entry.userId };
};

export const clearStreamTickets = (): void => {
  tickets.clear();
};
