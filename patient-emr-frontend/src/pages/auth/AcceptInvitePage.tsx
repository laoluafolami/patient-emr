import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { inviteService, InviteTokenInfo, apiMessage } from '../../services/emrService';
import { useTheme } from '../../context/ThemeContext';
import { useAuth } from '../../context/AuthContext';

const requirements: { label: string; test: (pw: string) => boolean }[] = [
  { label: 'At least 8 characters', test: (pw) => pw.length >= 8 },
  { label: 'One uppercase letter (A-Z)', test: (pw) => /[A-Z]/.test(pw) },
  { label: 'One lowercase letter (a-z)', test: (pw) => /[a-z]/.test(pw) },
  { label: 'One number (0-9)', test: (pw) => /[0-9]/.test(pw) },
  { label: 'One special character (!@#$...)', test: (pw) => /[!@#$%^&*()_+\-={}[\];':"\\|,.<>/?]/.test(pw) },
];

const EyeIcon = ({ open }: { open: boolean }) =>
  open ? (
    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
    </svg>
  ) : (
    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" />
    </svg>
  );

type Stage = 'verifying' | 'invalid' | 'exists' | 'form';

const AcceptInvitePage: React.FC = () => {
  const { theme, toggleTheme } = useTheme();
  const { isAuthenticated, logout } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';

  // /login sends anyone who is already signed in to their dashboard, so an invitee
  // opening this page in a browser with someone else's session would never see the
  // sign-in form. End that session first so "Sign In" lands on the form.
  const goToSignIn = async () => {
    if (isAuthenticated) {
      await logout();
    }
    navigate('/login');
  };

  const [stage, setStage] = useState<Stage>('verifying');
  const [invite, setInvite] = useState<InviteTokenInfo | null>(null);
  const [invalidMessage, setInvalidMessage] = useState('');

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    const verify = async () => {
      if (!token) {
        setInvalidMessage('This invitation link is incomplete. Ask your administrator for a new invite.');
        setStage('invalid');
        return;
      }
      try {
        const info = await inviteService.getByToken(token);
        if (cancelled) return;
        setInvite(info);
        setStage(info.accountExists ? 'exists' : 'form');
      } catch (err) {
        if (cancelled) return;
        setInvalidMessage(apiMessage(err, 'This invitation is invalid, has expired, or was already used. Ask your administrator for a new one.'));
        setStage('invalid');
      }
    };
    void verify();
    return () => { cancelled = true; };
  }, [token]);

  const passed = requirements.filter((r) => r.test(password)).length;
  const strength = !password
    ? null
    : passed <= 1 ? { score: 1, label: 'Weak', color: 'bg-error-500' }
    : passed <= 2 ? { score: 2, label: 'Fair', color: 'bg-accent-500' }
    : passed <= 3 ? { score: 3, label: 'Good', color: 'bg-yellow-500' }
    : passed <= 4 ? { score: 4, label: 'Strong', color: 'bg-secondary-500' }
    : { score: 5, label: 'Very Strong', color: 'bg-secondary-600' };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!requirements.every((r) => r.test(password))) {
      setError('Password does not meet all requirements.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      await inviteService.accept({ token, password, confirmPassword });
      setDone(true);
    } catch (err) {
      setError(apiMessage(err, 'Could not accept the invitation. The link may have expired.'));
    } finally {
      setSubmitting(false);
    }
  };

  const expiryLabel = invite
    ? new Date(invite.expiresAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    : '';

  return (
    <div className="min-h-screen relative overflow-hidden flex items-center justify-center bg-gradient-to-br from-blue-50 via-white to-green-50 dark:from-neutral-950 dark:via-neutral-900 dark:to-neutral-950 px-4 py-10">
      <motion.div className="absolute -top-24 -left-24 w-[380px] h-[380px] rounded-full"
        style={{ background: '#4A90E2', filter: 'blur(90px)', opacity: 0.28 }}
        animate={{ x: [0, 30, 0], y: [0, 20, 0], scale: [1, 1.08, 1] }} transition={{ duration: 14, repeat: Infinity, ease: 'easeInOut' }} />
      <motion.div className="absolute -bottom-24 -right-24 w-[340px] h-[340px] rounded-full"
        style={{ background: '#2ECC71', filter: 'blur(90px)', opacity: 0.26 }}
        animate={{ x: [0, -25, 0], y: [0, -20, 0], scale: [1.05, 1, 1.05] }} transition={{ duration: 17, repeat: Infinity, ease: 'easeInOut' }} />

      <button
        onClick={toggleTheme}
        className="absolute top-6 right-6 w-10 h-10 rounded-xl bg-white/80 dark:bg-neutral-800/80 backdrop-blur-sm shadow-elevation-2 flex items-center justify-center text-neutral-600 dark:text-neutral-300 hover:scale-110 transition-all duration-300 z-10"
        aria-label="Toggle theme"
      >
        {theme === 'light' ? (
          <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 20 20"><path d="M17.293 13.293A8 8 0 016.707 2.707a8.001 8.001 0 1010.586 10.586z" /></svg>
        ) : (
          <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M10 2a1 1 0 011 1v1a1 1 0 11-2 0V3a1 1 0 011-1zm4 8a4 4 0 11-8 0 4 4 0 018 0z" clipRule="evenodd" /></svg>
        )}
      </button>

      <motion.div className="relative w-full max-w-md" initial={{ opacity: 0, y: 24, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}>
        <div className="bg-white/85 dark:bg-neutral-900/85 backdrop-blur-xl rounded-2xl shadow-elevation-4 border border-white/50 dark:border-neutral-700/50 overflow-hidden">
          <div className="h-1.5 bg-gradient-to-r from-primary-500 via-secondary-500 to-primary-400" />
          <div className="p-8">
            <AnimatePresence mode="wait">
              {stage === 'verifying' && (
                <motion.div key="verifying" className="py-16 flex flex-col items-center gap-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                  <motion.div className="w-12 h-12 rounded-full border-4 border-primary-100 dark:border-neutral-700 border-t-primary-500"
                    animate={{ rotate: 360 }} transition={{ duration: 0.9, repeat: Infinity, ease: 'linear' }} />
                  <p className="text-sm text-neutral-500 dark:text-neutral-400">Checking your invitation…</p>
                </motion.div>
              )}

              {stage === 'invalid' && (
                <motion.div key="invalid" className="text-center py-4" initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }}>
                  <div className="inline-flex items-center justify-center w-20 h-20 rounded-full bg-error-50 dark:bg-error-900/30 mb-6">
                    <svg className="w-10 h-10 text-error-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v4m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
                    </svg>
                  </div>
                  <h2 className="text-xl font-bold text-neutral-900 dark:text-white font-headline mb-3">Invitation unavailable</h2>
                  <p className="text-sm text-neutral-500 dark:text-neutral-400 mb-6">{invalidMessage}</p>
                  <button type="button" onClick={goToSignIn} className="inline-block py-3 px-6 rounded-xl font-semibold text-white bg-gradient-to-r from-primary-500 to-secondary-500 hover:scale-[1.02] transition-all">
                    Back to Sign In
                  </button>
                </motion.div>
              )}

              {stage === 'exists' && invite && (
                <motion.div key="exists" className="text-center py-4" initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }}>
                  <motion.div className="inline-flex items-center justify-center w-20 h-20 rounded-full bg-yellow-50 dark:bg-yellow-900/30 mb-6"
                    initial={{ scale: 0, rotate: -12 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: 'spring', stiffness: 280, damping: 15 }}>
                    <svg className="w-10 h-10 text-yellow-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                    </svg>
                  </motion.div>
                  <h2 className="text-xl font-bold text-neutral-900 dark:text-white font-headline mb-3">You already have an account</h2>
                  <p className="text-sm text-neutral-500 dark:text-neutral-400 mb-2">
                    This invitation was sent to <span className="font-mono text-neutral-700 dark:text-neutral-300">{invite.email}</span>, which already has a MediCore account — so there is no new password to set here.
                  </p>
                  <p className="text-sm text-neutral-500 dark:text-neutral-400 mb-6">
                    Sign in with that account instead, or ask your clinic administrator to send a new invitation to a different email address.
                  </p>
                  <button type="button" onClick={goToSignIn} className="inline-block w-full py-3 px-6 rounded-xl font-semibold text-white bg-gradient-to-r from-primary-500 to-secondary-500 shadow-elevation-2 hover:shadow-elevation-3 hover:scale-[1.02] active:scale-[0.98] transition-all">
                    Sign In Instead →
                  </button>
                </motion.div>
              )}

              {stage === 'form' && !done && invite && (
                <motion.div key="form" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                  <div className="text-center mb-7">
                    <motion.div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-gradient-to-br from-primary-500 to-secondary-500 shadow-elevation-3 mb-4"
                      initial={{ rotate: -8, scale: 0.8 }} animate={{ rotate: 0, scale: 1 }} transition={{ type: 'spring', stiffness: 260, damping: 16 }}>
                      <svg className="w-8 h-8 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M18 9v3m0 0v3m0-3h3m-3 0h-3m-2-5a4 4 0 11-8 0 4 4 0 018 0zM3 20a6 6 0 0112 0v1H3v-1z" />
                      </svg>
                    </motion.div>
                    <h1 className="text-2xl font-bold text-neutral-900 dark:text-white font-headline">Welcome, {invite.firstName}!</h1>
                    <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-1">
                      You've been invited as <span className="font-semibold text-primary-600 dark:text-primary-400">{invite.roleLabel}</span>
                    </p>
                    <div className="mt-3 inline-flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs text-neutral-500 dark:text-neutral-400">
                      <span className="font-mono">{invite.email}</span>
                      <span className="hidden sm:inline">•</span>
                      <span>Invite expires {expiryLabel}</span>
                    </div>
                  </div>

                  {error && (
                    <motion.div className="mb-5 p-4 rounded-xl bg-error-50 dark:bg-error-900/30 border border-error-200 dark:border-error-800" initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }}>
                      <p className="text-sm text-error-700 dark:text-error-300">{error}</p>
                    </motion.div>
                  )}

                  <form onSubmit={handleSubmit} noValidate className="space-y-5">
                    <div>
                      <label className="block text-sm font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">Create Your Password</label>
                      <div className="relative">
                        <input
                          type={showPassword ? 'text' : 'password'}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Create a strong password"
                          autoComplete="new-password"
                          autoFocus
                          className="w-full pl-4 pr-12 py-3 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white/60 dark:bg-neutral-800/60 text-neutral-900 dark:text-white placeholder-neutral-400 transition-all focus:outline-none focus:ring-2 focus:ring-primary-500/50 focus:border-primary-500"
                        />
                        <button type="button" onClick={() => setShowPassword(!showPassword)} className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-300">
                          <EyeIcon open={showPassword} />
                        </button>
                      </div>
                      {password && strength && (
                        <div className="mt-2">
                          <div className="flex gap-1 mb-1">
                            {[1, 2, 3, 4, 5].map((i) => (
                              <div key={i} className={`h-1 flex-1 rounded-full transition-all duration-300 ${i <= strength.score ? strength.color : 'bg-neutral-200 dark:bg-neutral-700'}`} />
                            ))}
                          </div>
                          <p className={`text-xs font-medium ${strength.score <= 2 ? 'text-error-600' : strength.score <= 3 ? 'text-yellow-600' : 'text-secondary-600'}`}>{strength.label}</p>
                        </div>
                      )}
                    </div>

                    {password && (
                      <div className="p-4 rounded-xl bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-100 dark:border-neutral-700/50 space-y-2">
                        {requirements.map((req, i) => {
                          const ok = req.test(password);
                          return (
                            <div key={i} className="flex items-center gap-2">
                              <motion.div className={`w-4 h-4 rounded-full flex items-center justify-center flex-shrink-0 ${ok ? 'bg-secondary-500' : 'bg-neutral-200 dark:bg-neutral-700'}`}
                                animate={ok ? { scale: [1, 1.25, 1] } : { scale: 1 }} transition={{ duration: 0.25 }}>
                                {ok && (
                                  <svg className="w-2.5 h-2.5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                                  </svg>
                                )}
                              </motion.div>
                              <span className={`text-xs ${ok ? 'text-secondary-700 dark:text-secondary-400' : 'text-neutral-500 dark:text-neutral-400'}`}>{req.label}</span>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <div>
                      <label className="block text-sm font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">Confirm Password</label>
                      <div className="relative">
                        <input
                          type={showConfirm ? 'text' : 'password'}
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          placeholder="Re-enter your password"
                          autoComplete="new-password"
                          className="w-full pl-4 pr-12 py-3 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white/60 dark:bg-neutral-800/60 text-neutral-900 dark:text-white placeholder-neutral-400 transition-all focus:outline-none focus:ring-2 focus:ring-primary-500/50 focus:border-primary-500"
                        />
                        <button type="button" onClick={() => setShowConfirm(!showConfirm)} className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-300">
                          <EyeIcon open={showConfirm} />
                        </button>
                      </div>
                      {confirmPassword && password === confirmPassword && (
                        <p className="mt-1.5 text-xs text-secondary-600 dark:text-secondary-400 flex items-center gap-1">
                          <svg className="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" /></svg>
                          Passwords match
                        </p>
                      )}
                    </div>

                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full py-3.5 px-6 rounded-xl font-semibold text-white bg-gradient-to-r from-primary-500 to-secondary-500 hover:from-primary-600 hover:to-secondary-600 shadow-elevation-2 hover:shadow-elevation-3 transition-all duration-300 hover:scale-[1.02] active:scale-[0.98] disabled:opacity-60 disabled:hover:scale-100"
                    >
                      {submitting ? (
                        <span className="flex items-center justify-center gap-2">
                          <motion.span className="w-5 h-5 rounded-full border-2 border-white/40 border-t-white inline-block" animate={{ rotate: 360 }} transition={{ duration: 0.8, repeat: Infinity, ease: 'linear' }} />
                          Activating account…
                        </span>
                      ) : (
                        'Accept Invitation & Activate Account'
                      )}
                    </button>
                  </form>
                </motion.div>
              )}

              {done && invite && (
                <motion.div key="done" className="text-center py-4" initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} transition={{ type: 'spring', stiffness: 220, damping: 18 }}>
                  <motion.div className="inline-flex items-center justify-center w-20 h-20 rounded-full bg-secondary-100 dark:bg-secondary-900/30 mb-6"
                    initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 300, damping: 14, delay: 0.05 }}>
                    <svg className="w-10 h-10 text-secondary-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <motion.path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.5, delay: 0.25 }} />
                    </svg>
                  </motion.div>
                  <h2 className="text-xl font-bold text-neutral-900 dark:text-white mb-2 font-headline">You're all set, {invite.firstName}!</h2>
                  <p className="text-sm text-neutral-500 dark:text-neutral-400 mb-6">
                    Your <span className="font-semibold text-primary-600 dark:text-primary-400">{invite.roleLabel}</span> account for <span className="font-mono">{invite.email}</span> is active. Sign in with the password you just chose.
                  </p>
                  <button type="button" onClick={goToSignIn} className="inline-block w-full py-3 px-6 rounded-xl font-semibold text-white bg-gradient-to-r from-primary-500 to-secondary-500 hover:scale-[1.02] transition-all">
                    Go to Sign In →
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
          <div className="px-8 py-4 bg-neutral-50/80 dark:bg-neutral-800/50 border-t border-neutral-100 dark:border-neutral-700/50 text-center">
            <button type="button" onClick={goToSignIn} className="text-sm text-neutral-500 dark:text-neutral-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors">
              Back to Sign In
            </button>
          </div>
        </div>
      </motion.div>
    </div>
  );
};

export default AcceptInvitePage;
