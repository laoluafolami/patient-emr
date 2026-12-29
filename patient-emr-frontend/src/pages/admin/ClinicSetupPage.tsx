import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApi } from '../../hooks/useApi';
import { useAuth } from '../../context/AuthContext';
import { useToast, ToastContainer } from '../../components/Toast';
import {
  AnimatePresence,
  EASE_OUT,
  ErrorPanel,
  PageLoader,
  PageTransition,
  Reveal,
  motion,
} from '../../components/motion';
import {
  InviteLinkResponse,
  OrganisationInfo,
  Role,
  StaffInvite,
  inviteService,
  organisationService,
  userService,
} from '../../services/emrService';
import { apiErrorMessage, formatDate, formatMoney, subscriptionService } from '../../services/saasService';
import { copyText } from '../../utils/clipboard';

interface SetupBundle {
  org: OrganisationInfo;
  invites: StaffInvite[];
  teamCount: number;
  patients: number;
  subscription: Awaited<ReturnType<typeof subscriptionService.overview>>;
}

const SWATCHES = ['#3A7BC8', '#0E9F6E', '#7C3AED', '#EA580C', '#DB2777', '#0F766E', '#B45309', '#1D4ED8'];

const ROLES: { value: Role; label: string }[] = [
  { value: 'DOCTOR', label: 'Doctor' },
  { value: 'NURSE', label: 'Nurse' },
  { value: 'FRONT_DESK', label: 'Front desk' },
  { value: 'LAB_TECHNICIAN', label: 'Laboratory' },
  { value: 'ACCOUNTS', label: 'Accounts' },
  { value: 'PHARMACIST', label: 'Pharmacy' },
];

const StepBadge: React.FC<{ index: number; done: boolean }> = ({ index, done }) => (
  <motion.span
    initial={{ scale: 0.6, opacity: 0 }}
    animate={{ scale: 1, opacity: 1 }}
    transition={{ delay: index * 0.06, type: 'spring', stiffness: 320, damping: 20 }}
    className={`flex-shrink-0 w-9 h-9 rounded-xl flex items-center justify-center font-bold text-sm shadow-elevation-1 ${
      done ? 'bg-gradient-to-br from-secondary-500 to-secondary-600 text-white' : 'bg-gradient-to-br from-primary-500 to-primary-600 text-white'
    }`}
  >
    {done ? '✓' : index + 1}
  </motion.span>
);

