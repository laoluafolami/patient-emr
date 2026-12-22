import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { Logo } from '../../components/Logo';
import { SESSION_EXPIRES_KEY, TOKEN_KEY } from '../../services/apiClient';
import {
  Currency,
  Cycle,
  PublicPlan,
  PublicPlansResponse,
  apiErrorMessage,
  formatMoney,
  publicService,
} from '../../services/saasService';

const STEPS = ['Plan', 'Clinic', 'Account', 'Launch'] as const;

const FEATURE_LABELS: Record<string, string> = {
  core: 'Registration & consultations',
  frontdesk: 'Front desk & check-in',
  scheduling: 'Appointments & scheduling',
  notifications: 'Notifications',
  lab: 'Laboratory',
  pharmacy: 'Pharmacy & dispensary',
  accounts: 'Accounts & finance',
  hmoClaims: 'HMO claims',
  fhir: 'FHIR interoperability',
  multiBranch: 'Multi-branch',
  prioritySupport: 'Priority support',
};

const slugify = (input: string): string =>
  input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30)
    .replace(/-+$/g, '');

const compact = (n: number | null): string => {
  if (n === null) return 'Unlimited';
  return new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
};

const inputCls =
  'w-full px-4 py-3 rounded-xl border bg-white/70 dark:bg-neutral-800/70 text-neutral-900 dark:text-white placeholder-neutral-400 transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-primary-500/50 focus:border-primary-500';

const stepVariants = {
  enter: (dir: number) => ({ opacity: 0, x: dir > 0 ? 48 : -48 }),
  center: { opacity: 1, x: 0 },
  exit: (dir: number) => ({ opacity: 0, x: dir > 0 ? -48 : 48 }),
};

