import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useNavigate } from 'react-router-dom';
import { useAuth } from './AuthContext';
import { AppNotification, notificationService } from '../services/emrService';

const TOKEN_KEY = process.env.REACT_APP_JWT_STORAGE_KEY || 'emr_auth_token';
const API_BASE_URL = process.env.REACT_APP_API_URL || '/api';
const TOAST_MS = 6000;
const POLL_MS = 60000;

/** Window event other pages (inbox, queue, lab…) can listen to for live updates. */
export const REALTIME_EVENT = 'emr:realtime';
export type RealtimeDetail =
  | { type: 'notification'; notification: AppNotification }
  | { type: 'message'; message: unknown }
  | { type: 'messages-read'; ids: string[]; all: boolean }
  | { type: 'refresh' };

export const emitRealtime = (detail: RealtimeDetail) => {
  window.dispatchEvent(new CustomEvent(REALTIME_EVENT, { detail }));
};

interface NotificationContextValue {
  notifications: AppNotification[];
  unreadCount: number;
  loading: boolean;
  connected: boolean;
  refresh: () => Promise<void>;
  markRead: (id: string) => Promise<void>;
  markAllRead: () => Promise<void>;
  dismiss: (id: string) => Promise<void>;
}

const NotificationContext = createContext<NotificationContextValue | null>(null);

export const useNotifications = (): NotificationContextValue => {
  const ctx = useContext(NotificationContext);
  if (!ctx) throw new Error('useNotifications must be used within NotificationProvider');
  return ctx;
};

/** Fly-in toast for the newest live notification. */
const LiveToast: React.FC<{ item: AppNotification; onOpen: () => void; onClose: () => void }> = ({ item, onOpen, onClose }) => (
  <motion.div
    initial={{ opacity: 0, x: 64, scale: 0.92 }}
    animate={{ opacity: 1, x: 0, scale: 1 }}
    exit={{ opacity: 0, x: 48, scale: 0.95 }}
    transition={{ type: 'spring', stiffness: 380, damping: 30 }}
    className="fixed bottom-5 right-5 z-[90] w-[min(22rem,calc(100vw-2.5rem))]"
  >
    <motion.div
      role="status"
      onClick={onOpen}
      whileHover={{ y: -2 }}
      className="group relative flex items-start gap-3 p-4 rounded-2xl bg-white/95 dark:bg-neutral-900/95 backdrop-blur-xl border border-neutral-100 dark:border-neutral-800 shadow-elevation-4 cursor-pointer overflow-hidden"
    >
      {/* Progress bar showing how long the toast stays up */}
      <motion.span
        initial={{ scaleX: 1 }}
        animate={{ scaleX: 0 }}
        transition={{ duration: 6, ease: 'linear' }}
        className="absolute bottom-0 left-0 right-0 h-0.5 bg-gradient-to-r from-primary-500 to-accent-400 origin-left"
      />
      <span className="absolute left-0 top-3 bottom-3 w-1 rounded-full bg-gradient-to-b from-primary-500 to-accent-400" />
      <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-primary-500 to-accent-400 flex items-center justify-center text-white flex-shrink-0">
        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
        </svg>
      </span>
      <div className="flex-1 min-w-0">
        <p className="text-[11px] font-bold uppercase tracking-wider text-primary-600 dark:text-primary-400">New notification</p>
        <p className="text-sm font-semibold text-neutral-900 dark:text-white truncate">{item.title}</p>
        <p className="text-xs text-neutral-600 dark:text-neutral-400 line-clamp-2 leading-relaxed">{item.body}</p>
      </div>
      <button
        type="button"
        aria-label="Dismiss notification popup"
        onClick={(e) => { e.stopPropagation(); onClose(); }}
        className="w-6 h-6 rounded-lg flex items-center justify-center text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
      >
        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
      </button>
    </motion.div>
  </motion.div>
);

