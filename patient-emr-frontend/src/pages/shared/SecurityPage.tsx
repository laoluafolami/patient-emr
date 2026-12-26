import React, { useCallback, useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { authService, ActiveSession, MfaSetupData, MfaStatus } from '../../services/authService';
import { useAuth } from '../../context/AuthContext';
import { formatIp, parseUserAgent, timeAgo } from '../../utils/device';

const roleGradients: Record<string, string> = {
  PATIENT: 'from-blue-500 to-cyan-400',
  DOCTOR: 'from-purple-500 to-indigo-400',
  NURSE: 'from-emerald-500 to-teal-400',
  ADMIN: 'from-orange-500 to-amber-400',
  FRONT_DESK: 'from-sky-500 to-blue-400',
  LAB_TECHNICIAN: 'from-fuchsia-500 to-pink-400',
  ACCOUNTS: 'from-emerald-500 to-teal-400',
  PHARMACIST: 'from-teal-500 to-green-400',
  PLATFORM_OWNER: 'from-lime-500 to-emerald-500',
  PLATFORM_SUPPORT: 'from-lime-500 to-emerald-500',
};

const groupSecret = (secret: string) => secret.replace(/(.{4})/g, '$1 ').trim();

const inputClass =
  'w-full px-3 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-sm text-neutral-900 dark:text-white placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-400 transition-all';

type Stage = 'idle' | 'setup' | 'codes' | 'action';

const DeviceIcon: React.FC<{ mobile: boolean; className?: string }> = ({ mobile, className = 'w-5 h-5' }) =>
  mobile ? (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 18h.01M8 21h8a2 2 0 002-2V5a2 2 0 00-2-2H8a2 2 0 00-2 2v14a2 2 0 002 2z" />
    </svg>
  ) : (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
    </svg>
  );

export const SecurityPage: React.FC = () => {
  const { user, logout, refreshUser } = useAuth();
  const mfaRequired = user?.role === 'PLATFORM_OWNER';
  const [status, setStatus] = useState<MfaStatus | null>(null);
  const [stage, setStage] = useState<Stage>('idle');
  const [setupData, setSetupData] = useState<MfaSetupData | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [codesTitle, setCodesTitle] = useState('Save your recovery codes');
  const [action, setAction] = useState<'disable' | 'regenerate' | null>(null);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [copied, setCopied] = useState('');
  const [sessions, setSessions] = useState<ActiveSession[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [sessionBusy, setSessionBusy] = useState('');

  const gradient = roleGradients[user?.role || 'PATIENT'];

  const loadStatus = useCallback(async () => {
    try {
      const res = await authService.mfa.status();
      setStatus(res.data);
    } catch {
      setStatus(null);
    }
  }, []);

  const loadSessions = useCallback(async () => {
    try {
      const res = await authService.sessions.list();
      setSessions(res.data.sessions);
    } catch {
      // Leave the last known list in place; the section shows its own empty state.
    } finally {
      setSessionsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStatus();
    loadSessions();
  }, [loadStatus, loadSessions]);

  const errMsg = (e: any, fallback: string) => e?.response?.data?.message || fallback;

  const revokeOne = async (session: ActiveSession) => {
    setSessionBusy(session.id);
    setError('');
    setNotice('');
    try {
      const res = await authService.sessions.revoke(session.id);
      if (res.data.current) {
        // Signing out this very device: no explanation message needed on the login page.
        await logout();
        return;
      }
      setNotice(res.message || 'Session signed out.');
      await loadSessions();
    } catch (e: any) {
      setError(errMsg(e, 'Could not sign out that session. Please try again.'));
      await loadSessions();
    } finally {
      setSessionBusy('');
    }
  };

  const revokeOthers = async () => {
    setSessionBusy('others');
    setError('');
    setNotice('');
    try {
      const res = await authService.sessions.revokeOthers();
      setNotice(res.message || 'Other sessions signed out.');
      await loadSessions();
    } catch (e: any) {
      setError(errMsg(e, 'Could not sign out the other sessions. Please try again.'));
    } finally {
      setSessionBusy('');
    }
  };

  const otherSessions = sessions.filter((s) => !s.current);

  const reset = () => {
    setStage('idle');
    setAction(null);
    setSetupData(null);
    setRecoveryCodes(null);
    setCode('');
    setPassword('');
    setError('');
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
      setTimeout(() => setCopied(''), 2000);
    } catch {
      setError('Copying is not available in this browser. Select the text and copy it manually.');
    }
  };

  const downloadCodes = () => {
    if (!recoveryCodes) return;
    const body = [
      'MediCore EMR — two-factor authentication recovery codes',
      `Account: ${user?.email || ''}`,
      `Generated: ${new Date().toLocaleString()}`,
      '',
      'Each code works once. Keep this file somewhere safe and offline.',
      '',
      ...recoveryCodes,
      '',
    ].join('\n');
    const url = URL.createObjectURL(new Blob([body], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'medicore-recovery-codes.txt';
    a.click();
    URL.revokeObjectURL(url);
  };

  const startSetup = async () => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await authService.mfa.setup();
      setSetupData(res.data);
      setCode('');
      setStage('setup');
    } catch (e: any) {
      setError(errMsg(e, 'Could not start two-factor setup. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  const confirmSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (code.length !== 6) {
      setError('Enter the 6-digit code shown in your authenticator app.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await authService.mfa.enable(code);
      setRecoveryCodes(res.data.recoveryCodes);
      setCodesTitle('Save your recovery codes');
      setStage('codes');
      await loadStatus();
      await refreshUser();
    } catch (err: any) {
      setError(errMsg(err, 'That code was not accepted. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  const finishCodes = () => {
    const wasRegenerate = action === 'regenerate';
    const enabled = !wasRegenerate;
    reset();
    setNotice(
      wasRegenerate
        ? 'New recovery codes generated. Your previous codes no longer work.'
        : enabled
        ? mfaRequired
          ? 'Two-factor authentication is now on and your platform console is unlocked. You will be asked for a code each time you sign in.'
          : 'Two-factor authentication is now on. You will be asked for a code each time you sign in.'
        : ''
    );
  };

  const submitAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!action) return;
    if (!password) {
      setError('Enter your account password.');
      return;
    }
    if (code.replace(/\D/g, '').length !== 6) {
      setError('Enter the current 6-digit code from your authenticator app.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      if (action === 'disable') {
        await authService.mfa.disable(password, code.replace(/\D/g, ''));
        reset();
        setNotice('Two-factor authentication has been turned off for your account.');
        await loadStatus();
      } else {
        const res = await authService.mfa.regenerateRecoveryCodes(password, code.replace(/\D/g, ''));
        setRecoveryCodes(res.data.recoveryCodes);
        setCodesTitle('Your new recovery codes');
        setStage('codes');
        await loadStatus();
      }
    } catch (err: any) {
      setError(errMsg(err, 'That did not work. Check your password and the code, then try again.'));
    } finally {
      setBusy(false);
    }
  };

  const enabled = !!status?.mfaEnabled;

  return (
    <div className="space-y-6 animate-fade-in max-w-2xl">
      <div>
        <h1 className="text-2xl font-bold font-headline text-neutral-900 dark:text-white">Security</h1>
        <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-0.5">
          Protect your account and the patient records you can access
        </p>
      </div>

      <AnimatePresence initial={false}>
        {notice && (
          <motion.div
            key="notice"
            initial={{ opacity: 0, y: -8, height: 0 }}
            animate={{ opacity: 1, y: 0, height: 'auto' }}
            exit={{ opacity: 0, y: -8, height: 0 }}
            className="overflow-hidden"
          >
            <div className="bg-secondary-50 dark:bg-secondary-950/20 border border-secondary-200 dark:border-secondary-800/40 rounded-xl p-4 flex items-start gap-3">
              <svg className="w-5 h-5 text-secondary-500 flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <p className="text-sm font-semibold text-secondary-700 dark:text-secondary-300">{notice}</p>
            </div>
          </motion.div>
        )}
        {error && (
          <motion.div
            key="error"
            initial={{ opacity: 0, y: -8, height: 0 }}
            animate={{ opacity: 1, y: 0, height: 'auto' }}
            exit={{ opacity: 0, y: -8, height: 0 }}
            className="overflow-hidden"
          >
            <div className="bg-error-50 dark:bg-error-950/20 border border-error-200 dark:border-error-800/40 rounded-xl p-4 flex items-start gap-3">
              <svg className="w-5 h-5 text-error-500 flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <p className="text-sm text-error-700 dark:text-error-300">{error}</p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {mfaRequired && status && !enabled && stage === 'idle' && (
        <div className="rounded-2xl border border-amber-300 dark:border-amber-700/60 bg-amber-50 dark:bg-amber-950/30 p-4 flex items-start gap-3">
          <svg className="w-5 h-5 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v4m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
          </svg>
          <div>
            <p className="text-sm font-semibold text-amber-800 dark:text-amber-200">Two-factor authentication is required for platform owners</p>
            <p className="text-xs text-amber-700 dark:text-amber-300 mt-0.5">
              Set up your authenticator and save the recovery codes to unlock clinics, billing, staff and settings in the platform console.
            </p>
          </div>
        </div>
      )}

      {/* Status card */}
      <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 shadow-elevation-1 p-6">
        <div className="flex items-start gap-4">
          <div
            className={`w-12 h-12 rounded-2xl flex items-center justify-center flex-shrink-0 text-white shadow-elevation-2 ${
              enabled ? 'bg-gradient-to-br from-emerald-500 to-teal-400' : 'bg-gradient-to-br from-neutral-400 to-neutral-500 dark:from-neutral-600 dark:to-neutral-700'
            }`}
          >
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
            </svg>
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base font-semibold text-neutral-900 dark:text-white">Two-factor authentication</h2>
              {status && (
                <span
                  className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                    enabled
                      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                      : 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400'
                  }`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${enabled ? 'bg-emerald-500' : 'bg-neutral-400'}`} />
                  {enabled ? 'On' : 'Off'}
                </span>
              )}
            </div>
            <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-1">
              {enabled
                ? `Signing in to ${user?.email || 'your account'} needs your password and a 6-digit code from your authenticator app.`
                : mfaRequired
                ? 'Required for platform owners: add an authenticator app before you can use the platform console.'
                : 'Add a second step to sign-in so a stolen password alone cannot open patient records.'}
            </p>
            {enabled && status && (
              <p className={`text-xs mt-2 font-medium ${status.recoveryCodesRemaining <= 2 ? 'text-amber-600 dark:text-amber-400' : 'text-neutral-500 dark:text-neutral-400'}`}>
                {status.recoveryCodesRemaining} unused recovery {status.recoveryCodesRemaining === 1 ? 'code' : 'codes'} remaining
                {status.recoveryCodesRemaining <= 2 && ' — generate new codes before you run out'}
              </p>
            )}

            <div className="flex flex-wrap gap-2 mt-4">
              {!enabled && stage === 'idle' && (
                <button
                  onClick={startSetup}
                  disabled={busy || !status}
                  className={`px-4 py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r ${gradient} shadow-elevation-2 hover:shadow-elevation-3 hover:scale-[1.02] active:scale-[0.98] disabled:opacity-60 disabled:hover:scale-100 transition-all`}
                >
                  {busy ? 'Preparing QR code...' : 'Set up authenticator'}
                </button>
              )}
              {enabled && stage === 'idle' && (
                <>
                  <button
                    onClick={() => { setAction('regenerate'); setStage('action'); setCode(''); setPassword(''); setError(''); setNotice(''); }}
                    className="px-4 py-2.5 rounded-xl text-sm font-semibold text-neutral-700 dark:text-neutral-200 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-all"
                  >
                    Generate new recovery codes
                  </button>
                  {!mfaRequired && (
                    <button
                      onClick={() => { setAction('disable'); setStage('action'); setCode(''); setPassword(''); setError(''); setNotice(''); }}
                      className="px-4 py-2.5 rounded-xl text-sm font-semibold text-error-600 dark:text-error-400 bg-error-50 dark:bg-error-950/30 hover:bg-error-100 dark:hover:bg-error-950/50 transition-all"
                    >
                      Turn off
                    </button>
                  )}
                </>
              )}
            </div>
            {mfaRequired && enabled && (
              <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-3 flex items-start gap-1.5">
                <svg className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                </svg>
                Required for platform owners and cannot be turned off. To move to a new phone, ask another platform owner to reset it under Staff, or use the break-glass procedure in DEPLOYMENT.md.
              </p>
            )}
          </div>
        </div>
      </div>

      <AnimatePresence mode="wait">
        {stage === 'setup' && setupData && (
          <motion.div
            key="setup"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.25 }}
            className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 shadow-elevation-1 p-6 space-y-6"
          >
            <div>
              <h3 className="text-base font-semibold text-neutral-900 dark:text-white">Set up your authenticator app</h3>
              <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-0.5">
                Works with Google Authenticator, Microsoft Authenticator, Authy, 1Password and similar apps.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row gap-6 items-start">
              <motion.div
                initial={{ scale: 0.9, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ delay: 0.1, type: 'spring', stiffness: 220, damping: 18 }}
                className="p-3 rounded-2xl bg-white border border-neutral-200 dark:border-neutral-700 shadow-elevation-1 mx-auto sm:mx-0"
              >
                <img src={setupData.qrCodeDataUrl} alt="QR code to add MediCore EMR to your authenticator app" className="w-44 h-44 rounded-lg" />
              </motion.div>

              <div className="flex-1 space-y-4 w-full">
                <div className="flex gap-3">
                  <span className="w-6 h-6 rounded-full bg-primary-50 dark:bg-primary-950/40 text-primary-600 dark:text-primary-300 text-xs font-bold flex items-center justify-center flex-shrink-0">1</span>
                  <div className="text-sm text-neutral-600 dark:text-neutral-300">
                    Open your authenticator app and scan this QR code.
                    <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">On this phone? Tap “Add account” and paste the key below instead.</p>
                  </div>
                </div>
                <div>
                  <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wider mb-1.5">Manual setup key</p>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 text-sm font-mono tracking-wider px-3 py-2 rounded-xl bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-neutral-900 dark:text-white break-all select-all">
                      {groupSecret(setupData.secret)}
                    </code>
                    <button
                      type="button"
                      onClick={() => copyText(setupData.secret, 'secret')}
                      className="px-3 py-2 rounded-xl text-xs font-semibold bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-all flex-shrink-0"
                    >
                      {copied === 'secret' ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1.5">Account: {setupData.account} · Type: Time-based · 6 digits</p>
                </div>
              </div>
            </div>

            <form onSubmit={confirmSetup} className="space-y-4 pt-4 border-t border-neutral-100 dark:border-neutral-800">
              <div className="flex gap-3">
                <span className="w-6 h-6 rounded-full bg-primary-50 dark:bg-primary-950/40 text-primary-600 dark:text-primary-300 text-xs font-bold flex items-center justify-center flex-shrink-0">2</span>
                <div className="flex-1">
                  <label htmlFor="setup-code" className="block text-sm text-neutral-600 dark:text-neutral-300 mb-2">
                    Enter the 6-digit code the app shows for MediCore EMR.
                  </label>
                  <input
                    id="setup-code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    autoFocus
                    maxLength={6}
                    value={code}
                    onChange={(e) => { setCode(e.target.value.replace(/\D/g, '').slice(0, 6)); setError(''); }}
                    placeholder="000000"
                    className={`${inputClass} max-w-[220px] text-center text-xl font-bold tracking-[0.4em]`}
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={reset} disabled={busy} className="px-4 py-2.5 rounded-xl text-sm font-semibold text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-all">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy || code.length !== 6}
                  className={`px-5 py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r ${gradient} shadow-elevation-2 hover:shadow-elevation-3 disabled:opacity-50 transition-all flex items-center gap-2`}
                >
                  {busy && (
                    <svg className="animate-spin w-4 h-4" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                    </svg>
                  )}
                  Verify &amp; turn on
                </button>
              </div>
            </form>
          </motion.div>
        )}

        {stage === 'codes' && recoveryCodes && (
          <motion.div
            key="codes"
            initial={{ opacity: 0, y: 16, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.25 }}
            className="rounded-2xl border border-amber-200 dark:border-amber-800/50 bg-amber-50/70 dark:bg-amber-950/20 p-6 space-y-5"
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-500 to-orange-400 text-white flex items-center justify-center flex-shrink-0">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 7a2 2 0 012 2m4 0a6 6 0 01-7.743 5.743L11 17H9v2H7v2H4a1 1 0 01-1-1v-2.586a1 1 0 01.293-.707l5.964-5.964A6 6 0 1121 9z" />
                </svg>
              </div>
              <div>
                <h3 className="text-base font-semibold text-neutral-900 dark:text-white">{codesTitle}</h3>
                <p className="text-sm text-neutral-600 dark:text-neutral-300 mt-0.5">
                  If you lose your phone, each code lets you sign in once. This is the only time they are shown — store them somewhere safe and offline.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {recoveryCodes.map((c, i) => (
                <motion.code
                  key={c}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.04 * i }}
                  className="text-center font-mono text-sm font-semibold tracking-widest px-3 py-2 rounded-lg bg-white dark:bg-neutral-900 border border-amber-200/70 dark:border-amber-800/40 text-neutral-800 dark:text-neutral-100"
                >
                  {c}
                </motion.code>
              ))}
            </div>

            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => copyText(recoveryCodes.join('\n'), 'codes')} className="px-4 py-2.5 rounded-xl text-sm font-semibold bg-white dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-50 dark:hover:bg-neutral-700 transition-all">
                {copied === 'codes' ? 'Copied all' : 'Copy all codes'}
              </button>
              <button type="button" onClick={downloadCodes} className="px-4 py-2.5 rounded-xl text-sm font-semibold bg-white dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-50 dark:hover:bg-neutral-700 transition-all">
                Download as file
              </button>
              <button
                type="button"
                onClick={finishCodes}
                className={`ml-auto px-5 py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r ${gradient} shadow-elevation-2 hover:shadow-elevation-3 transition-all`}
              >
                I have saved these codes
              </button>
            </div>
          </motion.div>
        )}

        {stage === 'action' && action && (
          <motion.form
            key="action"
            onSubmit={submitAction}
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.25 }}
            className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 shadow-elevation-1 p-6 space-y-5"
          >
            <div>
              <h3 className="text-base font-semibold text-neutral-900 dark:text-white">
                {action === 'disable' ? 'Turn off two-factor authentication' : 'Generate new recovery codes'}
              </h3>
              <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-0.5">
                {action === 'disable'
                  ? 'For your safety, confirm your password and a current authenticator code.'
                  : 'Your existing recovery codes will stop working immediately.'}
              </p>
            </div>
            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="mfa-action-password" className="block text-sm font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">Account password</label>
                <input
                  id="mfa-action-password"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => { setPassword(e.target.value); setError(''); }}
                  placeholder="Enter your password"
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="mfa-action-code" className="block text-sm font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">Authenticator code</label>
                <input
                  id="mfa-action-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={code}
                  onChange={(e) => { setCode(e.target.value.replace(/\D/g, '').slice(0, 6)); setError(''); }}
                  placeholder="000000"
                  className={`${inputClass} text-center tracking-[0.4em] font-semibold`}
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={reset} disabled={busy} className="px-4 py-2.5 rounded-xl text-sm font-semibold text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-all">
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className={`px-5 py-2.5 rounded-xl text-sm font-semibold text-white shadow-elevation-2 hover:shadow-elevation-3 disabled:opacity-50 transition-all ${
                  action === 'disable' ? 'bg-gradient-to-r from-red-500 to-rose-500' : `bg-gradient-to-r ${gradient}`
                }`}
              >
                {busy ? 'Checking...' : action === 'disable' ? 'Turn off two-factor' : 'Generate new codes'}
              </button>
            </div>
          </motion.form>
        )}
      </AnimatePresence>

      {/* Active devices */}
      <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 shadow-elevation-1 p-6">
        <div className="flex flex-col sm:flex-row sm:items-start gap-4">
          <div className={`w-12 h-12 rounded-2xl flex items-center justify-center flex-shrink-0 text-white shadow-elevation-2 bg-gradient-to-br ${gradient}`}>
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
            </svg>
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base font-semibold text-neutral-900 dark:text-white">Active devices</h2>
              {!sessionsLoading && (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                  {sessions.length} active
                </span>
              )}
            </div>
            <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-1">
              Every browser signed in to {user?.email || 'your account'}. If you see a device you do not recognise, sign it out and change your password.
            </p>
          </div>
          {otherSessions.length > 0 && (
            <button
              type="button"
              onClick={revokeOthers}
              disabled={sessionBusy !== ''}
              className="px-4 py-2.5 rounded-xl text-sm font-semibold text-error-600 dark:text-error-400 bg-error-50 dark:bg-error-950/30 hover:bg-error-100 dark:hover:bg-error-950/50 disabled:opacity-50 transition-all flex items-center gap-2 flex-shrink-0"
            >
              {sessionBusy === 'others' && (
                <svg className="animate-spin w-4 h-4" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                </svg>
              )}
              Sign out other devices
            </button>
          )}
        </div>

        <div className="mt-5 space-y-2">
          {sessionsLoading ? (
            <div className="space-y-2">
              {[0, 1].map((i) => (
                <div key={i} className="h-16 rounded-xl bg-neutral-100 dark:bg-neutral-800 animate-pulse" />
              ))}
            </div>
          ) : sessions.length === 0 ? (
            <p className="text-sm text-neutral-500 dark:text-neutral-400 py-4 text-center">No active devices found.</p>
          ) : (
            <AnimatePresence initial={false}>
              {sessions.map((s, i) => {
                const device = parseUserAgent(s.userAgent);
                const busy = sessionBusy === s.id;
                return (
                  <motion.div
                    key={s.id}
                    layout
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, x: -24, height: 0, marginTop: 0 }}
                    transition={{ duration: 0.25, delay: i < 6 ? i * 0.03 : 0 }}
                    className={`flex items-center gap-3 rounded-xl border p-3.5 ${
                      s.current
                        ? 'border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/60 dark:bg-emerald-950/20'
                        : 'border-neutral-100 dark:border-neutral-800 bg-neutral-50/60 dark:bg-neutral-800/30'
                    }`}
                  >
                    <div
                      className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 ${
                        s.current
                          ? 'bg-gradient-to-br from-emerald-500 to-teal-400 text-white shadow-elevation-1'
                          : 'bg-white dark:bg-neutral-800 text-neutral-500 dark:text-neutral-300 border border-neutral-200 dark:border-neutral-700'
                      }`}
                    >
                      <DeviceIcon mobile={device.mobile} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="text-sm font-semibold text-neutral-900 dark:text-white truncate">{device.label}</p>
                        {s.current && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-md bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300">
                            This device
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 truncate">
                        {formatIp(s.ipAddress)} · Signed in {timeAgo(s.createdAt)} · Last active {timeAgo(s.lastActiveAt)}
                      </p>
                    </div>
                    {!s.current && (
                      <button
                        type="button"
                        onClick={() => revokeOne(s)}
                        disabled={sessionBusy !== ''}
                        className="px-3 py-2 rounded-xl text-xs font-semibold text-error-600 dark:text-error-400 bg-white dark:bg-neutral-800 border border-error-200 dark:border-error-800/60 hover:bg-error-50 dark:hover:bg-error-950/30 disabled:opacity-50 transition-all flex-shrink-0 flex items-center gap-1.5"
                      >
                        {busy && (
                          <svg className="animate-spin w-3.5 h-3.5" fill="none" viewBox="0 0 24 24">
                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                          </svg>
                        )}
                        Sign out
                      </button>
                    )}
                  </motion.div>
                );
              })}
            </AnimatePresence>
          )}
        </div>
        <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-4">
          Up to 5 devices can stay signed in at once. For patient privacy, an idle session ends automatically, while an active one stays open.
        </p>
      </div>

      {/* Guidance */}
      <div className="bg-blue-50 dark:bg-blue-950/20 border border-blue-200 dark:border-blue-800/40 rounded-xl p-4">
        <div className="flex items-start gap-3">
          <svg className="w-5 h-5 text-blue-500 flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          <div>
            <p className="text-sm font-semibold text-blue-700 dark:text-blue-300">How it works</p>
            <ul className="text-xs text-blue-600 dark:text-blue-400 mt-1 space-y-0.5 list-disc list-inside">
              <li>Your authenticator app works offline and does not need a phone signal.</li>
              <li>Lost your phone and your recovery codes? An administrator can reset two-factor for your account.</li>
              <li>Keep your registered email up to date so an administrator can reach you.</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
};

export default SecurityPage;