const SignupPage: React.FC = () => {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { theme, toggleTheme } = useTheme();

  const [plansData, setPlansData] = useState<PublicPlansResponse | null>(null);
  const [plansError, setPlansError] = useState<string | null>(null);
  const [step, setStep] = useState(0);
  const [direction, setDirection] = useState(1);

  const [planCode, setPlanCode] = useState((params.get('plan') || '').toUpperCase());
  const [cycle, setCycle] = useState<Cycle>(params.get('cycle') === 'YEARLY' ? 'YEARLY' : 'MONTHLY');
  const [currency, setCurrency] = useState<Currency>(params.get('currency') === 'USD' ? 'USD' : 'NGN');

  const [clinicName, setClinicName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [phone, setPhone] = useState('');
  const [adminFirstName, setAdminFirstName] = useState('');
  const [adminLastName, setAdminLastName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const errorRef = useRef<HTMLDivElement>(null);

  // Keep the error banner in view even when the user is scrolled to the launch button.
  useEffect(() => {
    if (serverError) errorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [serverError]);

  useEffect(() => {
    let alive = true;
    publicService
      .getPlans()
      .then((res) => {
        if (!alive) return;
        setPlansData(res);
        setCurrency((c) => (params.get('currency') ? c : res.defaultCurrency));
        setPlanCode((code) => {
          if (code && res.plans.some((p) => p.code === code)) return code;
          return res.plans[Math.min(1, res.plans.length - 1)]?.code ?? '';
        });
      })
      .catch((err) => alive && setPlansError(apiErrorMessage(err, 'Could not load the plans. Please try again.')));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Already signed in? Send them straight to their dashboard.
  useEffect(() => {
    if (user) navigate('/dashboard', { replace: true });
  }, [user, navigate]);

  const plans = plansData?.plans ?? [];
  const selectedPlan = plans.find((p) => p.code === planCode) ?? null;
  const trialDays = plansData?.trialDays ?? 30;
  const slugPreview = slugTouched ? slugify(slug) : slugify(clinicName);
  const trialEnds = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() + trialDays);
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  }, [trialDays]);

  const pwChecks = [
    { ok: password.length >= 8, label: '8+ characters' },
    { ok: /[A-Z]/.test(password), label: 'Uppercase letter' },
    { ok: /[a-z]/.test(password), label: 'Lowercase letter' },
    { ok: /[0-9]/.test(password), label: 'Number' },
  ];
  const pwScore = pwChecks.filter((c) => c.ok).length;

  const goTo = (next: number) => {
    setServerError('');
    setDirection(next > step ? 1 : -1);
    setStep(next);
  };

  const validateStep = (index: number): boolean => {
    const next: Record<string, string> = {};
    if (index === 0 && !planCode) next.plan = 'Choose a plan to continue.';
    if (index === 1) {
      if (clinicName.trim().length < 2 || clinicName.trim().length > 80) next.clinicName = 'Clinic name must be between 2 and 80 characters.';
      if (slugTouched && slugPreview && slugPreview.length < 3) next.slug = 'Address must be at least 3 characters.';
    }
    if (index === 2) {
      if (adminFirstName.trim().length < 2) next.adminFirstName = 'First name is required.';
      if (adminLastName.trim().length < 2) next.adminLastName = 'Last name is required.';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) next.email = 'Enter a valid email address.';
      if (!pwChecks.every((c) => c.ok)) next.password = 'Password needs 8+ characters with upper, lower and a number.';
      if (confirm !== password) next.confirm = 'Passwords do not match.';
    }
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const next = () => {
    if (!validateStep(step)) return;
    goTo(Math.min(step + 1, STEPS.length - 1));
  };

  const submit = async () => {
    setServerError('');
    if (!validateStep(0) || !validateStep(1) || !validateStep(2)) return;
    if (!acceptedTerms) {
      setServerError('Please accept the Terms of Service and Privacy Notice to continue.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await publicService.signup({
        clinicName: clinicName.trim(),
        slug: slugTouched && slugPreview ? slugPreview : undefined,
        adminFirstName: adminFirstName.trim(),
        adminLastName: adminLastName.trim(),
        email: email.trim().toLowerCase(),
        phone: phone.trim() || undefined,
        password,
        planCode,
        cycle,
        currency,
        acceptedTerms,
      });
      localStorage.setItem(TOKEN_KEY, res.token);
      localStorage.setItem('emr_user', JSON.stringify({ ...res.user, organisation: res.organisation }));
      try {
        sessionStorage.setItem(SESSION_EXPIRES_KEY, res.expiresAt);
      } catch {
        // session storage unavailable — the session still works for this tab
      }
      // Full reload so the auth context initialises from the fresh token.
      window.location.assign('/admin/setup?welcome=1');
    } catch (err) {
      const message = apiErrorMessage(err, 'Could not create your clinic. Please try again.');
      // Stay on the review step so the error is visible next to the launch button,
      // and flag the field to fix so it shows up when they jump back to edit it.
      setServerError(message);
      if (/email/i.test(message)) setErrors({ email: 'That email already belongs to an account. Use a different email, or sign in with the existing account.' });
      else if (/address|slug/i.test(message)) setErrors({ slug: message });
      setSubmitting(false);
    }
  };

  const priceFor = (plan: PublicPlan) => plan.price[currency][cycle === 'YEARLY' ? 'yearly' : 'monthly'];
  const perMonth = (plan: PublicPlan) => {
    const amount = plan.price[currency][cycle === 'YEARLY' ? 'yearly' : 'monthly'];
    return cycle === 'YEARLY' ? Math.round(amount / 12) : amount;
  };

  const fieldError = (key: string) =>
    errors[key] ? <p className="mt-1.5 text-xs text-error-600 dark:text-error-400">{errors[key]}</p> : null;

  const borderFor = (key: string) =>
    errors[key] ? 'border-error-300 dark:border-error-700' : 'border-neutral-200 dark:border-neutral-700';

  return (
    <div className="min-h-screen relative overflow-hidden bg-gradient-to-br from-blue-50 via-white to-green-50 dark:from-neutral-950 dark:via-neutral-900 dark:to-neutral-950">
      {/* Ambient colour blobs */}
      <motion.div
        className="absolute -top-24 -left-24 w-[26rem] h-[26rem] rounded-full bg-primary-400/30 blur-3xl"
        animate={{ x: [0, 40, 0], y: [0, 30, 0], scale: [1, 1.08, 1] }}
        transition={{ duration: 16, repeat: Infinity, ease: 'easeInOut' }}
      />
      <motion.div
        className="absolute bottom-0 -right-24 w-[24rem] h-[24rem] rounded-full bg-secondary-400/30 blur-3xl"
        animate={{ x: [0, -36, 0], y: [0, -28, 0], scale: [1, 1.1, 1] }}
        transition={{ duration: 18, repeat: Infinity, ease: 'easeInOut' }}
      />

      <div className="relative min-h-screen grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
        {/* ── Left brand panel ─────────────────────────────── */}
        <aside className="hidden lg:flex flex-col justify-between p-10 xl:p-14 text-white bg-gradient-to-br from-primary-600 via-primary-500 to-secondary-500 relative overflow-hidden">
          <motion.div
            className="absolute inset-0 opacity-15"
            style={{ backgroundImage: 'radial-gradient(circle at 2px 2px, white 1px, transparent 0)', backgroundSize: '28px 28px' }}
          />
          <motion.div
            className="absolute top-24 right-10 w-64 h-64 rounded-full bg-white/10 blur-2xl"
            animate={{ y: [0, -24, 0] }}
            transition={{ duration: 9, repeat: Infinity, ease: 'easeInOut' }}
          />
          <Link to="/" className="relative flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-white/20 backdrop-blur flex items-center justify-center overflow-hidden">
              <img src="/logo.png" alt="MediCore EMR" className="w-full h-full object-cover" />
            </div>
            <span className="font-headline font-bold text-xl">MediCore EMR</span>
          </Link>

          <div className="relative">
            <motion.h2
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6 }}
              className="font-headline font-bold text-4xl xl:text-5xl leading-tight mb-4"
            >
              Launch your clinic on MediCore in minutes.
            </motion.h2>
            <motion.p
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 0.1 }}
              className="text-white/80 text-lg mb-8 max-w-md"
            >
              One connected platform for front desk, nurses, doctors, laboratory, pharmacy, accounts and administrators.
            </motion.p>

            <div className="space-y-3">
              {[
                { icon: '🎁', title: `${trialDays}-day free trial`, text: 'Every new clinic starts on a full-feature trial. No card needed today.' },
                { icon: '💳', title: 'Simple card billing', text: 'Pay monthly or yearly in naira or US dollars when the trial ends.' },
                { icon: '🔐', title: 'Your own secure workspace', text: 'Each clinic gets an isolated data space and its own web address.' },
              ].map((item, i) => (
                <motion.div
                  key={item.title}
                  initial={{ opacity: 0, x: -24 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ duration: 0.5, delay: 0.2 + i * 0.12 }}
                  className="flex items-start gap-3 rounded-2xl bg-white/10 backdrop-blur-md border border-white/15 p-4"
                >
                  <span className="text-2xl">{item.icon}</span>
                  <div>
                    <p className="font-semibold">{item.title}</p>
                    <p className="text-sm text-white/75">{item.text}</p>
                  </div>
                </motion.div>
              ))}
            </div>
          </div>

          <p className="relative text-sm text-white/70">Already have an account?{' '}
            <Link to="/login" className="font-semibold text-white underline underline-offset-4">Sign in</Link>
          </p>
        </aside>

        {/* ── Right wizard panel ───────────────────────────── */}
        <main className="flex flex-col min-h-screen">
          <header className="flex items-center justify-between px-5 sm:px-8 py-5">
            <Link to="/" className="lg:hidden flex items-center gap-2">
              <div className="w-9 h-9 rounded-xl overflow-hidden shadow">
                <img src="/logo.png" alt="MediCore EMR" className="w-full h-full object-cover" />
              </div>
              <span className="font-headline font-bold text-neutral-900 dark:text-white">MediCore</span>
            </Link>
            <Link to="/" className="hidden lg:inline-flex items-center gap-1.5 text-sm text-neutral-500 dark:text-neutral-400 hover:text-primary-600 transition-colors">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
              Back to home
            </Link>
            <div className="flex items-center gap-3">
              <Link to="/login" className="lg:hidden text-sm font-semibold text-primary-600 dark:text-primary-400">Sign in</Link>
              <button
                onClick={toggleTheme}
                aria-label="Toggle theme"
                className="w-9 h-9 rounded-xl bg-white/80 dark:bg-neutral-800/80 shadow flex items-center justify-center text-neutral-600 dark:text-neutral-300 hover:scale-110 transition-transform"
              >
                {theme === 'light' ? (
                  <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 20 20"><path d="M17.293 13.293A8 8 0 016.707 2.707a8.001 8.001 0 1010.586 10.586z" /></svg>
                ) : (
                  <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M10 2a1 1 0 011 1v1a1 1 0 11-2 0V3a1 1 0 011-1zm4 8a4 4 0 11-8 0 4 4 0 018 0zm3 1a1 1 0 100-2h-1a1 1 0 100 2h1zm-7 4a1 1 0 011 1v1a1 1 0 11-2 0v-1a1 1 0 011-1zM5.293 6.707a1 1 0 010-1.414 1 1 0 011.414 0l.707.707A1 1 0 015.293 7.414l-.707-.707z" clipRule="evenodd" /></svg>
                )}
              </button>
            </div>
          </header>

          <div className="flex-1 w-full max-w-3xl mx-auto px-5 sm:px-8 pb-14">
            {/* Stepper */}
            <div className="mb-8">
              <div className="flex items-center justify-between">
                {STEPS.map((label, i) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() => i < step && goTo(i)}
                    className={`flex items-center gap-2 text-sm font-semibold transition-colors ${i <= step ? 'text-primary-600 dark:text-primary-400' : 'text-neutral-400 dark:text-neutral-500'} ${i < step ? 'cursor-pointer' : 'cursor-default'}`}
                  >
                    <motion.span
                      animate={{
                        scale: i === step ? 1.08 : 1,
                        backgroundColor: i <= step ? 'rgb(59 130 246)' : 'rgba(148,163,184,0.25)',
                      }}
                      className="w-8 h-8 rounded-full flex items-center justify-center text-white text-xs font-bold"
                    >
                      {i < step ? '✓' : i + 1}
                    </motion.span>
                    <span className="hidden sm:inline">{label}</span>
                  </button>
                ))}
              </div>
              <div className="relative mt-3 h-1.5 rounded-full bg-neutral-200/70 dark:bg-neutral-800 overflow-hidden">
                <motion.div
                  className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-primary-500 to-secondary-500"
                  animate={{ width: `${(step / (STEPS.length - 1)) * 100}%` }}
                  transition={{ type: 'spring', stiffness: 120, damping: 20 }}
                />
              </div>
            </div>

            {serverError && (
              <motion.div
                ref={errorRef}
                role="alert"
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                className="mb-5 p-4 rounded-xl bg-error-50 dark:bg-error-900/30 border border-error-200 dark:border-error-800 text-sm text-error-700 dark:text-error-300 flex items-start gap-3"
              >
                <svg className="w-5 h-5 flex-shrink-0 mt-0.5" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z" clipRule="evenodd" /></svg>
                <span>{serverError}</span>
              </motion.div>
            )}

            <AnimatePresence mode="wait" custom={direction}>
              <motion.div
                key={step}
                custom={direction}
                variants={stepVariants}
                initial="enter"
                animate="center"
                exit="exit"
                transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
              >
                {/* ── Step 1: choose a plan ── */}
                {step === 0 && (
                  <div>
                    <h1 className="font-headline font-bold text-3xl text-neutral-900 dark:text-white mb-2">Choose your plan</h1>
                    <p className="text-neutral-500 dark:text-neutral-400 mb-6">
                      Every plan starts with a <strong className="text-primary-600 dark:text-primary-400">{trialDays}-day free trial</strong>. Change or cancel any time.
                    </p>

                    <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
                      <div className="inline-flex rounded-xl bg-neutral-100 dark:bg-neutral-800 p-1">
                        {(['MONTHLY', 'YEARLY'] as Cycle[]).map((c) => (
                          <button
                            key={c}
                            type="button"
                            onClick={() => setCycle(c)}
                            className={`relative px-4 py-2 rounded-lg text-sm font-semibold transition-colors ${cycle === c ? 'text-white' : 'text-neutral-600 dark:text-neutral-300'}`}
                          >
                            {cycle === c && <motion.span layoutId="cycle-pill" className="absolute inset-0 rounded-lg bg-gradient-to-r from-primary-500 to-secondary-500" />}
                            <span className="relative">{c === 'MONTHLY' ? 'Monthly' : 'Yearly · save 2 months'}</span>
                          </button>
                        ))}
                      </div>
                      <div className="inline-flex rounded-xl bg-neutral-100 dark:bg-neutral-800 p-1">
                        {(['NGN', 'USD'] as Currency[]).map((c) => (
                          <button
                            key={c}
                            type="button"
                            onClick={() => setCurrency(c)}
                            className={`relative px-4 py-2 rounded-lg text-sm font-semibold transition-colors ${currency === c ? 'text-white' : 'text-neutral-600 dark:text-neutral-300'}`}
                          >
                            {currency === c && <motion.span layoutId="currency-pill" className="absolute inset-0 rounded-lg bg-primary-600" />}
                            <span className="relative">{c === 'NGN' ? '₦ Naira' : '$ USD'}</span>
                          </button>
                        ))}
                      </div>
                    </div>

                    {plansError && (
                      <div className="p-4 rounded-xl bg-error-50 dark:bg-error-900/30 text-sm text-error-700 dark:text-error-300 mb-5">
                        {plansError}
                      </div>
                    )}

                    {!plansData && !plansError && (
                      <div className="grid md:grid-cols-3 gap-4">
                        {[0, 1, 2].map((i) => <div key={i} className="h-72 rounded-2xl bg-neutral-200/60 dark:bg-neutral-800 animate-pulse" />)}
                      </div>
                    )}

                    {plansData && (
                      <div className="grid md:grid-cols-3 gap-4 items-stretch">
                        {plans.map((plan, i) => {
                          const active = plan.code === planCode;
                          const popular = plans.length > 2 && i === 1;
                          return (
                            <motion.button
                              key={plan.code}
                              type="button"
                              onClick={() => setPlanCode(plan.code)}
                              initial={{ opacity: 0, y: 18 }}
                              animate={{ opacity: 1, y: 0 }}
                              transition={{ delay: i * 0.07 }}
                              whileHover={{ y: -4 }}
                              whileTap={{ scale: 0.98 }}
                              className={`relative text-left rounded-2xl p-5 bg-white/85 dark:bg-neutral-900/75 backdrop-blur-xl border-2 transition-shadow flex flex-col ${active ? 'border-primary-500 shadow-elevation-3' : 'border-neutral-200/70 dark:border-neutral-700/60 hover:border-primary-300 shadow-elevation-1'}`}
                            >
                              {popular && (
                                <span className="absolute -top-3 left-1/2 -translate-x-1/2 px-3 py-0.5 rounded-full bg-gradient-to-r from-primary-500 to-secondary-500 text-white text-[11px] font-bold whitespace-nowrap">
                                  Most popular
                                </span>
                              )}
                              <div className="flex items-start justify-between gap-2 mb-1">
                                <div>
                                  <p className="font-headline font-bold text-lg text-neutral-900 dark:text-white">{plan.name}</p>
                                  <p className="text-xs text-neutral-500 dark:text-neutral-400">{plan.tagline}</p>
                                </div>
                                <motion.span
                                  animate={{ scale: active ? 1 : 0.6, opacity: active ? 1 : 0 }}
                                  className="mt-1 w-6 h-6 rounded-full bg-primary-500 text-white text-xs flex items-center justify-center flex-shrink-0"
                                >
                                  ✓
                                </motion.span>
                              </div>

                              <div className="mt-4 mb-1">
                                <AnimatePresence mode="popLayout">
                                  <motion.span
                                    key={`${currency}-${cycle}`}
                                    initial={{ opacity: 0, y: 8 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    exit={{ opacity: 0, y: -8 }}
                                    className="block text-2xl font-bold font-headline text-neutral-900 dark:text-white"
                                  >
                                    {formatMoney(priceFor(plan), currency)}
                                  </motion.span>
                                </AnimatePresence>
                                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                                  {cycle === 'YEARLY' ? `per year · ≈ ${formatMoney(perMonth(plan), currency)}/mo` : 'per month'}
                                </p>
                              </div>

                              <ul className="mt-4 space-y-1.5 text-[13px] text-neutral-600 dark:text-neutral-300">
                                {(plan.features ?? []).map((f) => (
                                  <li key={f} className="flex items-start gap-1.5">
                                    <svg className="w-4 h-4 mt-0.5 text-secondary-500 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" /></svg>
                                    {FEATURE_LABELS[f] ?? f}
                                  </li>
                                ))}
                              </ul>

                              <div className="mt-5 pt-3 border-t border-neutral-100 dark:border-neutral-800 text-[11px] text-neutral-500 dark:text-neutral-400">
                                {compact(plan.limits.doctors)} doctors · {compact(plan.limits.staff)} staff · {compact(plan.limits.patients)} patients
                              </div>
                            </motion.button>
                          );
                        })}
                      </div>
                    )}

                    {fieldError('plan')}

                    <div className="mt-8 flex justify-end">
                      <button
                        type="button"
                        onClick={next}
                        disabled={!selectedPlan}
                        className="inline-flex items-center gap-2 px-8 py-3.5 rounded-2xl font-bold text-white bg-gradient-to-r from-primary-500 to-secondary-500 hover:from-primary-600 hover:to-secondary-600 shadow-elevation-3 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        Continue with {selectedPlan ? selectedPlan.name : 'plan'}
                        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7l5 5m0 0l-5 5m5-5H6" /></svg>
                      </button>
                    </div>
                  </div>
                )}

                {/* ── Step 2: clinic details ── */}
                {step === 1 && (
                  <div className="bg-white/80 dark:bg-neutral-900/70 backdrop-blur-xl rounded-2xl border border-white/60 dark:border-neutral-700/50 shadow-elevation-3 p-6 sm:p-8">
                    <h1 className="font-headline font-bold text-3xl text-neutral-900 dark:text-white mb-2">Tell us about your clinic</h1>
                    <p className="text-neutral-500 dark:text-neutral-400 mb-6">This becomes your clinic's name and web address on MediCore.</p>

                    <div className="space-y-5">
                      <div>
                        <label className="block text-sm font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">Clinic name</label>
                        <input
                          autoFocus
                          value={clinicName}
                          onChange={(e) => setClinicName(e.target.value)}
                          placeholder="e.g. Lagoon Family Clinic"
                          maxLength={80}
                          className={`${inputCls} ${borderFor('clinicName')}`}
                        />
                        {fieldError('clinicName')}
                      </div>

                      <div>
                        <label className="block text-sm font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">Clinic web address</label>
                        <div className={`flex items-stretch rounded-xl border overflow-hidden bg-white/70 dark:bg-neutral-800/70 ${borderFor('slug')}`}>
                          <input
                            value={slugTouched ? slug : slugPreview}
                            onChange={(e) => {
                              setSlugTouched(true);
                              setSlug(slugify(e.target.value));
                            }}
                            placeholder="your-clinic"
                            maxLength={30}
                            className="flex-1 min-w-0 px-4 py-3 bg-transparent text-neutral-900 dark:text-white focus:outline-none"
                          />
                          <span className="flex items-center px-3 text-sm text-neutral-500 dark:text-neutral-400 bg-neutral-50 dark:bg-neutral-800 border-l border-neutral-200 dark:border-neutral-700 whitespace-nowrap">
                            .medicore.health
                          </span>
                        </div>
                        {fieldError('slug')}
                        <p className="mt-1.5 text-xs text-neutral-500 dark:text-neutral-400">
                          {slugPreview ? (
                            <>Your clinic portal will live at <span className="font-semibold text-primary-600 dark:text-primary-400">{slugPreview}.medicore.health</span>. Custom domains are available on Growth and Pro.</>
                          ) : (
                            'Start typing a clinic name and we will suggest an address for you.'
                          )}
                        </p>
                      </div>

                      <div>
                        <label className="block text-sm font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">Clinic phone <span className="text-neutral-400 font-normal">(optional)</span></label>
                        <input
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          placeholder="+234 800 000 0000"
                          maxLength={30}
                          className={`${inputCls} ${borderFor('phone')}`}
                        />
                      </div>
                    </div>

                    <div className="mt-8 flex items-center justify-between gap-3">
                      <button type="button" onClick={() => goTo(0)} className="px-6 py-3 rounded-2xl font-semibold text-neutral-700 dark:text-neutral-200 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-colors">
                        Back
                      </button>
                      <button type="button" onClick={next} className="inline-flex items-center gap-2 px-8 py-3.5 rounded-2xl font-bold text-white bg-gradient-to-r from-primary-500 to-secondary-500 hover:from-primary-600 hover:to-secondary-600 shadow-elevation-3 transition-all">
                        Continue
                        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7l5 5m0 0l-5 5m5-5H6" /></svg>
                      </button>
                    </div>
                  </div>
                )}

                {/* ── Step 3: admin account ── */}
                {step === 2 && (
                  <div className="bg-white/80 dark:bg-neutral-900/70 backdrop-blur-xl rounded-2xl border border-white/60 dark:border-neutral-700/50 shadow-elevation-3 p-6 sm:p-8">
                    <h1 className="font-headline font-bold text-3xl text-neutral-900 dark:text-white mb-2">Create your admin account</h1>
                    <p className="text-neutral-500 dark:text-neutral-400 mb-6">You'll be the clinic administrator and can invite doctors and staff next.</p>

                    <div className="space-y-5">
                      <div className="grid sm:grid-cols-2 gap-4">
                        <div>
                          <label className="block text-sm font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">First name</label>
                          <input autoFocus value={adminFirstName} onChange={(e) => setAdminFirstName(e.target.value)} placeholder="Ada" maxLength={60} className={`${inputCls} ${borderFor('adminFirstName')}`} />
                          {fieldError('adminFirstName')}
                        </div>
                        <div>
                          <label className="block text-sm font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">Last name</label>
                          <input value={adminLastName} onChange={(e) => setAdminLastName(e.target.value)} placeholder="Okafor" maxLength={60} className={`${inputCls} ${borderFor('adminLastName')}`} />
                          {fieldError('adminLastName')}
                        </div>
                      </div>

                      <div>
                        <label className="block text-sm font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">Work email</label>
                        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@yourclinic.com" autoComplete="email" className={`${inputCls} ${borderFor('email')}`} />
                        {fieldError('email')}
                      </div>

                      <div>
                        <label className="block text-sm font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">Password</label>
                        <div className="relative">
                          <input
                            type={showPassword ? 'text' : 'password'}
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder="At least 8 characters"
                            autoComplete="new-password"
                            className={`${inputCls} pr-12 ${borderFor('password')}`}
                          />
                          <button type="button" onClick={() => setShowPassword((s) => !s)} className="absolute inset-y-0 right-0 pr-4 flex items-center text-neutral-400 hover:text-neutral-600" aria-label="Toggle password visibility">
                            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={showPassword ? 'M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21' : 'M15 12a3 3 0 11-6 0 3 3 0 016 0z M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z'} /></svg>
                          </button>
                        </div>
                        {password && (
                          <div className="mt-2">
                            <div className="flex gap-1.5 mb-1.5">
                              {[0, 1, 2, 3].map((i) => (
                                <motion.span
                                  key={i}
                                  initial={false}
                                  animate={{ opacity: i < pwScore ? 1 : 0.25 }}
                                  className={`h-1.5 flex-1 rounded-full ${pwScore <= 1 ? 'bg-error-500' : pwScore === 2 ? 'bg-amber-500' : pwScore === 3 ? 'bg-secondary-500' : 'bg-secondary-600'}`}
                                />
                              ))}
                            </div>
                            <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
                              {pwChecks.map((c) => (
                                <span key={c.label} className={c.ok ? 'text-secondary-600 dark:text-secondary-400' : 'text-neutral-400'}>
                                  {c.ok ? '✓' : '○'} {c.label}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                        {fieldError('password')}
                      </div>

                      <div>
                        <label className="block text-sm font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">Confirm password</label>
                        <input type={showPassword ? 'text' : 'password'} value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="Repeat your password" autoComplete="new-password" className={`${inputCls} ${borderFor('confirm')}`} />
                        {fieldError('confirm')}
                      </div>
                    </div>

                    <div className="mt-8 flex items-center justify-between gap-3">
                      <button type="button" onClick={() => goTo(1)} className="px-6 py-3 rounded-2xl font-semibold text-neutral-700 dark:text-neutral-200 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-colors">
                        Back
                      </button>
                      <button type="button" onClick={next} className="inline-flex items-center gap-2 px-8 py-3.5 rounded-2xl font-bold text-white bg-gradient-to-r from-primary-500 to-secondary-500 hover:from-primary-600 hover:to-secondary-600 shadow-elevation-3 transition-all">
                        Review & launch
                        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7l5 5m0 0l-5 5m5-5H6" /></svg>
                      </button>
                    </div>
                  </div>
                )}

                {/* ── Step 4: review & launch ── */}
                {step === 3 && selectedPlan && (
                  <div className="bg-white/80 dark:bg-neutral-900/70 backdrop-blur-xl rounded-2xl border border-white/60 dark:border-neutral-700/50 shadow-elevation-3 p-6 sm:p-8">
                    <h1 className="font-headline font-bold text-3xl text-neutral-900 dark:text-white mb-2">Almost there — review your clinic</h1>
                    <p className="text-neutral-500 dark:text-neutral-400 mb-6">No card is charged today. Your {trialDays}-day free trial runs until <strong className="text-neutral-700 dark:text-neutral-200">{trialEnds}</strong>.</p>

                    <div className="grid sm:grid-cols-2 gap-4 mb-6">
                      <div className="rounded-2xl border border-neutral-200/80 dark:border-neutral-700/60 p-4">
                        <p className="text-xs font-semibold uppercase tracking-wide text-neutral-400 mb-3">Clinic</p>
                        <p className="font-bold text-lg text-neutral-900 dark:text-white">{clinicName.trim() || '—'}</p>
                        <p className="text-sm text-primary-600 dark:text-primary-400 mt-0.5 break-all">{slugPreview}.medicore.health</p>
                        {errors.slug && <p className="text-xs text-error-600 dark:text-error-400 mt-1">{errors.slug}</p>}
                        {phone.trim() && <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-1">{phone.trim()}</p>}
                        <button type="button" onClick={() => goTo(1)} className="mt-3 text-xs font-semibold text-primary-600 dark:text-primary-400 hover:underline">Edit clinic</button>
                      </div>
                      <div className="rounded-2xl border border-neutral-200/80 dark:border-neutral-700/60 p-4">
                        <p className="text-xs font-semibold uppercase tracking-wide text-neutral-400 mb-3">Administrator</p>
                        <p className="font-bold text-neutral-900 dark:text-white">{adminFirstName.trim()} {adminLastName.trim()}</p>
                        <p className="text-sm text-neutral-500 dark:text-neutral-400 break-all">{email.trim().toLowerCase()}</p>
                        {errors.email && <p className="text-xs text-error-600 dark:text-error-400 mt-1">{errors.email}</p>}
                        <button type="button" onClick={() => goTo(2)} className="mt-3 text-xs font-semibold text-primary-600 dark:text-primary-400 hover:underline">Edit account</button>
                      </div>
                    </div>

                    <div className="rounded-2xl border-2 border-primary-200 dark:border-primary-800/70 bg-primary-50/60 dark:bg-primary-900/20 p-5 mb-6">
                      <div className="flex items-start justify-between gap-4">
                        <div>
                          <p className="text-xs font-semibold uppercase tracking-wide text-primary-500 mb-1">Selected plan</p>
                          <p className="font-headline font-bold text-xl text-neutral-900 dark:text-white">{selectedPlan.name} <span className="text-sm font-medium text-neutral-500 dark:text-neutral-400">· {cycle === 'MONTHLY' ? 'Monthly' : 'Yearly'}</span></p>
                          <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-0.5">{selectedPlan.tagline}</p>
                        </div>
                        <div className="text-right">
                          <p className="font-bold text-xl text-neutral-900 dark:text-white">{formatMoney(priceFor(selectedPlan), currency)}</p>
                          <p className="text-xs text-neutral-500 dark:text-neutral-400">after trial</p>
                        </div>
                      </div>
                      <p className="mt-3 text-xs text-neutral-500 dark:text-neutral-400">
                        {compact(selectedPlan.limits.doctors)} doctors · {compact(selectedPlan.limits.staff)} staff · {compact(selectedPlan.limits.patients)} patients · billed by card when the trial ends
                      </p>
                      <button type="button" onClick={() => goTo(0)} className="mt-3 text-xs font-semibold text-primary-600 dark:text-primary-400 hover:underline">Change plan</button>
                    </div>

                    <label className="flex items-start gap-3 text-sm text-neutral-600 dark:text-neutral-300 cursor-pointer select-none mb-6">
                      <input type="checkbox" checked={acceptedTerms} onChange={(e) => setAcceptedTerms(e.target.checked)} className="mt-0.5 w-4 h-4 accent-primary-500" />
                      <span>I agree to the <a href="/terms" target="_blank" rel="noreferrer" className="font-semibold text-primary-600 dark:text-primary-400 underline decoration-dotted underline-offset-2">Terms of Service</a> and <a href="/privacy" target="_blank" rel="noreferrer" className="font-semibold text-primary-600 dark:text-primary-400 underline decoration-dotted underline-offset-2">Privacy Notice</a>, and to keep patient records handled in line with applicable health-data regulations.</span>
                    </label>

                    <div className="flex flex-col-reverse sm:flex-row items-center justify-between gap-3">
                      <button type="button" onClick={() => goTo(2)} className="px-6 py-3 rounded-2xl font-semibold text-neutral-700 dark:text-neutral-200 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-colors">
                        Back
                      </button>
                      <motion.button
                        type="button"
                        onClick={submit}
                        disabled={submitting}
                        whileHover={submitting ? undefined : { scale: 1.02 }}
                        whileTap={submitting ? undefined : { scale: 0.98 }}
                        className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-8 py-4 rounded-2xl font-bold text-white bg-gradient-to-r from-primary-500 to-secondary-500 hover:from-primary-600 hover:to-secondary-600 shadow-elevation-3 transition-all disabled:opacity-60 disabled:cursor-not-allowed"
                      >
                        {submitting ? (
                          <>
                            <span className="w-5 h-5 border-2 border-white/40 border-t-white rounded-full animate-spin" />
                            Creating your clinic…
                          </>
                        ) : (
                          <>
                            Create clinic & start free trial
                            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7l5 5m0 0l-5 5m5-5H6" /></svg>
                          </>
                        )}
                      </motion.button>
                    </div>
                  </div>
                )}
              </motion.div>
            </AnimatePresence>
          </div>
        </main>
      </div>
    </div>
  );
};

export default SignupPage;