export const NotificationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [connected, setConnected] = useState(false);
  const [toast, setToast] = useState<AppNotification | null>(null);
  const toastTimer = useRef<number | null>(null);

  const refresh = useCallback(async () => {
    if (!localStorage.getItem(TOKEN_KEY)) return;
    try {
      const data = await notificationService.list({ limit: 50 });
      setNotifications(data.notifications);
      setUnreadCount(data.unreadCount);
    } catch {
      /* transient — the next poll or stream event will resync */
    } finally {
      setLoading(false);
    }
  }, []);

  // Reset and load whenever the signed-in account changes.
  useEffect(() => {
    if (!user) {
      setNotifications([]);
      setUnreadCount(0);
      setToast(null);
      setConnected(false);
      return;
    }
    setLoading(true);
    refresh();
  }, [user?.id, refresh]);

  // Live stream (SSE). EventSource reconnects on its own; if it keeps failing the 60 s poll keeps the bell honest.
  useEffect(() => {
    if (!user) return;
    const token = localStorage.getItem(TOKEN_KEY);
    if (!token || typeof EventSource === 'undefined') return;

    let source: EventSource | null = null;
    let closed = false;
    let failures = 0;
    let retryTimer: number | null = null;
    let connecting = false;

    const parse = (e: Event): unknown => {
      try { return JSON.parse((e as MessageEvent).data); } catch { return null; }
    };

    const scheduleRetry = (delayMs: number) => {
      if (closed) return;
      if (retryTimer) window.clearTimeout(retryTimer);
      retryTimer = window.setTimeout(connect, delayMs);
    };

    const connect = async () => {
      if (closed || connecting) return;
      connecting = true;
      let ticket = '';
      try {
        ticket = (await notificationService.streamTicket()).ticket;
      } catch {
        /* API unreachable or session ended — fall back to the poll and retry politely */
      }
      connecting = false;
      if (closed) return;
      if (!ticket) {
        failures += 1;
        setConnected(false);
        scheduleRetry(30000);
        return;
      }
      // The ticket is stream-only and expires in minutes; on any drop we close and fetch a fresh one.
      source = new EventSource(`${API_BASE_URL}/notifications/stream?ticket=${encodeURIComponent(ticket)}`);

      source.onopen = () => {
        failures = 0;
        setConnected(true);
        refresh();
      };

      source.addEventListener('notification', (e) => {
        const n = parse(e) as AppNotification | null;
        if (!n) return;
        setNotifications((prev) => [n, ...prev.filter((p) => p.id !== n.id)].slice(0, 50));
        if (!n.isRead) setUnreadCount((c) => c + 1);
        setToast(n);
        if (toastTimer.current) window.clearTimeout(toastTimer.current);
        toastTimer.current = window.setTimeout(() => setToast(null), TOAST_MS);
        emitRealtime({ type: 'notification', notification: n });
      });

      source.addEventListener('message', (e) => {
        emitRealtime({ type: 'message', message: parse(e) });
      });

      source.addEventListener('messages-read', (e) => {
        const data = (parse(e) || {}) as { ids?: string[]; all?: boolean };
        emitRealtime({ type: 'messages-read', ids: data.ids || [], all: !!data.all });
        refresh();
      });

      source.addEventListener('notifications-read', (e) => {
        const data = (parse(e) || {}) as { ids?: string[]; all?: boolean };
        setNotifications((prev) =>
          prev.map((n) =>
            !n.isRead && (data.all || (data.ids || []).includes(n.id))
              ? { ...n, isRead: true, readAt: new Date().toISOString() }
              : n
          )
        );
        setUnreadCount((c) => Math.max(0, c - ((data.ids || []).length || (data.all ? c : 0))));
        refresh();
      });

      source.onerror = () => {
        setConnected(false);
        failures += 1;
        // Drop this socket (its ticket may have expired or the session ended) and reconnect
        // with a fresh ticket after a backoff; the 60 s poll keeps the bell honest meanwhile.
        source?.close();
        source = null;
        scheduleRetry(failures >= 3 ? 30000 : 1500 * failures);
      };
    };

    connect();
    const poll = window.setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, POLL_MS);

    return () => {
      closed = true;
      window.clearInterval(poll);
      if (retryTimer) window.clearTimeout(retryTimer);
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
      source?.close();
      setConnected(false);
    };
  }, [user?.id, refresh]);

  const markRead = useCallback(async (id: string) => {
    let changed = false;
    setNotifications((prev) => prev.map((n) => {
      if (n.id !== id || n.isRead) return n;
      changed = true;
      return { ...n, isRead: true, readAt: new Date().toISOString() };
    }));
    if (changed) setUnreadCount((c) => Math.max(0, c - 1));
    try {
      await notificationService.markRead(id);
    } catch {
      refresh();
    }
  }, [refresh]);

  const markAllRead = useCallback(async () => {
    setNotifications((prev) => prev.map((n) => (n.isRead ? n : { ...n, isRead: true, readAt: new Date().toISOString() })));
    setUnreadCount(0);
    try {
      await notificationService.markAllRead();
    } catch {
      refresh();
    }
  }, [refresh]);

  const dismiss = useCallback(async (id: string) => {
    const target = notifications.find((n) => n.id === id);
    setNotifications((prev) => prev.filter((n) => n.id !== id));
    if (target && !target.isRead) setUnreadCount((c) => Math.max(0, c - 1));
    try {
      await notificationService.dismiss(id);
    } catch {
      refresh();
    }
  }, [notifications, refresh]);

  const value = useMemo<NotificationContextValue>(
    () => ({ notifications, unreadCount, loading, connected, refresh, markRead, markAllRead, dismiss }),
    [notifications, unreadCount, loading, connected, refresh, markRead, markAllRead, dismiss]
  );

  return (
    <NotificationContext.Provider value={value}>
      {children}
      <AnimatePresence>
        {toast && (
          <LiveToast
            key={toast.id}
            item={toast}
            onOpen={() => {
              const target = toast;
              setToast(null);
              markRead(target.id);
              if (target.link) navigate(target.link);
            }}
            onClose={() => setToast(null)}
          />
        )}
      </AnimatePresence>
    </NotificationContext.Provider>
  );
};
