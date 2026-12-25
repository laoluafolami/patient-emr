import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useNavigate } from 'react-router-dom';
import { useNotifications } from '../context/NotificationContext';
import { AppNotification } from '../services/emrService';
import { roleHasMessages, rolePath } from '../utils/rolePaths';

type BellRole = 'PATIENT' | 'DOCTOR' | 'NURSE' | 'ADMIN' | 'FRONT_DESK' | 'LAB_TECHNICIAN' | 'ACCOUNTS' | 'PHARMACIST';

const roleAccent: Record<BellRole, { badge: string; ring: string; text: string }> = {
  PATIENT: { badge: 'from-blue-500 to-cyan-400', ring: 'ring-blue-500/40', text: 'text-blue-600 dark:text-blue-400' },
  DOCTOR: { badge: 'from-purple-500 to-indigo-400', ring: 'ring-purple-500/40', text: 'text-purple-600 dark:text-purple-400' },
  NURSE: { badge: 'from-emerald-500 to-teal-400', ring: 'ring-emerald-500/40', text: 'text-emerald-600 dark:text-emerald-400' },
  ADMIN: { badge: 'from-orange-500 to-amber-400', ring: 'ring-orange-500/40', text: 'text-orange-600 dark:text-orange-400' },
  FRONT_DESK: { badge: 'from-sky-500 to-cyan-400', ring: 'ring-sky-500/40', text: 'text-sky-600 dark:text-sky-400' },
  LAB_TECHNICIAN: { badge: 'from-fuchsia-500 to-rose-400', ring: 'ring-fuchsia-500/40', text: 'text-fuchsia-600 dark:text-fuchsia-400' },
  ACCOUNTS: { badge: 'from-emerald-500 to-teal-400', ring: 'ring-emerald-500/40', text: 'text-emerald-600 dark:text-emerald-400' },
  PHARMACIST: { badge: 'from-teal-500 to-green-400', ring: 'ring-teal-500/40', text: 'text-teal-600 dark:text-teal-400' },
};

/** Icon + accent tile for each notification type. */
const TypeIcon: React.FC<{ type: string }> = ({ type }) => {
  const common = 'w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0 shadow-sm';
  switch (type) {
    case 'APPOINTMENT_BOOKED':
    case 'APPOINTMENT_RESCHEDULED':
    case 'APPOINTMENT_CANCELLED':
      return (
        <span className={`${common} bg-gradient-to-br from-sky-100 to-cyan-50 dark:from-sky-950/60 dark:to-cyan-950/40 text-sky-600 dark:text-sky-300`}>
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>
        </span>
      );
    case 'WAITLIST_OFFER':
      return (
        <span className={`${common} bg-gradient-to-br from-amber-100 to-yellow-50 dark:from-amber-950/60 dark:to-yellow-950/40 text-amber-600 dark:text-amber-300`}>
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
        </span>
      );
    case 'NEW_MESSAGE':
      return (
        <span className={`${common} bg-gradient-to-br from-violet-100 to-purple-50 dark:from-violet-950/60 dark:to-purple-950/40 text-violet-600 dark:text-violet-300`}>
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z" /></svg>
        </span>
      );
    case 'LAB_ORDER_CREATED':
    case 'LAB_RESULT_READY':
    case 'LAB_RESULT_REVIEWED':
      return (
        <span className={`${common} bg-gradient-to-br from-teal-100 to-emerald-50 dark:from-teal-950/60 dark:to-emerald-950/40 text-teal-600 dark:text-teal-300`}>
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19.428 15.428a2 2 0 00-1.022-.547l-2.387-.477a6 6 0 00-3.86.517l-.318.158a6 6 0 01-3.86.517L6.05 15.21a2 2 0 00-1.806.547M8 4h8l-1 1v5.172a2 2 0 00.586 1.414l5 5c1.26 1.26.367 3.414-1.415 3.414H4.828c-1.782 0-2.674-2.154-1.414-3.414l5-5A2 2 0 009 10.172V5L8 4z" /></svg>
        </span>
      );
    case 'DOCTOR_LEAVE':
      return (
        <span className={`${common} bg-gradient-to-br from-rose-100 to-pink-50 dark:from-rose-950/60 dark:to-pink-950/40 text-rose-600 dark:text-rose-300`}>
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01M4.93 19h14.14a2 2 0 001.74-2.99l-7.07-12.25a2 2 0 00-3.48 0L3.19 16.01A2 2 0 004.93 19z" /></svg>
        </span>
      );
    default:
      return (
        <span className={`${common} bg-gradient-to-br from-neutral-100 to-neutral-50 dark:from-neutral-800 dark:to-neutral-900 text-neutral-600 dark:text-neutral-300`}>
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" /></svg>
        </span>
      );
  }
};

