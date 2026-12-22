import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useApi } from '../../hooks/useApi';
import { useToast, ToastContainer } from '../../components/Toast';
import {
  AnimatePresence,
  AnimatedNumber,
  ErrorPanel,
  EASE_OUT,
  PageLoader,
  PageTransition,
  Reveal,
  motion,
} from '../../components/motion';
import {
  Currency,
  Cycle,
  PublicPlan,
  SubscriptionOverview,
  apiErrorMessage,
  formatDate,
  formatMoney,
  subscriptionService,
} from '../../services/saasService';

const FEATURE_LABELS: Record<string, string> = {
  core: 'Registration & consultations', frontdesk: 'Front desk & check-in', scheduling: 'Appointments & scheduling',
  notifications: 'Notifications', lab: 'Laboratory', pharmacy: 'Pharmacy & dispensary', accounts: 'Accounts & finance',
  hmoClaims: 'HMO claims', fhir: 'FHIR interoperability', multiBranch: 'Multi-branch', prioritySupport: 'Priority support',
};

const STATUS_STYLE: Record<string, string> = {
  TRIALING: 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300',
  ACTIVE: 'bg-secondary-100 text-secondary-700 dark:bg-secondary-900/40 dark:text-secondary-300',
  PAST_DUE: 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300',
  GRACE: 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300',
  EXPIRED: 'bg-error-100 text-error-700 dark:bg-error-900/40 dark:text-error-300',
  CANCELLED: 'bg-neutral-200 text-neutral-600 dark:bg-neutral-700 dark:text-neutral-300',
  SUSPENDED: 'bg-error-100 text-error-700 dark:bg-error-900/40 dark:text-error-300',
  PENDING: 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300',
  SUCCESS: 'bg-secondary-100 text-secondary-700 dark:bg-secondary-900/40 dark:text-secondary-300',
  FAILED: 'bg-error-100 text-error-700 dark:bg-error-900/40 dark:text-error-300',
};

const statusLabel = (s: string) => (s === 'TRIALING' ? 'Free trial' : s === 'PAST_DUE' ? 'Past due' : s.charAt(0) + s.slice(1).toLowerCase());

const compact = (n: number | null) => (n === null ? 'Unlimited' : new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n));

const UsageBar: React.FC<{ label: string; icon: string; used: number; limit: number | null; color: string }> = ({ label, icon, used, limit, color }) => {
  const pct = limit === null || limit <= 0 ? 0 : Math.min(100, Math.round((used / limit) * 100));
  const full = pct >= 100;
  const near = pct >= 85;
  return (
    <div className="rounded-2xl border border-neutral-200/80 dark:border-neutral-700/60 bg-white/80 dark:bg-neutral-900/60 p-4">
      <div className="flex items-center justify-between mb-2">
        <span className="text-sm font-semibold text-neutral-700 dark:text-neutral-200 flex items-center gap-2"><span>{icon}</span>{label}</span>
        <span className="text-xs text-neutral-500 dark:text-neutral-400">
          <AnimatedNumber value={used} /> / {compact(limit)}
        </span>
      </div>
      <div className="h-2 rounded-full bg-neutral-100 dark:bg-neutral-800 overflow-hidden">
        <motion.div
          className={`h-full rounded-full ${full || near ? 'bg-gradient-to-r from-amber-400 to-error-500' : color}`}
          initial={{ width: 0 }}
          animate={{ width: `${limit === null ? Math.min(100, used > 0 ? 12 : 0) : pct}%` }}
          transition={{ duration: 0.9, ease: EASE_OUT }}
        />
      </div>
      {near && (
        <p className="mt-1.5 text-[11px] text-amber-600 dark:text-amber-400">
          {full ? 'Limit reached — upgrade to add more.' : 'Approaching your plan limit.'}
        </p>
      )}
    </div>
  );
};

