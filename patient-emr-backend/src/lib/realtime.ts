import { Response } from 'express';
import { randomUUID } from 'crypto';

interface Subscriber {
  id: string;
  userId: string;
  res: Response;
  heartbeat: NodeJS.Timeout;
}

// One process-wide registry of open Server-Sent Events connections, keyed by connection id.
// A user may have several tabs/devices open at once, so events fan out to every matching entry.
const subscribers = new Map<string, Subscriber>();

const HEARTBEAT_MS = 25_000;

const write = (res: Response, chunk: string): void => {
  try {
    res.write(chunk);
  } catch {
    // The socket closed between the check and the write; the close handler cleans up.
  }
};

export const subscribe = (userId: string, res: Response): string => {
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  // Tell reverse proxies not to buffer the stream.
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  res.write('retry: 5000\n\n');

  const id = randomUUID();
  const heartbeat = setInterval(() => write(res, `: ping ${Date.now()}\n\n`), HEARTBEAT_MS);
  heartbeat.unref?.();

  subscribers.set(id, { id, userId, res, heartbeat });

  const cleanup = (): void => {
    const sub = subscribers.get(id);
    if (!sub) return;
    clearInterval(sub.heartbeat);
    subscribers.delete(id);
  };
  res.on('close', cleanup);
  res.on('error', cleanup);

  return id;
};

export const emitToUser = (userId: string, event: string, data: unknown): number => {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  let delivered = 0;
  for (const sub of subscribers.values()) {
    if (sub.userId === userId) {
      write(sub.res, payload);
      delivered += 1;
    }
  }
  return delivered;
};

export const isUserOnline = (userId: string): boolean => {
  for (const sub of subscribers.values()) {
    if (sub.userId === userId) return true;
  }
  return false;
};

export const subscriberCount = (userId?: string): number => {
  if (!userId) return subscribers.size;
  let count = 0;
  for (const sub of subscribers.values()) {
    if (sub.userId === userId) count += 1;
  }
  return count;
};

/** Closes every open stream (used on server shutdown and between test suites). */
export const closeAllStreams = (): void => {
  for (const sub of subscribers.values()) {
    clearInterval(sub.heartbeat);
    try {
      sub.res.end();
    } catch {
      // already closed
    }
  }
  subscribers.clear();
};
