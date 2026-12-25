import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useNavigate } from 'react-router-dom';
import { authService, LastLoginInfo } from '../services/authService';
import { SESSION_EXPIRES_KEY, SESSION_NOTICE_KEY } from '../services/apiClient';
import { useAuth } from '../context/AuthContext';
import { formatIp, parseUserAgent } from '../utils/device';
import { rolePath } from '../utils/rolePaths';

const LAST_LOGIN_KEY = 'emr_last_login';
const LAST_LOGIN_DISMISSED_KEY = 'emr_last_login_dismissed';
// Show the inactivity warning when this many seconds are left before the session ends.
const WARN_SECONDS = 120;

const formatWhen = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'recently';
  return d.toLocaleString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
};

/**
 * One-time-per-tab banner after sign-in: shows the previous sign-in's device, IP and time so an
 * account holder notices a login they did not make.
 */
export const SessionNotice: React.FC<{ role: string }> = ({ role }) => {
  const navigate = useNavigate();
  const [info, setInfo] = useState<LastLoginInfo | null>(null);

  useEffect(() => {
    try {
      if (sessionStorage.getItem(LAST_LOGIN_DISMISSED_KEY)) return;
      const raw = sessionStorage.getItem(LAST_LOGIN_KEY);
      if (raw) setInfo(JSON.parse(raw));
    } catch {
      // ignore malformed / unavailable storage
    }
  }, []);

  const dismiss = () => {
    try {
      sessionStorage.setItem(LAST_LOGIN_DISMISSED_KEY, '1');
    } catch {
      // ignore
    }
    setInfo(null);
  };

  const device = info ? parseUserAgent(info.userAgent) : null;
  const thisDevice = parseUserAgent(typeof navigator !== 'undefined' ? navigator.userAgent : '');
  const looksNew = info ? device!.label !== thisDevice.label : false;

  return (
    <AnimatePresence>
      {info && device && (
        <motion.div
          key="session-notice"
          initial={{ opacity: 0, y: -16, height: 0 }}
          animate={{ opacity: 1, y: 0, height: 'auto' }}
          exit={{ opacity: 0, y: -12, height: 0 }}
          transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
          className="overflow-hidden mb-4"
        >
          <div
            className={`relative flex flex-col sm:flex-row sm:items-center gap-3 rounded-2xl border p-4 shadow-elevation-1 ${
              looksNew
                ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800/60'
                : 'bg-sky-50 dark:bg-sky-950/30 border-sky-200 dark:border-sky-800/60'
            }`}
          >
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 text-white shadow-elevation-2 ${
                looksNew ? 'bg-gradient-to-br from-amber-500 to-orange-400' : 'bg-gradient-to-br from-sky-500 to-cyan-400'
              }`}
            >
              <motion.svg
                className="w-5 h-5"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
                animate={looksNew ? { rotate: [0, -8, 8, 0] } : {}}
                transition={{ duration: 0.6, delay: 0.3 }}
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z"
                />
              </motion.svg>
            </div>
            <div className="flex-1 min-w-0">
              <p className={`text-sm font-semibold ${looksNew ? 'text-amber-800 dark:text-amber-200' : 'text-sky-800 dark:text-sky-200'}`}>
                {looksNew ? 'New sign-in location or device detected' : 'Welcome back'}
              </p>
              <p className={`text-xs mt-0.5 ${looksNew ? 'text-amber-700 dark:text-amber-300/90' : 'text-sky-700 dark:text-sky-300/90'}`}>
                Your last session was active <strong>{formatWhen(info.at)}</strong> from <strong>{device.label}</strong>
                {info.ipAddress ? ` · IP ${formatIp(info.ipAddress)}` : ''}. If that wasn&apos;t you, change your password and sign out any
                device you don&apos;t recognise.
              </p>
            </div>
            <div className="flex items-center gap-2 flex-shrink-0">
              <button
                type="button"
                onClick={() => {
                  dismiss();
                  navigate(rolePath(role, 'security'));
                }}
                className={`px-3 py-2 rounded-xl text-xs font-semibold text-white shadow-elevation-1 hover:shadow-elevation-2 hover:scale-[1.03] active:scale-[0.97] transition-all ${
                  looksNew ? 'bg-gradient-to-r from-amber-500 to-orange-500' : 'bg-gradient-to-r from-sky-500 to-cyan-500'
                }`}
              >
                Review sessions
              </button>
              <button
                type="button"
                onClick={dismiss}
                aria-label="Dismiss sign-in notice"
                className={`w-8 h-8 rounded-xl flex items-center justify-center transition-colors ${
                  looksNew
                    ? 'text-amber-700 hover:bg-amber-100 dark:text-amber-300 dark:hover:bg-amber-900/40'
                    : 'text-sky-700 hover:bg-sky-100 dark:text-sky-300 dark:hover:bg-sky-900/40'
                }`}
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

/**
 * Inactivity countdown shared by every portal. The server renews the session on any
 * authenticated request made in its second half, so "Stay signed in" simply makes one.
 */
export const SessionExpiryModal: React.FC = () => {
  const { logout } = useAuth();
  const navigate = useNavigate();
  const [expiresAt, setExpiresAt] = useState<number | null>(() => {
    try {
      const raw = sessionStorage.getItem(SESSION_EXPIRES_KEY);
      const t = raw ? new Date(raw).getTime() : NaN;
      return Number.isFinite(t) ? t : null;
    } catch {
      return null;
    }
  });
  const [now, setNow] = useState(() => Date.now());
  const [extending, setExtending] = useState(false);
  const [extendError, setExtendError] = useState('');
  const expiredRef = useRef(false);

  // Every API response carries the authoritative expiry in X-Session-Expires-At.
  useEffect(() => {
    const onExpiry = (e: Event) => {
      const detail = (e as CustomEvent<{ expiresAt?: string }>).detail;
      const t = detail?.expiresAt ? new Date(detail.expiresAt).getTime() : NaN;
      if (Number.isFinite(t)) {
        setExpiresAt(t);
        setExtendError('');
        setNow(Date.now());
      }
    };
    window.addEventListener('session:expiry', onExpiry);
    return () => window.removeEventListener('session:expiry', onExpiry);
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const remaining = expiresAt === null ? null : Math.max(0, Math.round((expiresAt - now) / 1000));

  // Time ran out: clear the local session and send the user to login with an explanation.
  useEffect(() => {
    if (remaining !== 0 || expiredRef.current) return;
    expiredRef.current = true;
    try {
      sessionStorage.setItem(SESSION_NOTICE_KEY, 'expired');
    } catch {
      // ignore
    }
    logout().finally(() => navigate('/login', { replace: true }));
  }, [remaining, logout, navigate]);

  const staySignedIn = useCallback(async () => {
    setExtending(true);
    setExtendError('');
    try {
      await authService.getMe();
    } catch (err: any) {
      if (err?.response?.status === 401) {
        navigate('/login', { replace: true });
        return;
      }
      setExtendError('Could not reach the server. Check your connection and try again.');
    } finally {
      setExtending(false);
    }
  }, [navigate]);

  const signOutNow = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const visible = remaining !== null && remaining > 0 && remaining <= WARN_SECONDS;
  const urgent = remaining !== null && remaining <= 30;
  const progress = remaining !== null ? Math.max(0, Math.min(1, remaining / WARN_SECONDS)) : 0;
  const mm = remaining !== null ? Math.floor(remaining / 60) : 0;
  const ss = remaining !== null ? remaining % 60 : 0;
  const clock = `${mm}:${String(ss).padStart(2, '0')}`;

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          key="session-expiry"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center p-4 bg-neutral-950/40 backdrop-blur-sm"
          role="alertdialog"
          aria-modal="true"
          aria-label="Session about to expire"
        >
          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.97 }}
            transition={{ type: 'spring', stiffness: 320, damping: 28 }}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-100 dark:border-neutral-800 shadow-elevation-4 overflow-hidden"
          >
            <div className={`h-1.5 w-full ${urgent ? 'bg-red-100 dark:bg-red-950/50' : 'bg-amber-100 dark:bg-amber-950/50'}`}>
              <motion.div
                className={`h-full ${urgent ? 'bg-gradient-to-r from-red-500 to-rose-500' : 'bg-gradient-to-r from-amber-500 to-orange-400'}`}
                animate={{ width: `${progress * 100}%` }}
                transition={{ duration: 0.9, ease: 'linear' }}
              />
            </div>
            <div className="p-6">
              <div className="flex items-start gap-4">
                <motion.div
                  className={`w-12 h-12 rounded-2xl flex items-center justify-center flex-shrink-0 text-white shadow-elevation-2 ${
                    urgent ? 'bg-gradient-to-br from-red-500 to-rose-500' : 'bg-gradient-to-br from-amber-500 to-orange-400'
                  }`}
                  animate={urgent ? { scale: [1, 1.07, 1] } : {}}
                  transition={{ duration: 1, repeat: Infinity }}
                >
                  <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                </motion.div>
                <div className="flex-1 min-w-0">
                  <h3 className="text-lg font-semibold text-neutral-900 dark:text-white font-headline">
                    Still there?
                  </h3>
                  <p className="text-sm text-neutral-600 dark:text-neutral-300 mt-1">
                    For patient privacy, your session will end in{' '}
                    <span className={`font-bold tabular-nums ${urgent ? 'text-red-600 dark:text-red-400' : 'text-amber-600 dark:text-amber-400'}`}>
                      {clock}
                    </span>{' '}
                    because of inactivity. Any unsaved changes on this page will be lost.
                  </p>
                </div>
              </div>

              {extendError && (
                <p className="mt-4 text-xs font-medium text-error-600 dark:text-error-400 bg-error-50 dark:bg-error-950/30 rounded-xl px-3 py-2">
                  {extendError}
                </p>
              )}

              <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 mt-6">
                <button
                  type="button"
                  onClick={signOutNow}
                  disabled={extending}
                  className="px-4 py-2.5 rounded-xl text-sm font-semibold text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-all disabled:opacity-50"
                >
                  Sign out now
                </button>
                <button
                  type="button"
                  onClick={staySignedIn}
                  disabled={extending}
                  className={`px-5 py-2.5 rounded-xl text-sm font-semibold text-white shadow-elevation-2 hover:shadow-elevation-3 hover:scale-[1.02] active:scale-[0.98] disabled:opacity-60 transition-all flex items-center justify-center gap-2 ${
                    urgent ? 'bg-gradient-to-r from-red-500 to-rose-500' : 'bg-gradient-to-r from-amber-500 to-orange-500'
                  }`}
                >
                  {extending && (
                    <svg className="animate-spin w-4 h-4" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                    </svg>
                  )}
                  Stay signed in
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