const SubscriptionPage: React.FC = () => {
  const { data, loading, error, reload, setData } = useApi<SubscriptionOverview>(() => subscriptionService.overview());
  const [params, setParams] = useSearchParams();
  const toast = useToast();
  const verifyRan = useRef(false);

  const [currency, setCurrency] = useState<Currency>('NGN');
  const [cycle, setCycle] = useState<Cycle>('MONTHLY');
  const [selectedPlan, setSelectedPlan] = useState('');
  const [retention, setRetention] = useState<number | null>(null);
  const [busy, setBusy] = useState<'checkout' | 'cancel' | 'retention' | 'verify' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ title: string; body: string; cta: string; run: () => void } | null>(null);

  // Seed the pickers from the clinic's real subscription once it loads.
  useEffect(() => {
    if (!data) return;
    setCurrency(data.subscription?.currency ?? data.organisation.currency ?? 'NGN');
    setCycle(data.subscription?.cycle ?? 'MONTHLY');
    setSelectedPlan((p) => p || data.organisation.plan);
    setRetention((r) => r ?? data.organisation.dataRetentionDays);
  }, [data]);

  // Paystack sends the browser back here with ?reference=… — confirm the payment with the server.
  useEffect(() => {
    const reference = params.get('reference');
    if (!reference || verifyRan.current) return;
    verifyRan.current = true;
    setBusy('verify');
    subscriptionService
      .verify(reference)
      .then((res) => {
        setData(res.overview);
        if (res.status === 'SUCCESS') toast.success('Payment confirmed — your subscription is active.');
        else if (res.status === 'FAILED') toast.error('The card payment did not go through. No charge was made.');
        else toast.info('Payment is still processing. Refresh in a moment to see the update.');
      })
      .catch((err) => toast.error(apiErrorMessage(err, 'Could not verify the payment. Please contact support.')))
      .finally(() => {
        setBusy(null);
        const next = new URLSearchParams(params);
        next.delete('reference');
        setParams(next, { replace: true });
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const trialDaysLeft = useMemo(() => {
    const ends = data?.organisation.trialEndsAt;
    if (!ends) return 0;
    return Math.max(0, Math.ceil((new Date(ends).getTime() - Date.now()) / 86400000));
  }, [data?.organisation.trialEndsAt]);

  const trialProgress = useMemo(() => {
    if (!data?.organisation.trialEndsAt || !data.subscription?.periodStart) return 0;
    const start = new Date(data.subscription.periodStart).getTime();
    const end = new Date(data.organisation.trialEndsAt).getTime();
    if (end <= start) return 0;
    return Math.min(100, Math.max(0, Math.round(((Date.now() - start) / (end - start)) * 100)));
  }, [data]);

  if (loading && !data) {
    return <PageTransition><PageLoader label="Loading your subscription…" /></PageTransition>;
  }
  if (error && !data) {
    return <PageTransition><ErrorPanel message={error} onRetry={() => { void reload(); }} /></PageTransition>;
  }
  if (!data) return null;

  const org = data.organisation;
  const sub = data.subscription;
  const status = sub?.status ?? org.status;
  const planFor = (code: string) => data.plans.find((p) => p.code === code) ?? null;
  const chosen: PublicPlan | null = planFor(selectedPlan) ?? data.currentPlan;
  const currentPlan = data.currentPlan;
  const priceFor = (plan: PublicPlan, c: Cycle, cur: Currency) => plan.price[cur][c === 'YEARLY' ? 'yearly' : 'monthly'];
  const isCurrentPlan = chosen?.code === org.plan && status === 'ACTIVE';
  const cancelledDuringTrial = status === 'CANCELLED' && sub?.cancelAtPeriodEnd === false;
  const canCancel = !!sub && ['TRIALING', 'ACTIVE', 'PAST_DUE'].includes(sub.status) && !sub.cancelAtPeriodEnd;

  const runCheckout = async () => {
    if (!chosen || busy) return;
    setPageError(null);
    setNotice(null);
    setBusy('checkout');
    try {
      const res = await subscriptionService.checkout(chosen.code, cycle, currency);
      setNotice('Redirecting you to Paystack to complete the card payment…');
      window.location.assign(res.authorizationUrl);
    } catch (err) {
      setPageError(apiErrorMessage(err, 'Could not start the card checkout. Please try again.'));
      setBusy(null);
    }
  };

  const openCancel = () => {
    const duringTrial = status === 'TRIALING' || org.status === 'TRIALING';
    setConfirm({
      title: duringTrial ? 'End your free trial now?' : 'Cancel renewal?',
      body: duringTrial
        ? 'Your trial ends immediately and your team loses access to the clinic workspace today. You would need support to reactivate it.'
        : `Your plan stays active until ${formatDate(sub?.periodEnd)} and will not renew. After that the clinic becomes read-only, and data is kept for ${org.dataRetentionDays} days.`,
      cta: duringTrial ? 'End trial' : 'Cancel renewal',
      run: async () => {
        setConfirm(null);
        setBusy('cancel');
        try {
          const fresh = await subscriptionService.cancel();
          setData(fresh);
          toast.success(duringTrial ? 'Your trial has been ended.' : `Renewal cancelled. Access continues until ${formatDate(fresh.subscription?.periodEnd)}.`);
        } catch (err) {
          toast.error(apiErrorMessage(err, 'Could not update your subscription.'));
        } finally {
          setBusy(null);
        }
      },
    });
  };

  const saveRetention = async () => {
    if (retention === null || retention === org.dataRetentionDays || busy) return;
    setBusy('retention');
    try {
      const fresh = await subscriptionService.setRetention(retention);
      setData(fresh);
      toast.success(`Data retention set to ${retention} days.`);
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not update data retention.'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <PageTransition className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold font-headline text-neutral-900 dark:text-white">Subscription &amp; Billing</h1>
          <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-1">
            {org.displayName || org.name} · <span className="font-medium text-neutral-600 dark:text-neutral-300">{org.slug}.medicore.health</span>
          </p>
        </div>
        <span className={`px-3 py-1 rounded-full text-xs font-bold ${STATUS_STYLE[status] ?? STATUS_STYLE.CANCELLED}`}>{statusLabel(status)}</span>
      </div>

      {/* Hero status card */}
      <motion.section
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease: EASE_OUT }}
        className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-primary-600 via-primary-500 to-secondary-500 p-6 sm:p-8 text-white shadow-elevation-3"
      >
        <motion.div
          className="absolute -top-16 -right-10 w-64 h-64 rounded-full bg-white/10 blur-2xl"
          animate={{ y: [0, 18, 0], scale: [1, 1.08, 1] }}
          transition={{ duration: 10, repeat: Infinity, ease: 'easeInOut' }}
        />
        <div className="relative grid gap-6 lg:grid-cols-[1.2fr_1fr]">
          <div>
            <p className="text-white/75 text-xs font-semibold uppercase tracking-wider mb-1">
              {status === 'TRIALING' ? 'Free trial' : 'Current plan'}
            </p>
            <h2 className="font-headline font-bold text-3xl mb-1">
              {currentPlan?.name ?? org.plan}
              {status === 'TRIALING' && trialDaysLeft > 0 && (
                <span className="ml-3 text-lg font-semibold text-white/85">· {trialDaysLeft} day{trialDaysLeft === 1 ? '' : 's'} left</span>
              )}
            </h2>
            <p className="text-white/80 text-sm mb-4">{currentPlan?.tagline ?? 'Your clinic plan on MediCore.'}</p>

            {status === 'TRIALING' && (
              <div>
                <div className="h-2 rounded-full bg-white/25 overflow-hidden mb-1.5">
                  <motion.div
                    className="h-full rounded-full bg-white"
                    initial={{ width: 0 }}
                    animate={{ width: `${trialProgress}%` }}
                    transition={{ duration: 1, ease: EASE_OUT }}
                  />
                </div>
                <p className="text-xs text-white/80">
                  Trial ends {formatDate(org.trialEndsAt)}. Subscribe by card before then to keep uninterrupted access.
                </p>
              </div>
            )}

            {data.accessError && (
              <div className="mt-4 rounded-xl bg-white/15 border border-white/25 px-3 py-2 text-sm">{data.accessError}</div>
            )}
            {cancelledDuringTrial && (
              <div className="mt-4 rounded-xl bg-white/15 border border-white/25 px-3 py-2 text-sm">
                This subscription was ended. Contact {data.supportEmail} to reactivate your clinic.
              </div>
            )}
            {sub?.cancelAtPeriodEnd && (
              <div className="mt-4 rounded-xl bg-white/15 border border-white/25 px-3 py-2 text-sm">
                Renewal is cancelled — access continues until {formatDate(sub.periodEnd)}.
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3 self-start">
            <div className="rounded-2xl bg-white/15 backdrop-blur-sm p-4">
              <p className="text-[11px] uppercase tracking-wider text-white/70 mb-1">{status === 'TRIALING' ? 'Billed after trial' : 'Next billing'}</p>
              <p className="font-bold text-lg">{currentPlan ? formatMoney(priceFor(currentPlan, sub?.cycle ?? 'MONTHLY', sub?.currency ?? currency), sub?.currency ?? currency) : '—'}</p>
              <p className="text-xs text-white/75">{formatDate(sub?.periodEnd ?? org.trialEndsAt)}</p>
            </div>
            <div className="rounded-2xl bg-white/15 backdrop-blur-sm p-4">
              <p className="text-[11px] uppercase tracking-wider text-white/70 mb-1">Cycle</p>
              <p className="font-bold text-lg">{sub?.cycle === 'YEARLY' ? 'Yearly' : 'Monthly'}</p>
              <p className="text-xs text-white/75">Card via Paystack</p>
            </div>
          </div>
        </div>
      </motion.section>

      {/* Usage against plan limits */}
      <Reveal>
        <div className="grid sm:grid-cols-3 gap-4">
          <UsageBar label="Doctors" icon="🩺" used={data.usage.doctors.used} limit={data.usage.doctors.limit} color="bg-gradient-to-r from-primary-500 to-secondary-500" />
          <UsageBar label="Staff seats" icon="👥" used={data.usage.staff.used} limit={data.usage.staff.limit} color="bg-gradient-to-r from-purple-500 to-indigo-500" />
          <UsageBar label="Patient records" icon="📁" used={data.usage.patients.used} limit={data.usage.patients.limit} color="bg-gradient-to-r from-orange-500 to-amber-400" />
        </div>
      </Reveal>

      {/* Plans */}
      <Reveal delay={0.05}>
        <section className="rounded-2xl border border-neutral-200/80 dark:border-neutral-700/60 bg-white/80 dark:bg-neutral-900/60 p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
            <div>
              <h2 className="font-headline font-bold text-lg text-neutral-900 dark:text-white">Plans &amp; pricing</h2>
              <p className="text-sm text-neutral-500 dark:text-neutral-400">Pick a plan, then pay securely by card. Changes apply immediately.</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-xl bg-neutral-100 dark:bg-neutral-800 p-1">
                {(['MONTHLY', 'YEARLY'] as Cycle[]).map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setCycle(c)}
                    className={`relative px-3.5 py-1.5 rounded-lg text-xs font-semibold ${cycle === c ? 'text-white' : 'text-neutral-600 dark:text-neutral-300'}`}
                  >
                    {cycle === c && <motion.span layoutId="sub-cycle" className="absolute inset-0 rounded-lg bg-gradient-to-r from-primary-500 to-secondary-500" />}
                    <span className="relative">{c === 'MONTHLY' ? 'Monthly' : 'Yearly · −2 months'}</span>
                  </button>
                ))}
              </div>
              <div className="inline-flex rounded-xl bg-neutral-100 dark:bg-neutral-800 p-1">
                {(['NGN', 'USD'] as Currency[]).map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setCurrency(c)}
                    className={`relative px-3.5 py-1.5 rounded-lg text-xs font-semibold ${currency === c ? 'text-white' : 'text-neutral-600 dark:text-neutral-300'}`}
                  >
                    {currency === c && <motion.span layoutId="sub-currency" className="absolute inset-0 rounded-lg bg-primary-600" />}
                    <span className="relative">{c === 'NGN' ? '₦ NGN' : '$ USD'}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {!data.checkoutEnabled && (
            <div className="mb-5 rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 px-4 py-3 text-sm text-amber-800 dark:text-amber-200">
              Card payments are not live on this server yet. You can still pick a plan — once payments are enabled you will be able to pay by card here, or contact{' '}
              <a href={`mailto:${data.supportEmail}`} className="font-semibold underline">{data.supportEmail}</a> to arrange activation.
            </div>
          )}
          {pageError && (
            <div className="mb-5 rounded-xl bg-error-50 dark:bg-error-900/30 border border-error-200 dark:border-error-800 px-4 py-3 text-sm text-error-700 dark:text-error-300">
              {pageError}
            </div>
          )}
          {notice && (
            <div className="mb-5 rounded-xl bg-primary-50 dark:bg-primary-900/20 border border-primary-200 dark:border-primary-800 px-4 py-3 text-sm text-primary-700 dark:text-primary-200 flex items-center gap-2">
              <span className="w-4 h-4 border-2 border-primary-400/40 border-t-primary-500 rounded-full animate-spin" />
              {notice}
            </div>
          )}

          <div className="grid md:grid-cols-3 gap-4 items-stretch">
            {data.plans.map((plan, i) => {
              const active = plan.code === selectedPlan;
              const isCurrent = plan.code === org.plan && status === 'ACTIVE';
              const popular = data.plans.length > 2 && i === 1;
              return (
                <motion.button
                  key={plan.code}
                  type="button"
                  onClick={() => setSelectedPlan(plan.code)}
                  whileHover={{ y: -3 }}
                  whileTap={{ scale: 0.985 }}
                  className={`relative text-left rounded-2xl p-5 border-2 flex flex-col transition-shadow bg-white dark:bg-neutral-900/70 ${active ? 'border-primary-500 shadow-elevation-3' : 'border-neutral-200/80 dark:border-neutral-700/60 hover:border-primary-300 shadow-elevation-1'}`}
                >
                  {popular && !isCurrent && (
                    <span className="absolute -top-3 left-1/2 -translate-x-1/2 px-3 py-0.5 rounded-full bg-gradient-to-r from-primary-500 to-secondary-500 text-white text-[11px] font-bold whitespace-nowrap">Most popular</span>
                  )}
                  {isCurrent && (
                    <span className="absolute -top-3 left-1/2 -translate-x-1/2 px-3 py-0.5 rounded-full bg-secondary-600 text-white text-[11px] font-bold whitespace-nowrap">Current plan</span>
                  )}
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-headline font-bold text-lg text-neutral-900 dark:text-white">{plan.name}</p>
                      <p className="text-xs text-neutral-500 dark:text-neutral-400">{plan.tagline}</p>
                    </div>
                    <motion.span animate={{ scale: active ? 1 : 0.5, opacity: active ? 1 : 0 }} className="mt-1 w-6 h-6 rounded-full bg-primary-500 text-white text-xs flex items-center justify-center flex-shrink-0">✓</motion.span>
                  </div>
                  <div className="mt-4 mb-3">
                    <AnimatePresence mode="popLayout">
                      <motion.p key={`${currency}-${cycle}`} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} className="text-2xl font-bold font-headline text-neutral-900 dark:text-white">
                        {formatMoney(priceFor(plan, cycle, currency), currency)}
                      </motion.p>
                    </AnimatePresence>
                    <p className="text-xs text-neutral-500 dark:text-neutral-400">{cycle === 'YEARLY' ? 'per year' : 'per month'}</p>
                  </div>
                  <ul className="space-y-1.5 text-[13px] text-neutral-600 dark:text-neutral-300 flex-1">
                    {(plan.features ?? []).map((f) => (
                      <li key={f} className="flex items-start gap-1.5">
                        <svg className="w-4 h-4 mt-0.5 text-secondary-500 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" /></svg>
                        {FEATURE_LABELS[f] ?? f}
                      </li>
                    ))}
                  </ul>
                  <div className="mt-4 pt-3 border-t border-neutral-100 dark:border-neutral-800 text-[11px] text-neutral-500 dark:text-neutral-400">
                    {compact(plan.limits.doctors)} doctors · {compact(plan.limits.staff)} staff · {compact(plan.limits.patients)} patients
                  </div>
                </motion.button>
              );
            })}
          </div>

          {chosen && (
            <div className="mt-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl bg-primary-50/70 dark:bg-primary-900/20 border border-primary-100 dark:border-primary-800/60 p-4">
              <div className="text-sm text-neutral-700 dark:text-neutral-200">
                <span className="font-semibold">{chosen.name}</span> · {cycle === 'MONTHLY' ? 'Monthly' : 'Yearly'} ·{' '}
                <span className="font-semibold">{formatMoney(priceFor(chosen, cycle, currency), currency)}</span>
                {status === 'TRIALING' ? ' after your trial' : isCurrentPlan ? ' per renewal' : ' due today'}
              </div>
              <motion.button
                type="button"
                onClick={runCheckout}
                disabled={!data.checkoutEnabled || busy !== null}
                whileHover={data.checkoutEnabled && !busy ? { scale: 1.02 } : undefined}
                whileTap={data.checkoutEnabled && !busy ? { scale: 0.98 } : undefined}
                className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl font-bold text-white bg-gradient-to-r from-primary-500 to-secondary-500 hover:from-primary-600 hover:to-secondary-600 shadow-elevation-2 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {busy === 'checkout' ? (
                  <><span className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" /> Starting checkout…</>
                ) : (
                  <>
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z" /></svg>
                    {isCurrentPlan ? 'Renew now by card' : `Pay by card · ${formatMoney(priceFor(chosen, cycle, currency), currency)}`}
                  </>
                )}
              </motion.button>
            </div>
          )}
        </section>
      </Reveal>

      <div className="grid lg:grid-cols-[1.15fr_1fr] gap-6">
        {/* Payments history */}
        <Reveal delay={0.05}>
          <section className="rounded-2xl border border-neutral-200/80 dark:border-neutral-700/60 bg-white/80 dark:bg-neutral-900/60 p-5 sm:p-6 h-full">
            <h2 className="font-headline font-bold text-lg text-neutral-900 dark:text-white mb-1">Payment history</h2>
            <p className="text-sm text-neutral-500 dark:text-neutral-400 mb-4">Card payments and receipts for this clinic.</p>
            {busy === 'verify' && <div className="text-xs text-primary-600 dark:text-primary-400 mb-3">Confirming your latest payment…</div>}
            {data.payments.length === 0 ? (
              <div className="rounded-xl border border-dashed border-neutral-300 dark:border-neutral-700 p-6 text-center text-sm text-neutral-500 dark:text-neutral-400">
                No payments yet. Your {data.trialDays}-day free trial started {formatDate(sub?.periodStart ?? undefined)}.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-[11px] uppercase tracking-wider text-neutral-400">
                      <th className="py-2 pr-3 font-semibold">Date</th>
                      <th className="py-2 pr-3 font-semibold">Reference</th>
                      <th className="py-2 pr-3 font-semibold">Amount</th>
                      <th className="py-2 font-semibold">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.payments.map((p) => (
                      <tr key={p.id} className="border-t border-neutral-100 dark:border-neutral-800">
                        <td className="py-2.5 pr-3 text-neutral-600 dark:text-neutral-300 whitespace-nowrap">{formatDate(p.paidAt ?? p.createdAt)}</td>
                        <td className="py-2.5 pr-3 font-mono text-[11px] text-neutral-500 dark:text-neutral-400 break-all">{p.reference}</td>
                        <td className="py-2.5 pr-3 font-semibold text-neutral-900 dark:text-white whitespace-nowrap">{formatMoney(p.amount, p.currency)}</td>
                        <td className="py-2.5"><span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${STATUS_STYLE[p.status] ?? STATUS_STYLE.PENDING}`}>{statusLabel(p.status)}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </Reveal>

        {/* Retention + cancel */}
        <Reveal delay={0.1}>
          <div className="space-y-6">
            <section className="rounded-2xl border border-neutral-200/80 dark:border-neutral-700/60 bg-white/80 dark:bg-neutral-900/60 p-5 sm:p-6">
              <h2 className="font-headline font-bold text-lg text-neutral-900 dark:text-white mb-1">Data retention</h2>
              <p className="text-sm text-neutral-500 dark:text-neutral-400 mb-4">
                If your subscription ends, how long should we keep your clinic's records before permanent deletion?
              </p>
              <div className="flex flex-wrap gap-2 mb-4">
                {data.retentionOptions.map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setRetention(d)}
                    className={`relative px-4 py-2 rounded-xl text-sm font-semibold border transition-colors ${retention === d ? 'border-primary-500 text-primary-700 dark:text-primary-300 bg-primary-50 dark:bg-primary-900/20' : 'border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 hover:border-primary-300'}`}
                  >
                    {d} days
                  </button>
                ))}
              </div>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 mb-4">
                Currently keeping records for <strong className="text-neutral-700 dark:text-neutral-200">{org.dataRetentionDays} days</strong> after cancellation.
              </p>
              <button
                type="button"
                onClick={saveRetention}
                disabled={retention === null || retention === org.dataRetentionDays || busy !== null}
                className="px-5 py-2.5 rounded-xl font-semibold text-sm text-white bg-primary-600 hover:bg-primary-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                {busy === 'retention' ? 'Saving…' : 'Save retention'}
              </button>
            </section>

            {canCancel && (
              <section className="rounded-2xl border border-error-100 dark:border-error-900/60 bg-error-50/40 dark:bg-error-900/10 p-5 sm:p-6">
                <h2 className="font-headline font-bold text-base text-neutral-900 dark:text-white mb-1">
                  {status === 'TRIALING' ? 'Cancel free trial' : 'Cancel renewal'}
                </h2>
                <p className="text-sm text-neutral-500 dark:text-neutral-400 mb-4">
                  {status === 'TRIALING'
                    ? 'Ends your trial immediately and switches the clinic workspace off.'
                    : `Stops future billing. Access continues until ${formatDate(sub?.periodEnd)}.`}
                </p>
                <button
                  type="button"
                  onClick={openCancel}
                  disabled={busy !== null}
                  className="px-5 py-2.5 rounded-xl font-semibold text-sm text-error-700 dark:text-error-300 border border-error-200 dark:border-error-800 bg-white dark:bg-neutral-900 hover:bg-error-50 dark:hover:bg-error-900/20 disabled:opacity-50 transition-colors"
                >
                  {status === 'TRIALING' ? 'End trial…' : 'Cancel renewal…'}
                </button>
              </section>
            )}
          </div>
        </Reveal>
      </div>

      {/* Confirm dialog */}
      <AnimatePresence>
        {confirm && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
            onClick={() => setConfirm(null)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.22, ease: EASE_OUT }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-2xl bg-white dark:bg-neutral-900 p-6 shadow-elevation-4 border border-neutral-200/70 dark:border-neutral-700/60"
            >
              <h3 className="font-headline font-bold text-lg text-neutral-900 dark:text-white mb-2">{confirm.title}</h3>
              <p className="text-sm text-neutral-600 dark:text-neutral-300 mb-6">{confirm.body}</p>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setConfirm(null)} className="px-4 py-2.5 rounded-xl text-sm font-semibold text-neutral-700 dark:text-neutral-200 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-colors">
                  Keep my plan
                </button>
                <button type="button" onClick={confirm.run} className="px-4 py-2.5 rounded-xl text-sm font-bold text-white bg-error-600 hover:bg-error-700 transition-colors">
                  {confirm.cta}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <ToastContainer toasts={toast.toasts} onClose={toast.removeToast} />
    </PageTransition>
  );
};

export default SubscriptionPage;