const CheckItem: React.FC<{ ok: boolean; children: React.ReactNode }> = ({ ok, children }) => (
  <li className="flex items-center gap-2 text-sm text-neutral-600 dark:text-neutral-300">
    <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-bold ${ok ? 'bg-secondary-500 text-white' : 'border border-neutral-300 dark:border-neutral-600 text-transparent'}`}>✓</span>
    {children}
  </li>
);

const ClinicSetupPage: React.FC = () => {
  const { user, refreshUser } = useAuth();
  const toast = useToast();

  const { data, loading, error, reload, setData } = useApi<SetupBundle>(async () => {
    const [org, invites, staff, patients, subscription] = await Promise.all([
      organisationService.get(),
      inviteService.list().catch(() => [] as StaffInvite[]),
      userService.list({ limit: 1 }).catch(() => ({ users: [], total: 0 })),
      userService.list({ role: 'PATIENT', limit: 1 }).catch(() => ({ users: [], total: 0 })),
      subscriptionService.overview().catch(() => null),
    ]);
    return {
      org,
      invites: invites.filter((i) => i.status === 'PENDING'),
      teamCount: staff.total ?? staff.users.length,
      patients: patients.total ?? patients.users.length,
      subscription: subscription as SetupBundle['subscription'],
    };
  }, []);

  const [name, setName] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  const [primaryColor, setPrimaryColor] = useState(SWATCHES[0]);
  const [profileSaved, setProfileSaved] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);

  useEffect(() => {
    if (!data) return;
    setName(data.org.name);
    setDisplayName(data.org.displayName || data.org.name);
    setLogoUrl(data.org.logoUrl || '');
    setPrimaryColor(data.org.primaryColor || SWATCHES[0]);
  }, [data]);

  // Quick-invite team member
  const [inv, setInv] = useState({ firstName: '', lastName: '', email: '', role: 'DOCTOR' as Role });
  const [inviting, setInviting] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [inviteResult, setInviteResult] = useState<InviteLinkResponse | null>(null);

  const profileDirty = useMemo(() => {
    if (!data) return false;
    return (
      name.trim() !== data.org.name ||
      displayName.trim() !== (data.org.displayName || data.org.name) ||
      logoUrl.trim() !== (data.org.logoUrl || '') ||
      primaryColor !== (data.org.primaryColor || SWATCHES[0])
    );
  }, [data, name, displayName, logoUrl, primaryColor]);

  if (loading && !data) {
    return <PageTransition><PageLoader label="Preparing your clinic setup…" /></PageTransition>;
  }
  if (error && !data) {
    return <PageTransition><ErrorPanel message={error} onRetry={() => { void reload(); }} /></PageTransition>;
  }
  if (!data) return null;

  const { org, invites, teamCount, patients, subscription } = data;
  const plan = subscription?.currentPlan ?? null;
  const status = subscription?.subscription?.status ?? subscription?.organisation.status ?? 'TRIALING';
  const trialEndsAt = subscription?.organisation.trialEndsAt ?? null;
  const trialDaysLeft = trialEndsAt ? Math.max(0, Math.ceil((new Date(trialEndsAt).getTime() - Date.now()) / 86400000)) : 0;

  const stepProfileDone = profileSaved || Boolean(org.logoUrl) || primaryColor !== SWATCHES[0];
  const stepTeamDone = invites.length > 0 || teamCount > 1;
  const stepPlanDone = status === 'ACTIVE';
  const stepPatientsDone = patients > 0;
  const stepSecurityDone = Boolean(user?.mfaEnabled);
  const checklist = [stepProfileDone, stepTeamDone, stepPlanDone, stepPatientsDone, stepSecurityDone];
  const doneCount = checklist.filter(Boolean).length;
  const progress = Math.round((doneCount / checklist.length) * 100);

  const handleSaveProfile = async () => {
    if (savingProfile || !profileDirty) return;
    if (name.trim().length < 2) {
      toast.error('Clinic name must be at least 2 characters.');
      return;
    }
    setSavingProfile(true);
    try {
      const res = await organisationService.update({
        name: name.trim(),
        displayName: displayName.trim() || name.trim(),
        logoUrl: logoUrl.trim() || null,
        primaryColor,
      });
      setData((prev) => (prev ? { ...prev, org: res.data.organisation } : prev));
      setProfileSaved(true);
      toast.success('Clinic profile updated.');
      void refreshUser();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not save the clinic profile.'));
    } finally {
      setSavingProfile(false);
    }
  };

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inviting) return;
    setInviteError(null);
    if (!inv.firstName.trim() || !inv.lastName.trim() || !inv.email.trim()) {
      setInviteError('First name, last name and email are required.');
      return;
    }
    setInviting(true);
    try {
      const res = await inviteService.create({
        firstName: inv.firstName.trim(),
        lastName: inv.lastName.trim(),
        email: inv.email.trim(),
        role: inv.role,
      });
      setInviteResult(res.data);
      setInv({ firstName: '', lastName: '', email: '', role: inv.role });
      toast.success(`Invite created for ${res.data.invite.email}.`);
      void reload();
    } catch (err) {
      setInviteError(apiErrorMessage(err, 'Could not create the invite.'));
    } finally {
      setInviting(false);
    }
  };

  const copyLink = async (url: string) => {
    if (await copyText(url)) toast.success('Invite link copied.');
    else toast.error('Could not copy automatically — select and copy the link manually.');
  };

  return (
    <PageTransition className="space-y-6 max-w-5xl mx-auto">
      {/* Hero */}
      <motion.section
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease: EASE_OUT }}
        className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-primary-600 via-primary-500 to-secondary-500 p-6 sm:p-8 text-white shadow-elevation-3"
      >
        <motion.div
          className="absolute -bottom-20 -right-10 w-72 h-72 rounded-full bg-white/10 blur-2xl"
          animate={{ scale: [1, 1.12, 1], x: [0, -14, 0] }}
          transition={{ duration: 11, repeat: Infinity, ease: 'easeInOut' }}
        />
        <div className="relative flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-xl">
            <p className="text-white/75 text-xs font-semibold uppercase tracking-wider mb-1">Clinic setup</p>
            <h1 className="font-headline font-bold text-2xl sm:text-3xl mb-2">Welcome, {org.displayName || org.name} 🎉</h1>
            <p className="text-white/85 text-sm">
              Your workspace is live at <span className="font-mono font-semibold">{org.slug}.medicore.health</span>. {doneCount === checklist.length ? 'Every setup step is complete — your clinic is ready.' : `Finish these ${checklist.length - doneCount} remaining step${checklist.length - doneCount === 1 ? '' : 's'} to get your team seeing patients.`}
            </p>
          </div>
          <div className="rounded-2xl bg-white/15 backdrop-blur-sm px-5 py-4 text-center min-w-[150px]">
            <p className="text-[11px] uppercase tracking-wider text-white/70 mb-1">Setup progress</p>
            <p className="text-3xl font-bold font-headline">{progress}%</p>
            <div className="h-1.5 rounded-full bg-white/25 overflow-hidden mt-2">
              <motion.div className="h-full bg-white rounded-full" initial={{ width: 0 }} animate={{ width: `${progress}%` }} transition={{ duration: 0.9, ease: EASE_OUT }} />
            </div>
          </div>
        </div>
      </motion.section>

      {/* 1. Clinic profile */}
      <Reveal>
        <section className="rounded-2xl border border-neutral-200/80 dark:border-neutral-700/60 bg-white/80 dark:bg-neutral-900/60 p-5 sm:p-6">
          <div className="flex items-start gap-4">
            <StepBadge index={0} done={stepProfileDone} />
            <div className="flex-1 min-w-0">
              <h2 className="font-headline font-bold text-lg text-neutral-900 dark:text-white">Brand your clinic</h2>
              <p className="text-sm text-neutral-500 dark:text-neutral-400 mb-5">Set your clinic's name, logo and brand colour. They appear across the portal, on patient documents and in the sidebar.</p>

              <div className="grid gap-4 md:grid-cols-[auto_1fr]">
                {/* Live preview */}
                <div className="w-full md:w-56 rounded-2xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950/40 p-4">
                  <p className="text-[11px] uppercase tracking-wider text-neutral-400 mb-3">Preview</p>
                  <div className="flex items-center gap-3">
                    <motion.div
                      layout
                      className="w-12 h-12 rounded-2xl flex items-center justify-center text-white font-bold text-lg overflow-hidden shadow-elevation-2"
                      style={{ backgroundColor: primaryColor }}
                    >
                      {logoUrl.trim() ? (
                        <img src={logoUrl.trim()} alt="Logo preview" className="w-full h-full object-cover" onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }} />
                      ) : (
                        (displayName || name || 'C').trim().charAt(0).toUpperCase()
                      )}
                    </motion.div>
                    <div className="min-w-0">
                      <p className="font-bold text-sm text-neutral-900 dark:text-white truncate">{displayName || name || 'Your clinic'}</p>
                      <p className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">{org.slug}.medicore.health</p>
                    </div>
                  </div>
                  <div className="mt-4 h-2 rounded-full" style={{ background: `linear-gradient(90deg, ${primaryColor}, ${primaryColor}88)` }} />
                </div>

                <div className="space-y-4">
                  <div className="grid sm:grid-cols-2 gap-4">
                    <label className="block">
                      <span className="text-xs font-semibold text-neutral-600 dark:text-neutral-300">Clinic name</span>
                      <input value={name} onChange={(e) => setName(e.target.value)} className="mt-1 w-full rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-3 py-2.5 text-sm text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-primary-400/50" placeholder="St Mary's Clinic" />
                    </label>
                    <label className="block">
                      <span className="text-xs font-semibold text-neutral-600 dark:text-neutral-300">Display name</span>
                      <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} className="mt-1 w-full rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-3 py-2.5 text-sm text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-primary-400/50" placeholder="Shown on the dashboard" />
                    </label>
                  </div>
                  <label className="block">
                    <span className="text-xs font-semibold text-neutral-600 dark:text-neutral-300">Logo URL <span className="font-normal text-neutral-400">(optional)</span></span>
                    <input value={logoUrl} onChange={(e) => setLogoUrl(e.target.value)} className="mt-1 w-full rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-3 py-2.5 text-sm text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-primary-400/50" placeholder="https://…/logo.png" />
                  </label>
                  <div>
                    <span className="text-xs font-semibold text-neutral-600 dark:text-neutral-300">Brand colour</span>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {SWATCHES.map((c) => (
                        <motion.button
                          key={c}
                          type="button"
                          onClick={() => setPrimaryColor(c)}
                          whileHover={{ scale: 1.12 }}
                          whileTap={{ scale: 0.94 }}
                          aria-label={`Colour ${c}`}
                          className={`w-8 h-8 rounded-full flex items-center justify-center ${primaryColor === c ? 'ring-2 ring-offset-2 ring-neutral-900 dark:ring-white dark:ring-offset-neutral-900' : ''}`}
                          style={{ backgroundColor: c }}
                        >
                          {primaryColor === c && <span className="text-white text-xs font-bold">✓</span>}
                        </motion.button>
                      ))}
                      <label className="inline-flex items-center gap-2 text-xs text-neutral-500 dark:text-neutral-400 cursor-pointer">
                        <input type="color" value={primaryColor} onChange={(e) => setPrimaryColor(e.target.value)} className="w-8 h-8 rounded-lg border-0 bg-transparent p-0 cursor-pointer" />
                        Custom
                      </label>
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <motion.button
                      type="button"
                      onClick={handleSaveProfile}
                      disabled={!profileDirty || savingProfile}
                      whileHover={profileDirty ? { scale: 1.02 } : undefined}
                      whileTap={profileDirty ? { scale: 0.98 } : undefined}
                      className="px-5 py-2.5 rounded-xl font-semibold text-sm text-white bg-gradient-to-r from-primary-500 to-secondary-500 disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      {savingProfile ? 'Saving…' : profileDirty ? 'Save clinic profile' : 'Profile saved'}
                    </motion.button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>
      </Reveal>

      {/* 2. Invite team */}
      <Reveal delay={0.05}>
        <section className="rounded-2xl border border-neutral-200/80 dark:border-neutral-700/60 bg-white/80 dark:bg-neutral-900/60 p-5 sm:p-6">
          <div className="flex items-start gap-4">
            <StepBadge index={1} done={stepTeamDone} />
            <div className="flex-1 min-w-0">
              <h2 className="font-headline font-bold text-lg text-neutral-900 dark:text-white">Invite your team</h2>
              <p className="text-sm text-neutral-500 dark:text-neutral-400 mb-5">
                Send secure invite links to doctors, nurses and front-desk staff. They set their own password and sign in with two-factor authentication.
                {teamCount > 1 && <span className="ml-1 text-secondary-600 dark:text-secondary-400 font-medium">Your team has {teamCount} members.</span>}
              </p>
              <form onSubmit={handleInvite} className="grid sm:grid-cols-[1fr_1fr_1.3fr_auto_auto] gap-2 items-end">
                <input value={inv.firstName} onChange={(e) => setInv({ ...inv, firstName: e.target.value })} placeholder="First name" className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-3 py-2.5 text-sm text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-primary-400/50" />
                <input value={inv.lastName} onChange={(e) => setInv({ ...inv, lastName: e.target.value })} placeholder="Last name" className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-3 py-2.5 text-sm text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-primary-400/50" />
                <input type="email" value={inv.email} onChange={(e) => setInv({ ...inv, email: e.target.value })} placeholder="name@clinic.com" className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-3 py-2.5 text-sm text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-primary-400/50" />
                <select value={inv.role} onChange={(e) => setInv({ ...inv, role: e.target.value as Role })} className="rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-3 py-2.5 text-sm text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-primary-400/50">
                  {ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                </select>
                <button type="submit" disabled={inviting} className="px-5 py-2.5 rounded-xl font-semibold text-sm text-white bg-primary-600 hover:bg-primary-700 disabled:opacity-50 whitespace-nowrap">
                  {inviting ? 'Sending…' : 'Send invite'}
                </button>
              </form>
              <AnimatePresence>
                {inviteError && (
                  <motion.p initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="mt-3 text-sm text-error-600 dark:text-error-400">
                    {inviteError}
                  </motion.p>
                )}
                {inviteResult && (
                  <motion.div
                    initial={{ opacity: 0, y: 8, height: 0 }}
                    animate={{ opacity: 1, y: 0, height: 'auto' }}
                    exit={{ opacity: 0, y: -8 }}
                    className="mt-4 rounded-xl bg-secondary-50 dark:bg-secondary-900/20 border border-secondary-200 dark:border-secondary-800 p-4"
                  >
                    <p className="text-sm font-semibold text-secondary-800 dark:text-secondary-200">Invite link for {inviteResult.invite.firstName} {inviteResult.invite.lastName} ({inviteResult.invite.email})</p>
                    <p className="mt-1 text-xs text-secondary-700/80 dark:text-secondary-300/80">Expires in {inviteResult.expiresInHours} hours. Share it over a trusted channel.</p>
                    <div className="mt-2 flex flex-col sm:flex-row gap-2">
                      <p className="flex-1 font-mono text-xs text-neutral-700 dark:text-neutral-200 break-all select-all bg-white dark:bg-neutral-800 border border-secondary-200 dark:border-secondary-800 rounded-lg px-2.5 py-2">{inviteResult.inviteUrl}</p>
                      <button type="button" onClick={() => copyLink(inviteResult.inviteUrl)} className="px-3 py-2 rounded-lg text-xs font-semibold text-white bg-secondary-600 hover:bg-secondary-700 whitespace-nowrap">Copy link</button>
                    </div>
                    {inviteResult.emailPreviewUrl && (
                      <a
                        href={inviteResult.emailPreviewUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-2 inline-block text-[11px] font-semibold text-secondary-700 dark:text-secondary-300 underline underline-offset-2 hover:text-secondary-800"
                      >
                        ✉️ Dev mode: view the email in the test inbox ↗
                      </a>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
              {invites.length > 0 && (
                <ul className="mt-4 divide-y divide-neutral-100 dark:divide-neutral-800 rounded-xl border border-neutral-100 dark:border-neutral-800">
                  {invites.slice(0, 4).map((i) => (
                    <li key={i.id} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm">
                      <span className="min-w-0 truncate text-neutral-700 dark:text-neutral-200">{i.firstName} {i.lastName} <span className="text-neutral-400">· {i.email}</span></span>
                      <span className="text-xs text-neutral-400 whitespace-nowrap">{i.role.charAt(0) + i.role.slice(1).toLowerCase()} · expires {formatDate(i.expiresAt)}</span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-3 text-xs text-neutral-500 dark:text-neutral-400">
                Need to resend, revoke or manage existing staff? <Link to="/admin/users" className="font-semibold text-primary-600 dark:text-primary-400 hover:underline">Go to User management →</Link>
              </p>
            </div>
          </div>
        </section>
      </Reveal>

      {/* 3. Plan */}
      <Reveal delay={0.1}>
        <section className="rounded-2xl border border-neutral-200/80 dark:border-neutral-700/60 bg-white/80 dark:bg-neutral-900/60 p-5 sm:p-6">
          <div className="flex items-start gap-4">
            <StepBadge index={2} done={stepPlanDone} />
            <div className="flex-1 min-w-0">
              <h2 className="font-headline font-bold text-lg text-neutral-900 dark:text-white">Your plan &amp; free trial</h2>
              <p className="text-sm text-neutral-500 dark:text-neutral-400 mb-4">You are on the <strong className="text-neutral-700 dark:text-neutral-200">{plan?.name ?? org.plan}</strong> plan. Nothing is charged during your {subscription?.trialDays ?? 30}-day trial.</p>
              <div className="grid sm:grid-cols-3 gap-3 mb-4">
                <div className="rounded-xl bg-neutral-50 dark:bg-neutral-950/40 border border-neutral-100 dark:border-neutral-800 p-3">
                  <p className="text-[11px] uppercase tracking-wider text-neutral-400 mb-0.5">Status</p>
                  <p className="font-bold text-sm text-neutral-900 dark:text-white">{status === 'TRIALING' ? `Trialing · ${trialDaysLeft} days left` : status === 'ACTIVE' ? 'Active' : status.charAt(0) + status.slice(1).toLowerCase()}</p>
                  {trialEndsAt && status === 'TRIALING' && <p className="text-[11px] text-neutral-500 mt-0.5">Trial ends {formatDate(trialEndsAt)}</p>}
                </div>
                <div className="rounded-xl bg-neutral-50 dark:bg-neutral-950/40 border border-neutral-100 dark:border-neutral-800 p-3">
                  <p className="text-[11px] uppercase tracking-wider text-neutral-400 mb-0.5">After the trial</p>
                  <p className="font-bold text-sm text-neutral-900 dark:text-white">{plan ? formatMoney(plan.price[org.currency === 'USD' ? 'USD' : 'NGN'][subscription?.subscription?.cycle === 'YEARLY' ? 'yearly' : 'monthly'], org.currency === 'USD' ? 'USD' : 'NGN') : '—'}</p>
                  <p className="text-[11px] text-neutral-500 mt-0.5">{subscription?.subscription?.cycle === 'YEARLY' ? 'per year' : 'per month'} · card only</p>
                </div>
                <div className="rounded-xl bg-neutral-50 dark:bg-neutral-950/40 border border-neutral-100 dark:border-neutral-800 p-3">
                  <p className="text-[11px] uppercase tracking-wider text-neutral-400 mb-0.5">Included</p>
                  <p className="font-bold text-sm text-neutral-900 dark:text-white">{plan ? `${plan.limits.doctors} doctors · ${plan.limits.staff} staff` : '—'}</p>
                  <p className="text-[11px] text-neutral-500 mt-0.5">{plan ? `${(plan.limits.patients ?? 0).toLocaleString()} patient records` : ''}</p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Link to="/admin/subscription" className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl font-semibold text-sm text-white bg-gradient-to-r from-primary-500 to-secondary-500 hover:from-primary-600 hover:to-secondary-600 transition-all">
                  {stepPlanDone ? 'Manage subscription' : 'Pay by card & activate now'} →
                </Link>
                <Link to="/admin/subscription" className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl font-semibold text-sm text-neutral-700 dark:text-neutral-200 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-colors">
                  Compare plans
                </Link>
              </div>
            </div>
          </div>
        </section>
      </Reveal>

      {/* 4. Go live checklist */}
      <Reveal delay={0.15}>
        <section className="rounded-2xl border border-neutral-200/80 dark:border-neutral-700/60 bg-white/80 dark:bg-neutral-900/60 p-5 sm:p-6">
          <div className="flex items-start gap-4">
            <StepBadge index={3} done={stepPatientsDone} />
            <div className="flex-1 min-w-0">
              <h2 className="font-headline font-bold text-lg text-neutral-900 dark:text-white">Open your clinic</h2>
              <p className="text-sm text-neutral-500 dark:text-neutral-400 mb-4">A quick checklist before your first patient walks in.</p>
              <ul className="grid sm:grid-cols-2 gap-2.5 mb-5">
                <CheckItem ok={stepProfileDone}>Clinic name, logo &amp; brand colour set</CheckItem>
                <CheckItem ok={stepTeamDone}>At least one team member invited</CheckItem>
                <CheckItem ok={stepPlanDone}>{stepPlanDone ? 'Paid plan activated' : `Paid plan activated — currently ${status === 'TRIALING' ? `on trial${trialDaysLeft > 0 ? `, ${trialDaysLeft} day${trialDaysLeft === 1 ? '' : 's'} left` : ''}` : status.toLowerCase()}`}</CheckItem>
                <CheckItem ok={stepPatientsDone}>First patient registered ({patients} total)</CheckItem>
                <CheckItem ok={stepSecurityDone}>Two-factor authentication enabled on your account</CheckItem>
              </ul>
              <div className="flex flex-wrap gap-2">
                <Link to="/admin/users" className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl font-semibold text-sm text-primary-700 dark:text-primary-300 bg-primary-50 dark:bg-primary-900/20 hover:bg-primary-100 dark:hover:bg-primary-900/40 transition-colors">Manage staff →</Link>
                <Link to="/admin/settings" className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl font-semibold text-sm text-primary-700 dark:text-primary-300 bg-primary-50 dark:bg-primary-900/20 hover:bg-primary-100 dark:hover:bg-primary-900/40 transition-colors">Clinic settings →</Link>
                <Link to="/admin/security" className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl font-semibold text-sm text-primary-700 dark:text-primary-300 bg-primary-50 dark:bg-primary-900/20 hover:bg-primary-100 dark:hover:bg-primary-900/40 transition-colors">Set up 2FA →</Link>
                <Link to="/admin/dashboard" className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl font-semibold text-sm text-white bg-neutral-900 dark:bg-white dark:text-neutral-900 hover:opacity-90 transition-opacity">Go to dashboard →</Link>
              </div>
            </div>
          </div>
        </section>
      </Reveal>

      <ToastContainer toasts={toast.toasts} onClose={toast.removeToast} />
    </PageTransition>
  );
};

export default ClinicSetupPage;