const timeAgo = (iso: string) => {
  const diff = Math.max(0, Date.now() - new Date(iso).getTime());
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
};

const ITEM_SPRING = { type: 'spring' as const, stiffness: 420, damping: 34 };

export const NotificationBell: React.FC<{ role: BellRole }> = ({ role }) => {
  const { notifications, unreadCount, loading, connected, markRead, markAllRead, dismiss } = useNotifications();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [wiggle, setWiggle] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  const accent = roleAccent[role];
  const previousTop = useRef<string | null>(notifications[0]?.id ?? null);

  // Bell wiggle whenever a brand new notification lands at the top of the list.
  useEffect(() => {
    const top = notifications[0]?.id ?? null;
    if (top && top !== previousTop.current) setWiggle((w) => w + 1);
    previousTop.current = top;
  }, [notifications]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const openItem = (n: AppNotification) => {
    setOpen(false);
    if (!n.isRead) markRead(n.id);
    if (n.link) navigate(n.link);
  };

  return (
    <div ref={wrapRef} className="relative">
      <motion.button
        type="button"
        aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
        onClick={() => setOpen((o) => !o)}
        whileTap={{ scale: 0.9 }}
        animate={
          wiggle > 0
            ? { rotate: [0, -16, 14, -10, 8, -4, 0], scale: [1, 1.12, 1] }
            : { rotate: 0, scale: 1 }
        }
        transition={{ duration: 0.7, ease: 'easeOut' }}
        className={`relative w-9 h-9 rounded-xl flex items-center justify-center text-neutral-500 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors ${open ? 'bg-neutral-100 dark:bg-neutral-800' : ''}`}
      >
        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" /></svg>

        {/* Unread count badge — springs in and out */}
        <AnimatePresence>
          {unreadCount > 0 && (
            <motion.span
              key="badge"
              initial={{ scale: 0, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0, opacity: 0 }}
              transition={ITEM_SPRING}
              className={`absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-gradient-to-br ${accent.badge} text-white text-[10px] font-bold flex items-center justify-center ring-2 ring-white dark:ring-neutral-900 shadow-sm`}
            >
              {unreadCount > 99 ? '99+' : unreadCount}
            </motion.span>
          )}
        </AnimatePresence>

        {/* Live pulse dot when unread items exist and the stream is connected */}
        {unreadCount > 0 && connected && (
          <span className="absolute bottom-1 right-1 w-1.5 h-1.5 rounded-full bg-success-500">
            <span className="absolute inset-0 rounded-full bg-success-500 animate-ping opacity-60" />
          </span>
        )}
      </motion.button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -10, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 460, damping: 34 }}
            className="absolute right-0 top-full mt-2 w-[22rem] max-w-[calc(100vw-1.5rem)] clay rounded-2xl shadow-elevation-4 overflow-hidden z-50 origin-top-right"
          >
            {/* Header */}
            <div className="relative p-4 border-b border-neutral-100 dark:border-neutral-800 flex items-center justify-between overflow-hidden">
              <div className={`absolute inset-x-0 top-0 h-0.5 bg-gradient-to-r ${accent.badge}`} />
              <div className="flex items-center gap-2">
                <h3 className="font-semibold text-sm text-neutral-900 dark:text-white">Notifications</h3>
                {unreadCount > 0 && (
                  <motion.span
                    key={unreadCount}
                    initial={{ scale: 0.6, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={ITEM_SPRING}
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full text-white bg-gradient-to-r ${accent.badge}`}
                  >
                    {unreadCount} new
                  </motion.span>
                )}
              </div>
              <div className="flex items-center gap-2">
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={() => markAllRead()}
                    className={`text-[11px] font-semibold ${accent.text} hover:underline`}
                  >
                    Mark all read
                  </button>
                )}
                <span className="flex items-center gap-1 text-[10px] text-neutral-400" title={connected ? 'Live updates on' : 'Reconnecting — polling for updates'}>
                  <span className={`w-1.5 h-1.5 rounded-full ${connected ? 'bg-success-500' : 'bg-neutral-300 dark:bg-neutral-600'}`} />
                  {connected ? 'Live' : 'Polling'}
                </span>
              </div>
            </div>

            {/* List */}
            <div className="max-h-[22rem] overflow-y-auto">
              {loading && notifications.length === 0 ? (
                <div className="p-4 space-y-3">
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="flex items-center gap-3 motion-safe:animate-pulse">
                      <div className="w-8 h-8 rounded-xl bg-neutral-100 dark:bg-neutral-800" />
                      <div className="flex-1 space-y-1.5">
                        <div className="h-2.5 w-2/3 rounded bg-neutral-100 dark:bg-neutral-800" />
                        <div className="h-2 w-1/2 rounded bg-neutral-100 dark:bg-neutral-800" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : notifications.length === 0 ? (
                <motion.div
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="p-8 text-center"
                >
                  <motion.div
                    animate={{ y: [0, -5, 0] }}
                    transition={{ duration: 2.4, repeat: Infinity, ease: 'easeInOut' }}
                    className="w-12 h-12 mx-auto mb-3 rounded-2xl bg-gradient-to-br from-neutral-100 to-neutral-50 dark:from-neutral-800 dark:to-neutral-900 flex items-center justify-center text-2xl"
                  >
                    🔔
                  </motion.div>
                  <p className="text-sm font-semibold text-neutral-700 dark:text-neutral-200">You're all caught up</p>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1 leading-relaxed">
                    Appointment changes, lab results and messages will appear here the moment they happen.
                  </p>
                </motion.div>
              ) : (
                <ul className="divide-y divide-neutral-50 dark:divide-neutral-800/80">
                  <AnimatePresence initial={false}>
                    {notifications.map((n) => (
                      <motion.li
                        key={n.id}
                        layout
                        initial={{ opacity: 0, x: 24, height: 0 }}
                        animate={{ opacity: 1, x: 0, height: 'auto' }}
                        exit={{ opacity: 0, x: 40, height: 0 }}
                        transition={ITEM_SPRING}
                        className="relative group"
                      >
                        <button
                          type="button"
                          onClick={() => openItem(n)}
                          className={`w-full flex items-start gap-3 p-3.5 pr-9 text-left transition-colors hover:bg-neutral-50 dark:hover:bg-neutral-800/50 ${!n.isRead ? 'bg-primary-50/40 dark:bg-primary-950/20' : ''}`}
                        >
                          <TypeIcon type={n.type} />
                          <div className="flex-1 min-w-0">
                            <div className="flex items-start gap-2">
                              <p className={`text-xs leading-snug flex-1 ${!n.isRead ? 'font-bold text-neutral-900 dark:text-white' : 'font-medium text-neutral-700 dark:text-neutral-300'}`}>
                                {n.title}
                              </p>
                              {!n.isRead && (
                                <motion.span
                                  layout
                                  className={`w-2 h-2 rounded-full flex-shrink-0 mt-1 bg-gradient-to-br ${accent.badge}`}
                                />
                              )}
                            </div>
                            <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed line-clamp-2 mt-0.5">{n.body}</p>
                            <p className="text-[10px] text-neutral-400 mt-1 flex items-center gap-1.5">
                              {timeAgo(n.createdAt)}
                              {n.link && (
                                <>
                                  <span className="w-1 h-1 rounded-full bg-neutral-300 dark:bg-neutral-600" />
                                  <span className={`font-semibold ${accent.text}`}>Open</span>
                                </>
                              )}
                            </p>
                          </div>
                        </button>
                        <button
                          type="button"
                          aria-label="Dismiss notification"
                          onClick={(e) => { e.stopPropagation(); dismiss(n.id); }}
                          className="absolute top-3 right-2.5 w-6 h-6 rounded-lg flex items-center justify-center text-neutral-300 dark:text-neutral-600 hover:text-error-500 hover:bg-error-50 dark:hover:bg-error-950/30 opacity-0 group-hover:opacity-100 focus:opacity-100 transition-all"
                        >
                          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                        </button>
                      </motion.li>
                    ))}
                  </AnimatePresence>
                </ul>
              )}
            </div>

            {/* Footer */}
            <div className="px-4 py-2.5 border-t border-neutral-100 dark:border-neutral-800 flex items-center justify-between bg-neutral-50/60 dark:bg-neutral-900/40">
              {roleHasMessages(role) && (
                <button
                  type="button"
                  onClick={() => { setOpen(false); navigate(rolePath(role, 'messages')); }}
                  className={`text-xs font-semibold ${accent.text} hover:underline`}
                >
                  Open messages
                </button>
              )}
              <span className="text-[10px] text-neutral-400">Updates arrive instantly</span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
