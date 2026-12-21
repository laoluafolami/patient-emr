import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  Currency,
  Cycle,
  PublicPlan,
  PublicPlansResponse,
  apiErrorMessage,
  formatMoney,
  publicService,
} from '../../services/saasService';
import { EASE_OUT, Reveal } from '../../components/motion';

const FEATURE_LABELS: Record<string, string> = {
  core: 'Registration & consultations',
  frontdesk: 'Front desk & check-in',
  scheduling: 'Appointments & scheduling',
  notifications: 'Notifications',
  lab: 'Laboratory & results',
  pharmacy: 'Pharmacy & dispensary',
  accounts: 'Accounts & finance',
  hmoClaims: 'HMO claims',
  fhir: 'FHIR interoperability',
  multiBranch: 'Multi-branch',
  prioritySupport: 'Priority support',
};

const compact = (n: number | null): string =>
  n === null ? 'Unlimited' : new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n);

const CheckIcon: React.FC<{ className?: string }> = ({ className = '' }) => (
  <svg className={`w-4 h-4 flex-shrink-0 ${className}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
  </svg>
);

export const PricingSection: React.FC = () => {
  const reduce = useReducedMotion();
  const [data, setData] = useState<PublicPlansResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [cycle, setCycle] = useState<Cycle>('MONTHLY');
  const [currency, setCurrency] = useState<Currency>('NGN');
  const [supportEmail, setSupportEmail] = useState<string>('');
  const [reloadKey, setReloadKey] = useState(0);
  const retryCount = useRef(0);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setLoading(true);
    setError(null);
    publicService
      .getPlans()
      .then((res) => {
        if (!alive) return;
        retryCount.current = 0;
        setData(res);
        setCurrency(res.defaultCurrency);
      })
      .catch((err) => {
        if (!alive) return;
        setError(apiErrorMessage(err, 'Could not load the pricing plans right now.'));
        // The API may still be waking up; retry silently a few times before giving up.
        if (retryCount.current < 3) {
          retryCount.current += 1;
          timer = setTimeout(() => { if (alive) setReloadKey((k) => k + 1); }, 3000 * retryCount.current);
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    publicService.getPlatform().then((p) => { if (alive) setSupportEmail(p.supportEmail); }).catch(() => undefined);
    return () => { alive = false; if (timer) clearTimeout(timer); };
  }, [reloadKey]);

  const plans = data?.plans ?? [];
  const trialDays = data?.trialDays ?? 30;
  const popularIndex = useMemo(() => (plans.length > 2 ? 1 : -1), [plans]);
  const trialLabel = currency === 'USD' ? 'Card charged only after your trial' : 'Card charged only after your trial';

  return (
    <section id="pricing" className="relative py-24 overflow-hidden bg-neutral-50/70 dark:bg-neutral-950/40">
      {/* Soft ambient backdrop */}
      <div className="absolute -top-24 -left-24 w-96 h-96 rounded-full bg-primary-300/20 dark:bg-primary-700/20 blur-3xl pointer-events-none" />
      <div className="absolute -bottom-24 -right-24 w-96 h-96 rounded-full bg-secondary-300/20 dark:bg-secondary-700/20 blur-3xl pointer-events-none" />

      <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <Reveal className="text-center max-w-3xl mx-auto mb-12">
          <span className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-primary-50 dark:bg-primary-900/30 border border-primary-200 dark:border-primary-800/50 text-xs font-semibold text-primary-700 dark:text-primary-300 uppercase tracking-wider mb-5">
            <span className="w-2 h-2 rounded-full bg-secondary-500 animate-pulse" />
            Simple pricing · {trialDays}-day free trial
          </span>
          <h2 className="font-headline font-bold text-3xl sm:text-4xl lg:text-5xl text-neutral-900 dark:text-white leading-tight mb-4">
            Pick the plan that fits <span className="gradient-text">your clinic</span>
          </h2>
          <p className="text-lg text-neutral-600 dark:text-neutral-400">
            Start a {trialDays}-day free trial in minutes — no card needed to sign up. Pay by card in Naira or Dollars when you are ready, and cancel or switch plans anytime.
          </p>
        </Reveal>

        {/* Toggles */}
        <div className="flex flex-wrap items-center justify-center gap-3 mb-12">
          <div className="inline-flex rounded-2xl bg-white dark:bg-neutral-800 p-1.5 shadow-elevation-1 border border-neutral-200/70 dark:border-neutral-700/70">
            {(['MONTHLY', 'YEARLY'] as Cycle[]).map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setCycle(c)}
                className={`relative px-5 py-2.5 rounded-xl text-sm font-semibold transition-colors ${cycle === c ? 'text-white' : 'text-neutral-600 dark:text-neutral-300 hover:text-primary-600 dark:hover:text-primary-400'}`}
              >
                {cycle === c && (
                  <motion.span layoutId="pricing-cycle-pill" className="absolute inset-0 rounded-xl bg-gradient-to-r from-primary-500 to-secondary-500 shadow-elevation-2" transition={{ type: 'spring', stiffness: 380, damping: 30 }} />
                )}
                <span className="relative flex items-center gap-1.5">
                  {c === 'MONTHLY' ? 'Monthly' : 'Yearly'}
                  {c === 'YEARLY' && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-secondary-100 text-secondary-700">2 months free</span>}
                </span>
              </button>
            ))}
          </div>
          <div className="inline-flex rounded-2xl bg-white dark:bg-neutral-800 p-1.5 shadow-elevation-1 border border-neutral-200/70 dark:border-neutral-700/70">
            {(['NGN', 'USD'] as Currency[]).map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setCurrency(c)}
                className={`relative px-5 py-2.5 rounded-xl text-sm font-semibold transition-colors ${currency === c ? 'text-white' : 'text-neutral-600 dark:text-neutral-300 hover:text-primary-600 dark:hover:text-primary-400'}`}
              >
                {currency === c && (
                  <motion.span layoutId="pricing-currency-pill" className="absolute inset-0 rounded-xl bg-primary-600 shadow-elevation-2" transition={{ type: 'spring', stiffness: 380, damping: 30 }} />
                )}
                <span className="relative">{c === 'NGN' ? '₦ Naira' : '$ Dollar'}</span>
              </button>
            ))}
          </div>
        </div>

        {loading && !data && (
          <div className="grid md:grid-cols-3 gap-6">
            {[0, 1, 2].map((i) => (
              <div key={i} className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/70 dark:border-neutral-800 p-8 animate-pulse">
                <div className="h-5 w-24 rounded bg-neutral-200 dark:bg-neutral-800 mb-3" />
                <div className="h-4 w-40 rounded bg-neutral-100 dark:bg-neutral-800/70 mb-8" />
                <div className="h-10 w-32 rounded bg-neutral-200 dark:bg-neutral-800 mb-8" />
                {[0, 1, 2, 3].map((j) => <div key={j} className="h-4 w-full rounded bg-neutral-100 dark:bg-neutral-800/70 mb-3" />)}
              </div>
            ))}
          </div>
        )}

        {error && !data && (
          <div className="max-w-md mx-auto rounded-2xl bg-white dark:bg-neutral-900 border border-error-200 dark:border-error-800 p-8 text-center">
            <p className="text-sm text-neutral-600 dark:text-neutral-300 mb-4">{error}</p>
            <button type="button" onClick={() => { retryCount.current = 0; setReloadKey((k) => k + 1); }} className="px-5 py-2.5 rounded-xl font-semibold text-sm text-white bg-primary-600 hover:bg-primary-700 transition-colors">
              Try again
            </button>
          </div>
        )}

        {data && (
          <div className="grid md:grid-cols-3 gap-6 lg:gap-8 items-stretch">
            {plans.map((plan, i) => {
              const popular = i === popularIndex;
              const amount = plan.price[currency][cycle === 'YEARLY' ? 'yearly' : 'monthly'];
              const monthlyEquivalent = cycle === 'YEARLY' ? Math.round(amount / 12) : amount;
              const savings = cycle === 'YEARLY' ? plan.price[currency].monthly * 12 - amount : 0;
              const signupHref = `/signup?plan=${encodeURIComponent(plan.code)}&cycle=${cycle}&currency=${currency}`;
              return (
                <motion.div
                  key={plan.code}
                  initial={{ opacity: 0, y: 28 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, margin: '-60px' }}
                  transition={{ duration: 0.55, delay: i * 0.09, ease: EASE_OUT }}
                  whileHover={reduce ? undefined : { y: -6 }}
                  className={`relative rounded-3xl p-7 sm:p-8 flex flex-col bg-white dark:bg-neutral-900 ${
                    popular
                      ? 'border-2 border-transparent shadow-elevation-4 ring-2 ring-primary-500/70'
                      : 'border border-neutral-200/80 dark:border-neutral-800 shadow-elevation-2'
                  }`}
                >
                  {popular && (
                    <motion.span
                      initial={{ opacity: 0, y: -6 }}
                      whileInView={{ opacity: 1, y: 0 }}
                      viewport={{ once: true }}
                      transition={{ delay: 0.25 }}
                      className="absolute -top-3.5 left-1/2 -translate-x-1/2 px-4 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider text-white bg-gradient-to-r from-primary-500 to-secondary-500 shadow-elevation-2 whitespace-nowrap"
                    >
                      Most popular
                    </motion.span>
                  )}

                  <div className="mb-5">
                    <h3 className="font-headline font-bold text-xl text-neutral-900 dark:text-white">{plan.name}</h3>
                    <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-1 min-h-[2.5rem]">{plan.tagline || plan.description || 'For growing clinics.'}</p>
                  </div>

                  <div className="mb-1 overflow-hidden">
                    <AnimatePresence mode="popLayout">
                      <motion.p
                        key={`${plan.code}-${currency}-${cycle}`}
                        initial={{ opacity: 0, y: 14 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -14 }}
                        transition={{ duration: 0.25, ease: EASE_OUT }}
                        className="font-headline font-bold text-4xl text-neutral-900 dark:text-white"
                      >
                        {formatMoney(amount, currency)}
                      </motion.p>
                    </AnimatePresence>
                  </div>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 mb-1">
                    per {cycle === 'YEARLY' ? 'year' : 'month'} · billed in {currency}
                  </p>
                  <div className="h-5 mb-5">
                    {cycle === 'YEARLY' ? (
                      <span className="text-[11px] font-semibold text-secondary-600 dark:text-secondary-400">
                        ≈ {formatMoney(monthlyEquivalent, currency)}/mo · save {formatMoney(savings, currency)} a year
                      </span>
                    ) : (
                      <span className="text-[11px] text-neutral-400">or save 2 months with yearly billing</span>
                    )}
                  </div>

                  <Link
                    to={signupHref}
                    className={`inline-flex items-center justify-center gap-2 w-full px-6 py-3.5 rounded-2xl font-bold text-sm transition-all duration-300 hover:scale-[1.02] mb-6 ${
                      popular
                        ? 'text-white bg-gradient-to-r from-primary-500 to-secondary-500 hover:from-primary-600 hover:to-secondary-600 shadow-elevation-3'
                        : 'text-primary-700 dark:text-primary-300 bg-primary-50 dark:bg-primary-900/30 border border-primary-200 dark:border-primary-800/60 hover:bg-primary-100 dark:hover:bg-primary-900/50'
                    }`}
                  >
                    Start {trialDays}-day free trial
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7l5 5m0 0l-5 5m5-5H6" /></svg>
                  </Link>

                  <ul className="space-y-2.5 mb-6 flex-1">
                    <li className="flex items-start gap-2 text-sm font-semibold text-neutral-800 dark:text-neutral-100">
                      <CheckIcon className="text-secondary-500 mt-0.5" />
                      {plan.limits.doctors === null ? 'Unlimited doctors' : `${compact(plan.limits.doctors)} doctors`} · {plan.limits.staff === null ? 'unlimited staff seats' : `${compact(plan.limits.staff)} staff seats`}
                    </li>
                    <li className="flex items-start gap-2 text-sm font-semibold text-neutral-800 dark:text-neutral-100">
                      <CheckIcon className="text-secondary-500 mt-0.5" />
                      {plan.limits.patients === null ? 'Unlimited patient records' : `Up to ${compact(plan.limits.patients)} patient records`}
                    </li>
                    {(plan.features ?? []).map((f) => (
                      <li key={f} className="flex items-start gap-2 text-sm text-neutral-600 dark:text-neutral-300">
                        <CheckIcon className="text-primary-500 mt-0.5" />
                        {FEATURE_LABELS[f] ?? f}
                      </li>
                    ))}
                  </ul>

                  <div className="pt-4 border-t border-neutral-100 dark:border-neutral-800 text-[11px] text-neutral-500 dark:text-neutral-400 flex items-center gap-2">
                    <span>💳</span> Card only (Paystack) · {trialDays} days free · cancel anytime
                  </div>
                </motion.div>
              );
            })}
          </div>
        )}

        {/* Trust strip */}
        <Reveal delay={0.1} className="mt-12 grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            { icon: '🎁', title: `${trialDays}-day free trial`, text: 'Full access to your plan. No card needed to begin.' },
            { icon: '💳', title: 'Pay by card in ₦ or $', text: trialLabel + ' — securely via Paystack.' },
            { icon: '🌐', title: 'Your own clinic address', text: 'clinicname.medicore.health with custom domain add-on.' },
            { icon: '🗄️', title: '30–90 day data retention', text: 'Choose how long your records are kept if you leave.' },
          ].map((item) => (
            <div key={item.title} className="rounded-2xl bg-white/70 dark:bg-neutral-900/60 border border-neutral-200/70 dark:border-neutral-800 p-5">
              <div className="text-2xl mb-2">{item.icon}</div>
              <p className="font-semibold text-sm text-neutral-900 dark:text-white mb-1">{item.title}</p>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">{item.text}</p>
            </div>
          ))}
        </Reveal>

        <Reveal delay={0.15} className="mt-10 text-center text-sm text-neutral-500 dark:text-neutral-400">
          Need more doctors, seats or a custom rollout?{' '}
          {supportEmail ? (
            <a href={`mailto:${supportEmail}`} className="font-semibold text-primary-600 dark:text-primary-400 hover:underline">Talk to {supportEmail}</a>
          ) : (
            <Link to="/signup" className="font-semibold text-primary-600 dark:text-primary-400 hover:underline">Start with the plan closest to your size</Link>
          )}{' '}
          — the platform team will help you upgrade.
        </Reveal>
      </div>
    </section>
  );
};
