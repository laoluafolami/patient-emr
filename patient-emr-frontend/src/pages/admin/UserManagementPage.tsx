import React, { useState } from 'react';
import { useReducedMotion } from 'framer-motion';
import { useApi } from '../../hooks/useApi';
import { Role, apiMessage, inviteService, userService, StaffInvite, InviteLinkResponse } from '../../services/emrService';
import PatientAuditFlyout from '../../components/PatientAuditFlyout';
import { SectionHeader } from '../../components/dashboard/SectionHeader';
import { EmptyState } from '../../components/dashboard/EmptyState';
import { useToast, ToastContainer } from '../../components/Toast';
import { ConfirmActionModal } from '../../components/ConfirmActionModal';
import { copyText } from '../../utils/clipboard';
import {
  AnimatePresence,
  AnimatedNumber,
  EASE_OUT,
  ErrorPanel,
  fadeUp,
  Flyout,
  motion,
  PageLoader,
  PageTransition,
  scaleIn,
  staggerContainer,
} from '../../components/motion';

interface UserRecord {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  role: Role;
  status: string;
  phone?: string | null;
  createdAt: string;
  mfaEnabled?: boolean;
}

interface UserFormData {
  firstName: string;
  lastName: string;
  email: string;
  role: Role;
}

interface EditFormData {
  firstName: string;
  lastName: string;
  phone: string;
}

interface UsersPayload {
  users: UserRecord[];
  total: number;
}

const emptyForm: UserFormData = { firstName: '', lastName: '', email: '', role: 'PATIENT' };

const roleColors: Record<Role, string> = {
  DOCTOR:  'bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300',
  NURSE:   'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300',
  PATIENT: 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300',
  ADMIN:   'bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-300',
  FRONT_DESK: 'bg-sky-100 text-sky-700 dark:bg-sky-900/40 dark:text-sky-300',
  LAB_TECHNICIAN: 'bg-fuchsia-100 text-fuchsia-700 dark:bg-fuchsia-900/40 dark:text-fuchsia-300',
  ACCOUNTS: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300',
  PHARMACIST: 'bg-teal-100 text-teal-700 dark:bg-teal-900/40 dark:text-teal-300',
};

const statusColors: Record<string, string> = {
  ACTIVE:   'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300',
  INACTIVE: 'bg-neutral-100 text-neutral-500 dark:bg-neutral-800 dark:text-neutral-400',
};

const inviteStatusColors: Record<string, string> = {
  PENDING:  'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300',
  ACCEPTED: 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300',
  REVOKED:  'bg-neutral-100 text-neutral-500 dark:bg-neutral-800 dark:text-neutral-400',
  EXPIRED:  'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300',
};

const INVITE_ROLES: { value: Role; label: string }[] = [
  { value: 'DOCTOR', label: 'Doctor' },
  { value: 'NURSE', label: 'Nurse' },
  { value: 'FRONT_DESK', label: 'Front Desk' },
  { value: 'LAB_TECHNICIAN', label: 'Lab Technician' },
  { value: 'PHARMACIST', label: 'Pharmacist' },
  { value: 'ACCOUNTS', label: 'Accounts Officer' },
  { value: 'ADMIN', label: 'Administrator' },
];

type FilterTab = 'ALL' | Role;
const ic =
  'w-full px-3 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-sm text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500/40 focus:border-orange-400 transition-all';

const toRecord = (u: any): UserRecord => ({
  id: String(u.id),
  firstName: u.firstName ?? '',
  lastName: u.lastName ?? '',
  email: u.email ?? '',
  role: (u.role as Role) ?? 'PATIENT',
  status: String(u.status ?? 'INACTIVE'),
  phone: u.phone ?? null,
  createdAt: u.createdAt ?? '',
  mfaEnabled: !!u.mfaEnabled,
});

const formatDate = (iso: string): string => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

const USER_PAGE_SIZE = 100;
const loadAllUsers = async (): Promise<UsersPayload> => {
  const first = await userService.list({ page: 1, limit: USER_PAGE_SIZE });
  const all: any[] = [...(first?.users ?? [])];
  const total = Number((first as any)?.pagination?.total ?? first?.total ?? all.length);
  let page = 2;
  while (all.length < total && page <= 50) {
    const next = await userService.list({ page, limit: USER_PAGE_SIZE });
    const batch: any[] = next?.users ?? [];
    if (!batch.length) break;
    all.push(...batch);
    page += 1;
  }
  return { users: all.map(toRecord), total: Math.max(total, all.length) };
};

const SuccessCheck: React.FC<{ label: string }> = ({ label }) => (
  <div className="py-8 text-center">
    <div className="w-16 h-16 rounded-full bg-green-100 dark:bg-green-900/40 flex items-center justify-center mx-auto mb-4">
      <svg className="w-8 h-8 text-green-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
      </svg>
    </div>
    <p className="font-bold text-neutral-800 dark:text-neutral-100 text-lg">{label}</p>
  </div>
);

const ModalShell: React.FC<{
  title: string;
  subtitle: string;
  onClose: () => void;
  children: React.ReactNode;
}> = ({ title, subtitle, onClose, children }) => {
  const reduce = useReducedMotion();
  return (
    <motion.div
      className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4"
      onClick={onClose}
      initial={reduce ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
    >
      <motion.div
        className="bg-white dark:bg-neutral-900 rounded-2xl shadow-elevation-4 w-full max-w-md border border-neutral-100 dark:border-neutral-800"
        onClick={(e) => e.stopPropagation()}
        initial={reduce ? false : { opacity: 0, y: 16, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 10, scale: 0.98 }}
        transition={{ duration: 0.24, ease: EASE_OUT }}
      >
        <div className="p-5 border-b border-neutral-100 dark:border-neutral-800 flex items-center justify-between">
          <div>
            <h3 className="font-bold text-neutral-900 dark:text-white">{title}</h3>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">{subtitle}</p>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-xl flex items-center justify-center text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-all"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
        {children}
      </motion.div>
    </motion.div>
  );
};

const Spinner = () => (
  <svg className="animate-spin w-4 h-4" fill="none" viewBox="0 0 24 24">
    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
  </svg>
);

const StatTile: React.FC<{
  title: string;
  value: number;
  subtitle: string;
  gradient: string;
  icon: React.ReactNode;
}> = ({ title, value, subtitle, gradient, icon }) => (
  <div className="group relative overflow-hidden rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-100 dark:border-neutral-800 p-5 shadow-elevation-1 hover:shadow-elevation-3 transition-all duration-300">
    <div className={`absolute -top-6 -right-6 w-24 h-24 rounded-full bg-gradient-to-br ${gradient} opacity-10 group-hover:opacity-20 transition-opacity duration-300`} />
    <div className="relative flex items-start justify-between">
      <div className="flex-1 min-w-0">
        <p className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide mb-1">{title}</p>
        <p className="text-2xl font-bold text-neutral-900 dark:text-white font-headline truncate">
          <AnimatedNumber value={value} />
        </p>
        <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 truncate">{subtitle}</p>
      </div>
      <div className={`w-11 h-11 rounded-2xl bg-gradient-to-br ${gradient} flex items-center justify-center shadow-elevation-2 flex-shrink-0 group-hover:scale-110 transition-transform duration-300`}>
        <span className="text-white w-5 h-5 flex items-center justify-center">{icon}</span>
      </div>
    </div>
  </div>
);

export const UserManagementPage: React.FC = () => {
  const { data, loading, error, reload } = useApi<UsersPayload>(loadAllUsers);
  const toast = useToast();
  const reduce = useReducedMotion();

  const users = data?.users ?? [];
  const [search, setSearch] = useState('');
  const [activeTab, setActiveTab] = useState<FilterTab>('ALL');

  // Create modal
  const [showCreate, setShowCreate] = useState(false);
  const [createForm, setCreateForm] = useState<UserFormData>(emptyForm);
  const [createStep, setCreateStep] = useState<'form' | 'success'>('form');
  const [createdTempPassword, setCreatedTempPassword] = useState('');
  const [copiedPassword, setCopiedPassword] = useState(false);
  const [createLoading, setCreateLoading] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Edit flyout
  const [editOpen, setEditOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<UserRecord | null>(null);
  const [editForm, setEditForm] = useState<EditFormData>({ firstName: '', lastName: '', phone: '' });
  const [editStep, setEditStep] = useState<'form' | 'success'>('form');
  const [editLoading, setEditLoading] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Reset password modal
  const [resetTarget, setResetTarget] = useState<UserRecord | null>(null);
  const [resetStep, setResetStep] = useState<'confirm' | 'success'>('confirm');
  const [resetLoading, setResetLoading] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  // Per-patient audit trail flyout
  const [auditTarget, setAuditTarget] = useState<UserRecord | null>(null);

  // Reset two-factor (MFA) modal
  const [mfaTarget, setMfaTarget] = useState<UserRecord | null>(null);
  const [mfaStep, setMfaStep] = useState<'confirm' | 'success'>('confirm');
  const [mfaLoading, setMfaLoading] = useState(false);
  const [mfaError, setMfaError] = useState<string | null>(null);
  const [mfaDoneMessage, setMfaDoneMessage] = useState('');

  // Toggle status modal
  const [toggleTarget, setToggleTarget] = useState<UserRecord | null>(null);
  const [toggleStep, setToggleStep] = useState<'confirm' | 'success'>('confirm');
  const [toggleLoading, setToggleLoading] = useState(false);
  const [toggleError, setToggleError] = useState<string | null>(null);
  const [revokeInviteTarget, setRevokeInviteTarget] = useState<StaffInvite | null>(null);

  // Staff invitations
  const invitesApi = useApi<StaffInvite[]>(() => inviteService.list());
  const invites = invitesApi.data ?? [];
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteForm, setInviteForm] = useState<{ firstName: string; lastName: string; email: string; role: Role }>({ firstName: '', lastName: '', email: '', role: 'DOCTOR' });
  const [inviteLoading, setInviteLoading] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [inviteResult, setInviteResult] = useState<InviteLinkResponse | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [busyInviteId, setBusyInviteId] = useState<string | null>(null);

  const tabs: { key: FilterTab; label: string }[] = [
    { key: 'ALL',     label: 'All' },
    { key: 'DOCTOR',  label: 'Doctors' },
    { key: 'NURSE',   label: 'Nurses' },
    { key: 'PATIENT', label: 'Patients' },
    { key: 'ADMIN',   label: 'Admins' },
  ];

  const filtered = users.filter((u) => {
    const matchesTab = activeTab === 'ALL' || u.role === activeTab;
    const q = search.trim().toLowerCase();
    const matchesSearch =
      !q ||
      u.firstName.toLowerCase().includes(q) ||
      u.lastName.toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q);
    return matchesTab && matchesSearch;
  });

  const counts = {
    total:    users.length,
    active:   users.filter((u) => u.status === 'ACTIVE').length,
    doctors:  users.filter((u) => u.role === 'DOCTOR').length,
    patients: users.filter((u) => u.role === 'PATIENT').length,
  };

  const openCreate = () => {
    setCreateForm(emptyForm);
    setCreateStep('form');
    setCreatedTempPassword('');
    setCopiedPassword(false);
    setCreateError(null);
    setShowCreate(true);
  };

  const openInvite = () => {
    setInviteForm({ firstName: '', lastName: '', email: '', role: 'DOCTOR' });
    setInviteError(null);
    setInviteResult(null);
    setCopiedInvite(false);
    setInviteOpen(true);
  };

  const copyInviteLink = async (url: string) => {
    const ok = await copyText(url);
    if (!ok) {
      toast.error('Could not copy automatically — select the link and copy it manually.');
      return;
    }
    setCopiedInvite(true);
    setTimeout(() => setCopiedInvite(false), 2000);
  };

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setInviteLoading(true);
    setInviteError(null);
    try {
      const res = await inviteService.create({
        firstName: inviteForm.firstName.trim(),
        lastName: inviteForm.lastName.trim(),
        email: inviteForm.email.trim(),
        role: inviteForm.role,
      });
      setInviteResult(res.data ?? null);
      setCopiedInvite(false);
      toast.success(res?.message || 'Invitation created.');
      void invitesApi.reload();
    } catch (err) {
      const msg = apiMessage(err, 'Failed to send invitation. Please try again.');
      setInviteError(msg);
      toast.error(msg);
    } finally {
      setInviteLoading(false);
    }
  };

  const handleResendInvite = async (inv: StaffInvite) => {
    setBusyInviteId(inv.id);
    try {
      const res = await inviteService.resend(inv.id);
      setInviteResult(res.data ?? null);
      setCopiedInvite(false);
      setInviteForm({ firstName: inv.firstName, lastName: inv.lastName, email: inv.email, role: inv.role });
      setInviteOpen(true);
      toast.success(res?.message || 'A fresh invitation link was created and emailed.');
      void invitesApi.reload();
    } catch (err) {
      toast.error(apiMessage(err, 'Failed to resend invitation.'));
    } finally {
      setBusyInviteId(null);
    }
  };

  const handleRevokeInvite = async (inv: StaffInvite) => {
    setBusyInviteId(inv.id);
    try {
      const res: any = await inviteService.revoke(inv.id);
      setRevokeInviteTarget(null);
      toast.success(res?.message || 'Invitation revoked.');
      void invitesApi.reload();
    } finally {
      setBusyInviteId(null);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateLoading(true);
    setCreateError(null);
    try {
      const res = await userService.create({
        firstName: createForm.firstName.trim(),
        lastName: createForm.lastName.trim(),
        email: createForm.email.trim(),
        role: createForm.role,
      });
      const payload = res?.data ?? {};
      setCreatedTempPassword(payload.tempPassword || '');
      toast.success(res?.message || 'User created successfully.');
      setCreateStep('success');
      void reload();
    } catch (err) {
      const msg = apiMessage(err, 'Failed to create user. Please try again.');
      setCreateError(msg);
      toast.error(msg);
    } finally {
      setCreateLoading(false);
    }
  };

  const openEdit = (u: UserRecord) => {
    setEditTarget(u);
    setEditForm({ firstName: u.firstName, lastName: u.lastName, phone: u.phone ?? '' });
    setEditStep('form');
    setEditError(null);
    setEditOpen(true);
  };

  const handleEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setEditLoading(true);
    setEditError(null);
    try {
      const res = await userService.update(editTarget.id, {
        firstName: editForm.firstName.trim(),
        lastName: editForm.lastName.trim(),
        phone: editForm.phone.trim() || null,
      });
      toast.success(res?.message || 'User updated successfully.');
      setEditStep('success');
      void reload();
      setTimeout(() => setEditOpen(false), 1400);
    } catch (err) {
      const msg = apiMessage(err, 'Failed to update user.');
      setEditError(msg);
      toast.error(msg);
    } finally {
      setEditLoading(false);
    }
  };

  const openReset = (u: UserRecord) => {
    setResetTarget(u);
    setResetStep('confirm');
    setResetError(null);
  };

  const handleReset = async () => {
    if (!resetTarget) return;
    setResetLoading(true);
    setResetError(null);
    try {
      const res = await userService.resetPassword(resetTarget.id);
      toast.success(res?.message || 'Password reset email sent.');
      setResetStep('success');
      setTimeout(() => setResetTarget(null), 1400);
    } catch (err) {
      const msg = apiMessage(err, 'Failed to reset password.');
      setResetError(msg);
      toast.error(msg);
    } finally {
      setResetLoading(false);
    }
  };

  const openResetMfa = (u: UserRecord) => {
    setMfaTarget(u);
    setMfaStep('confirm');
    setMfaError(null);
    setMfaDoneMessage('');
  };

  const handleResetMfa = async () => {
    if (!mfaTarget) return;
    setMfaLoading(true);
    setMfaError(null);
    try {
      const res = await userService.resetMfa(mfaTarget.id);
      const msg = res?.message || 'Two-factor authentication has been reset.';
      setMfaDoneMessage(msg);
      toast.success(msg);
      setMfaStep('success');
      setTimeout(() => setMfaTarget(null), 1800);
      // Reflect the change in the list immediately
      reload();
    } catch (err) {
      const msg = apiMessage(err, 'Failed to reset two-factor authentication.');
      setMfaError(msg);
      toast.error(msg);
    } finally {
      setMfaLoading(false);
    }
  };

  const openToggle = (u: UserRecord) => {
    setToggleTarget(u);
    setToggleStep('confirm');
    setToggleError(null);
  };

  const handleToggle = async () => {
    if (!toggleTarget) return;
    setToggleLoading(true);
    setToggleError(null);
    try {
      const deactivating = toggleTarget.status === 'ACTIVE';
      const res = deactivating
        ? await userService.deactivate(toggleTarget.id)
        : await userService.activate(toggleTarget.id);
      toast.success(res?.message || (deactivating ? 'User deactivated.' : 'User activated.'));
      setToggleStep('success');
      void reload();
      setTimeout(() => setToggleTarget(null), 1400);
    } catch (err) {
      const msg = apiMessage(err, 'Failed to update user status.');
      setToggleError(msg);
      toast.error(msg);
    } finally {
      setToggleLoading(false);
    }
  };

  if (loading && !data) {
    return (
      <PageTransition>
        <PageLoader label="Loading users…" />
      </PageTransition>
    );
  }

  if (error && !data) {
    return (
      <PageTransition>
        <ErrorPanel message={error} onRetry={() => void reload()} />
      </PageTransition>
    );
  }

  return (
    <PageTransition className="space-y-6">
      {/* Header */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-orange-500 to-amber-400 p-6 text-white shadow-elevation-3">
        <div className="absolute -top-8 -right-8 w-40 h-40 rounded-full bg-white/10 blur-2xl" />
        <div className="relative flex items-center justify-between flex-wrap gap-4">
          <div>
            <p className="text-orange-100 text-sm font-medium mb-1">Admin Portal ⚙️</p>
            <h1 className="text-2xl font-bold font-headline">User Management</h1>
            <p className="text-orange-100 text-sm mt-1">{counts.active} active of {counts.total} total users</p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={openInvite}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold text-white bg-orange-600/80 hover:bg-orange-700 shadow-elevation-2 transition-all hover:scale-[1.03] border border-white/30"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
              </svg>
              Invite Staff
            </button>
            <button
              onClick={openCreate}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold text-orange-600 bg-white hover:bg-orange-50 shadow-elevation-2 transition-all hover:scale-[1.03]"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
              </svg>
              Create User
            </button>
          </div>
        </div>
      </div>

      {error && <ErrorPanel message={error} onRetry={() => void reload()} />}

      {/* Stats */}
      <motion.div
        className="grid grid-cols-2 lg:grid-cols-4 gap-4"
        variants={staggerContainer}
        initial={reduce ? false : 'hidden'}
        animate="show"
      >
        <motion.div variants={fadeUp}>
          <StatTile
            title="Total Users" value={counts.total} subtitle={`${counts.active} active`} gradient="from-orange-500 to-amber-400"
            icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" /></svg>}
          />
        </motion.div>
        <motion.div variants={fadeUp}>
          <StatTile
            title="Doctors" value={counts.doctors} subtitle="Medical staff" gradient="from-purple-500 to-violet-400"
            icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" /></svg>}
          />
        </motion.div>
        <motion.div variants={fadeUp}>
          <StatTile
            title="Patients" value={counts.patients} subtitle="Registered" gradient="from-blue-500 to-cyan-400"
            icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" /></svg>}
          />
        </motion.div>
        <motion.div variants={fadeUp}>
          <StatTile
            title="Inactive" value={counts.total - counts.active} subtitle="Deactivated" gradient="from-neutral-400 to-neutral-500"
            icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" /></svg>}
          />
        </motion.div>
      </motion.div>

      {/* Search + Tabs */}
      <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-5 shadow-elevation-1">
        <div className="flex flex-col sm:flex-row gap-3 mb-4">
          <div className="relative flex-1">
            <svg className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
            <input
              type="text"
              placeholder="Search by name or email…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-4 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-sm text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500/40 focus:border-orange-400 transition-all"
            />
          </div>
        </div>
        <div className="flex gap-1 p-1 bg-neutral-100 dark:bg-neutral-800 rounded-xl w-fit flex-wrap">
          {tabs.map((tab) => (
            <button
              key={tab.key}
              onClick={() => setActiveTab(tab.key)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                activeTab === tab.key
                  ? 'bg-white dark:bg-neutral-700 text-orange-600 dark:text-orange-400 shadow-elevation-1'
                  : 'text-neutral-500 dark:text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* User Table */}
      <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 shadow-elevation-1 overflow-hidden">
        <div className="p-5 pb-0">
          <SectionHeader title={`Users (${filtered.length})`} subtitle="Manage accounts below" />
        </div>
        {filtered.length === 0 ? (
          <EmptyState
            icon="👤"
            title={users.length === 0 ? 'No users yet' : 'No users found'}
            description={users.length === 0 ? 'Create the first user account to get started.' : 'Try adjusting your search or filter.'}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-neutral-100 dark:border-neutral-800">
                  <th className="text-left px-5 py-3 text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">User</th>
                  <th className="text-left px-5 py-3 text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide hidden sm:table-cell">Role</th>
                  <th className="text-left px-5 py-3 text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide hidden md:table-cell">Status</th>
                  <th className="text-left px-5 py-3 text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide hidden lg:table-cell">Created</th>
                  <th className="text-right px-5 py-3 text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-50 dark:divide-neutral-800">
                {filtered.map((u, i) => (
                  <motion.tr
                    key={u.id}
                    className="group hover:bg-orange-50/50 dark:hover:bg-orange-950/10 transition-colors"
                    initial={reduce ? false : { opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.25, delay: Math.min(i, 12) * 0.025, ease: EASE_OUT }}
                  >
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-orange-400 to-amber-300 flex items-center justify-center text-white font-bold text-xs flex-shrink-0">
                          {u.firstName[0] ?? ''}{u.lastName[0] ?? ''}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <p className="text-sm font-semibold text-neutral-800 dark:text-neutral-100 truncate">{u.firstName} {u.lastName}</p>
                            {u.mfaEnabled && (
                              <span title="Two-factor authentication is on" className="inline-flex items-center gap-0.5 text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 flex-shrink-0">
                                <svg className="w-2.5 h-2.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" /></svg>
                                2FA
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate">{u.email}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-5 py-3.5 hidden sm:table-cell">
                      <span className={`text-[10px] font-bold px-2.5 py-1 rounded-full ${roleColors[u.role] ?? 'bg-neutral-100 text-neutral-600'}`}>{u.role}</span>
                    </td>
                    <td className="px-5 py-3.5 hidden md:table-cell">
                      <span className={`text-[10px] font-bold px-2.5 py-1 rounded-full ${statusColors[u.status] ?? statusColors.INACTIVE}`}>{u.status}</span>
                    </td>
                    <td className="px-5 py-3.5 hidden lg:table-cell">
                      <span className="text-xs text-neutral-500 dark:text-neutral-400">{formatDate(u.createdAt)}</span>
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="flex items-center justify-end gap-1">
                        {u.role === 'PATIENT' && (
                          <button onClick={() => setAuditTarget(u)} title="Audit trail" className="w-8 h-8 rounded-lg flex items-center justify-center text-neutral-400 hover:text-orange-500 hover:bg-orange-50 dark:hover:bg-orange-950/30 transition-all">
                            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                          </button>
                        )}
                        <button onClick={() => openEdit(u)} title="Edit" className="w-8 h-8 rounded-lg flex items-center justify-center text-neutral-400 hover:text-blue-500 hover:bg-blue-50 dark:hover:bg-blue-950/30 transition-all">
                          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>
                        </button>
                        <button onClick={() => openReset(u)} title="Reset Password" className="w-8 h-8 rounded-lg flex items-center justify-center text-neutral-400 hover:text-amber-500 hover:bg-amber-50 dark:hover:bg-amber-950/30 transition-all">
                          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 7a2 2 0 012 2m4 0a6 6 0 01-7.743 5.743L11 17H9v2H7v2H4a1 1 0 01-1-1v-2.586a1 1 0 01.293-.707l5.964-5.964A6 6 0 1121 9z" /></svg>
                        </button>
                        {u.mfaEnabled && (
                          <button onClick={() => openResetMfa(u)} title="Reset Two-Factor Authentication" className="w-8 h-8 rounded-lg flex items-center justify-center text-neutral-400 hover:text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 transition-all">
                            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" /></svg>
                          </button>
                        )}
                        <button
                          onClick={() => openToggle(u)}
                          title={u.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
                          className={`w-8 h-8 rounded-lg flex items-center justify-center transition-all ${
                            u.status === 'ACTIVE'
                              ? 'text-neutral-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30'
                              : 'text-neutral-400 hover:text-green-500 hover:bg-green-50 dark:hover:bg-green-950/30'
                          }`}
                        >
                          {u.status === 'ACTIVE' ? (
                            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" /></svg>
                          ) : (
                            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                          )}
                        </button>
                      </div>
                    </td>
                  </motion.tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* STAFF INVITATIONS */}
      <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 shadow-elevation-1 overflow-hidden">
        <div className="p-5 pb-2 flex items-center justify-between gap-3 flex-wrap">
          <SectionHeader title={`Staff Invitations (${invites.length})`} subtitle="Single-use links that expire after 72 hours — the invitee sets their own password" />
          <button onClick={() => void invitesApi.reload()} className="text-xs font-semibold text-orange-600 dark:text-orange-400 hover:underline px-2 py-1">
            Refresh
          </button>
        </div>
        {invitesApi.error && <div className="px-5 pb-3"><ErrorPanel message={invitesApi.error} onRetry={() => void invitesApi.reload()} /></div>}
        {invites.length === 0 ? (
          <EmptyState icon="✉️" title="No invitations yet" description="Invite a doctor, nurse, front desk officer, lab technician or administrator using the Invite Staff button above." />
        ) : (
          <div className="divide-y divide-neutral-50 dark:divide-neutral-800">
            <AnimatePresence initial={false}>
              {invites.map((inv) => (
                <motion.div
                  key={inv.id}
                  layout
                  initial={reduce ? false : { opacity: 0, x: -12 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={reduce ? undefined : { opacity: 0, x: 24, height: 0 }}
                  transition={{ duration: 0.28, ease: EASE_OUT }}
                  className="px-5 py-3.5 flex items-center justify-between gap-3 flex-wrap hover:bg-orange-50/40 dark:hover:bg-orange-950/10 transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-amber-400 to-orange-300 flex items-center justify-center text-white flex-shrink-0">
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" /></svg>
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-neutral-800 dark:text-neutral-100 truncate">{inv.firstName} {inv.lastName}</p>
                      <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate">{inv.email} · expires {formatDate(inv.expiresAt)}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0 flex-wrap">
                    <span className={`text-[10px] font-bold px-2.5 py-1 rounded-full ${roleColors[inv.role] ?? 'bg-neutral-100 text-neutral-600'}`}>{inv.role}</span>
                    <span className={`text-[10px] font-bold px-2.5 py-1 rounded-full ${inviteStatusColors[inv.status] ?? inviteStatusColors.REVOKED}`}>{inv.status}</span>
                    {inv.status === 'PENDING' && (
                      <>
                        <button
                          onClick={() => void handleResendInvite(inv)}
                          disabled={busyInviteId === inv.id}
                          title="Generate a fresh link and email it again"
                          className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-orange-600 dark:text-orange-400 bg-orange-50 dark:bg-orange-950/30 hover:bg-orange-100 dark:hover:bg-orange-950/50 transition-all disabled:opacity-50"
                        >
                          {busyInviteId === inv.id ? 'Working…' : 'New link'}
                        </button>
                        <button
                          onClick={() => setRevokeInviteTarget(inv)}
                          disabled={busyInviteId === inv.id}
                          title="Revoke this invitation"
                          className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 hover:bg-red-100 dark:hover:bg-red-950/50 transition-all disabled:opacity-50"
                        >
                          Revoke
                        </button>
                      </>
                    )}
                  </div>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        )}
      </div>

      {/* INVITE STAFF FLYOUT */}
      <Flyout
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        title={inviteResult ? 'Invitation Ready' : 'Invite Staff Member'}
        subtitle={inviteResult ? `For ${inviteResult.invite.firstName} ${inviteResult.invite.lastName}` : "They'll get a secure link to choose their own password"}
      >
        {inviteResult ? (
          <div className="space-y-4">
            <motion.div className="text-center py-2" initial={reduce ? false : { opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} transition={{ type: 'spring', stiffness: 240, damping: 18 }}>
              <div className="w-14 h-14 rounded-full bg-green-100 dark:bg-green-900/40 flex items-center justify-center mx-auto mb-3">
                <svg className="w-7 h-7 text-green-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <motion.path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.45, delay: 0.15 }} />
                </svg>
              </div>
              <h3 className="font-bold text-neutral-900 dark:text-white text-lg">Invitation created</h3>
              <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-1">
                An email with the link was sent to <strong className="font-mono break-all">{inviteResult.invite.email}</strong>
              </p>
            </motion.div>

            <div className="p-4 rounded-2xl bg-orange-50 dark:bg-orange-950/20 border border-orange-200 dark:border-orange-800/50 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">Role</span>
                <span className={`text-xs font-bold px-2.5 py-1 rounded-full ${roleColors[inviteResult.invite.role] ?? 'bg-neutral-100 text-neutral-600'}`}>{inviteResult.invite.role}</span>
              </div>
              <div className="border-t border-orange-200 dark:border-orange-800/50" />
              <div>
                <span className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">Invitation link</span>
                <p className="mt-1 text-xs font-mono text-neutral-700 dark:text-neutral-200 break-all select-all bg-white dark:bg-neutral-800 border border-orange-200 dark:border-orange-800/50 rounded-lg px-2.5 py-2">{inviteResult.inviteUrl}</p>
                <div className="flex items-center gap-2 mt-2">
                  <button
                    onClick={() => copyInviteLink(inviteResult.inviteUrl)}
                    className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-semibold text-orange-700 dark:text-orange-300 bg-white dark:bg-neutral-800 border border-orange-200 dark:border-orange-800/50 hover:bg-orange-100 dark:hover:bg-orange-950/40 transition-all"
                  >
                    {copiedInvite ? '✓ Copied!' : (
                      <>
                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" /></svg>
                        Copy link
                      </>
                    )}
                  </button>
                  <a
                    href={inviteResult.inviteUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 text-center py-2 rounded-lg text-xs font-semibold text-white bg-gradient-to-r from-orange-500 to-amber-400 hover:from-orange-600 hover:to-amber-500 transition-all"
                  >
                    Open link ↗
                  </a>
                </div>
                {inviteResult.emailPreviewUrl && (
                  <a
                    href={inviteResult.emailPreviewUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-2 block text-center text-[11px] font-semibold text-orange-700 dark:text-orange-300 underline underline-offset-2 hover:text-orange-800"
                  >
                    ✉️ Dev mode: view the email in the test inbox ↗
                  </a>
                )}
              </div>
              <div className="border-t border-orange-200 dark:border-orange-800/50" />
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">Expires</span>
                <span className="text-xs text-neutral-700 dark:text-neutral-200">in {inviteResult.expiresInHours} hours</span>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/50">
              <p className="text-xs text-amber-700 dark:text-amber-300">
                ⚠️ <strong>This link is shown once.</strong> It works for a single sign-up. If it's lost, use <strong>New link</strong> on the invitation — the old link stops working.
              </p>
            </div>

            <button
              onClick={() => setInviteOpen(false)}
              className="w-full py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-orange-500 to-amber-400 hover:from-orange-600 hover:to-amber-500 shadow-elevation-2 transition-all"
            >
              Done
            </button>
          </div>
        ) : (
          <form onSubmit={handleInvite} className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-400 mb-1.5">First Name *</label>
                <input required value={inviteForm.firstName} onChange={(e) => setInviteForm({ ...inviteForm, firstName: e.target.value })} placeholder="Ada" className={ic} />
              </div>
              <div>
                <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-400 mb-1.5">Last Name *</label>
                <input required value={inviteForm.lastName} onChange={(e) => setInviteForm({ ...inviteForm, lastName: e.target.value })} placeholder="Okafor" className={ic} />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-400 mb-1.5">Work Email Address *</label>
              <input required type="email" value={inviteForm.email} onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })} placeholder="name@clinic.ng" className={ic} />
            </div>
            <div>
              <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-400 mb-1.5">Role *</label>
              <select value={inviteForm.role} onChange={(e) => setInviteForm({ ...inviteForm, role: e.target.value as Role })} className={ic}>
                {INVITE_ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
              </select>
              <p className="text-[11px] text-neutral-400 mt-1">Patients are registered at the front desk so they receive a chart number.</p>
            </div>
            <div className="p-3 rounded-xl bg-orange-50 dark:bg-orange-950/20 border border-orange-100 dark:border-orange-900/40">
              <p className="text-xs text-orange-700 dark:text-orange-300">
                🔐 No password is created here. The invitee sets their own password through a single-use link that expires in 72 hours.
              </p>
            </div>
            {inviteError && (
              <p className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/20 border border-red-100 dark:border-red-900/40 rounded-xl px-3 py-2">{inviteError}</p>
            )}
            <div className="flex gap-3 pt-1">
              <button type="button" onClick={() => setInviteOpen(false)} className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-neutral-600 dark:text-neutral-300 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-all">
                Cancel
              </button>
              <button type="submit" disabled={inviteLoading} className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-orange-500 to-amber-400 hover:from-orange-600 hover:to-amber-500 shadow-elevation-2 transition-all disabled:opacity-60">
                {inviteLoading ? <span className="flex items-center justify-center gap-2"><Spinner />Sending…</span> : 'Send Invitation'}
              </button>
            </div>
          </form>
        )}
      </Flyout>

      {/* EDIT FLYOUT */}
      <Flyout
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title="Edit User"
        subtitle={editTarget ? `Editing ${editTarget.firstName} ${editTarget.lastName}` : undefined}
      >
        {editTarget && (
          editStep === 'success' ? (
            <SuccessCheck label="Changes Saved!" />
          ) : (
            <form onSubmit={handleEdit} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-400 mb-1.5">First Name *</label>
                  <input required value={editForm.firstName} onChange={(e) => setEditForm({ ...editForm, firstName: e.target.value })} className={ic} />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-400 mb-1.5">Last Name *</label>
                  <input required value={editForm.lastName} onChange={(e) => setEditForm({ ...editForm, lastName: e.target.value })} className={ic} />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-400 mb-1.5">Email Address</label>
                <input disabled value={editTarget.email} className={`${ic} opacity-60 cursor-not-allowed`} />
                <p className="text-[11px] text-neutral-400 mt-1">Email cannot be changed after the account is created.</p>
              </div>
              <div>
                <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-400 mb-1.5">Phone</label>
                <input type="tel" value={editForm.phone} onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })} placeholder="Optional" className={ic} />
              </div>
              <div>
                <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-400 mb-1.5">Role</label>
                <div className="flex items-center gap-2">
                  <span className={`text-[10px] font-bold px-2.5 py-1 rounded-full ${roleColors[editTarget.role]}`}>{editTarget.role}</span>
                  <span className="text-[11px] text-neutral-400">Role is fixed for this account</span>
                </div>
              </div>
              {editError && (
                <p className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/20 border border-red-100 dark:border-red-900/40 rounded-xl px-3 py-2">{editError}</p>
              )}
              <div className="flex gap-3 pt-2">
                <button type="button" onClick={() => setEditOpen(false)} className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-neutral-600 dark:text-neutral-300 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-all">
                  Cancel
                </button>
                <button type="submit" disabled={editLoading} className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-orange-500 to-amber-400 hover:from-orange-600 hover:to-amber-500 shadow-elevation-2 transition-all disabled:opacity-60">
                  {editLoading ? <span className="flex items-center justify-center gap-2"><Spinner />Saving...</span> : 'Save Changes'}
                </button>
              </div>
            </form>
          )
        )}
      </Flyout>

      <AnimatePresence>
        {/* CREATE MODAL */}
        {showCreate && (
          <ModalShell key="create" title="Create New User" subtitle="Fill in the details below" onClose={() => setShowCreate(false)}>
            {createStep === 'success' ? (
              <div className="p-6">
                <div className="text-center mb-6">
                  <div className="w-14 h-14 rounded-full bg-green-100 dark:bg-green-900/40 flex items-center justify-center mx-auto mb-3">
                    <svg className="w-7 h-7 text-green-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                  </div>
                  <h3 className="font-bold text-neutral-900 dark:text-white text-lg">User Created!</h3>
                  <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-1">
                    Share these credentials with <strong>{createForm.firstName} {createForm.lastName}</strong>
                  </p>
                </div>

                <div className="bg-orange-50 dark:bg-orange-950/20 border border-orange-200 dark:border-orange-800/50 rounded-2xl p-4 mb-4 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">Email</span>
                    <span className="text-sm font-mono font-semibold text-neutral-800 dark:text-neutral-100 break-all">{createForm.email}</span>
                  </div>
                  <div className="border-t border-orange-200 dark:border-orange-800/50" />
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">Temp Password</span>
                    {createdTempPassword ? (
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-mono font-bold text-orange-700 dark:text-orange-300 bg-white dark:bg-neutral-800 px-2 py-1 rounded-lg border border-orange-200 dark:border-orange-800/50">
                          {createdTempPassword}
                        </span>
                        <button
                          onClick={() => {
                            navigator.clipboard?.writeText(createdTempPassword);
                            setCopiedPassword(true);
                            setTimeout(() => setCopiedPassword(false), 2000);
                          }}
                          className="w-8 h-8 rounded-lg flex items-center justify-center text-neutral-400 hover:text-orange-600 hover:bg-orange-100 dark:hover:bg-orange-950/40 transition-all"
                          title="Copy password"
                        >
                          {copiedPassword ? (
                            <svg className="w-4 h-4 text-green-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                            </svg>
                          ) : (
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                            </svg>
                          )}
                        </button>
                      </div>
                    ) : (
                      <span className="text-xs text-neutral-500 dark:text-neutral-400">Not returned by server — use Reset Password</span>
                    )}
                  </div>
                  <div className="border-t border-orange-200 dark:border-orange-800/50" />
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-neutral-500 dark:text-neutral-400 uppercase tracking-wide">Role</span>
                    <span className={`text-xs font-bold px-2.5 py-1 rounded-full ${roleColors[createForm.role]}`}>{createForm.role}</span>
                  </div>
                </div>

                {createdTempPassword && (
                  <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/50 mb-4">
                    <p className="text-xs text-amber-700 dark:text-amber-300">
                      ⚠️ <strong>Save this password now.</strong> It won't be shown again. The user must change it on first login.
                    </p>
                  </div>
                )}

                <button
                  onClick={() => setShowCreate(false)}
                  className="w-full py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-orange-500 to-amber-400 hover:from-orange-600 hover:to-amber-500 transition-all"
                >
                  Done
                </button>
              </div>
            ) : (
              <form onSubmit={handleCreate} className="p-5 space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-400 mb-1.5">First Name *</label>
                    <input required value={createForm.firstName} onChange={(e) => setCreateForm({ ...createForm, firstName: e.target.value })} placeholder="John" className={ic} />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-400 mb-1.5">Last Name *</label>
                    <input required value={createForm.lastName} onChange={(e) => setCreateForm({ ...createForm, lastName: e.target.value })} placeholder="Doe" className={ic} />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-400 mb-1.5">Email Address *</label>
                  <input required type="email" value={createForm.email} onChange={(e) => setCreateForm({ ...createForm, email: e.target.value })} placeholder="user@example.com" className={ic} />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-neutral-600 dark:text-neutral-400 mb-1.5">Role *</label>
                  <select value={createForm.role} onChange={(e) => setCreateForm({ ...createForm, role: e.target.value as Role })} className={ic}>
                    <option value="PATIENT">Patient</option>
                    <option value="NURSE">Nurse</option>
                    <option value="DOCTOR">Doctor</option>
                    <option value="ADMIN">Admin</option>
                  </select>
                </div>
                <div className="p-3 rounded-xl bg-orange-50 dark:bg-orange-950/20 border border-orange-100 dark:border-orange-900/40">
                  <p className="text-xs text-orange-700 dark:text-orange-300">
                    🔐 A secure temporary password will be auto-generated and shown to you after creation.
                  </p>
                </div>
                {createError && (
                  <p className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/20 border border-red-100 dark:border-red-900/40 rounded-xl px-3 py-2">{createError}</p>
                )}
                <div className="flex gap-3 pt-1">
                  <button type="button" onClick={() => setShowCreate(false)} className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-neutral-600 dark:text-neutral-300 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-all">
                    Cancel
                  </button>
                  <button type="submit" disabled={createLoading} className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-orange-500 to-amber-400 hover:from-orange-600 hover:to-amber-500 shadow-elevation-2 transition-all disabled:opacity-60">
                    {createLoading ? <span className="flex items-center justify-center gap-2"><Spinner />Creating...</span> : 'Create User'}
                  </button>
                </div>
              </form>
            )}
          </ModalShell>
        )}

        {/* RESET PASSWORD MODAL */}
        {resetTarget && (
          <ModalShell key="reset" title="Reset Password" subtitle={`Reset credentials for ${resetTarget.email}`} onClose={() => setResetTarget(null)}>
            {resetStep === 'success' ? (
              <SuccessCheck label="Password Reset!" />
            ) : (
              <div className="p-5 space-y-4">
                <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/20 border border-amber-100 dark:border-amber-900/40">
                  <p className="text-sm text-amber-800 dark:text-amber-200 font-medium">
                    Reset password for <span className="font-bold">{resetTarget.firstName} {resetTarget.lastName}</span>?
                  </p>
                  <p className="text-xs text-amber-600 dark:text-amber-400 mt-1">
                    A new temporary password will be generated for <span className="font-semibold">{resetTarget.email}</span>. The user will be required to change it on next login.
                  </p>
                </div>
                {resetError && (
                  <p className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/20 border border-red-100 dark:border-red-900/40 rounded-xl px-3 py-2">{resetError}</p>
                )}
                <div className="flex gap-3">
                  <button onClick={() => setResetTarget(null)} className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-neutral-600 dark:text-neutral-300 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-all">
                    Cancel
                  </button>
                  <button onClick={handleReset} disabled={resetLoading} className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-amber-500 to-orange-400 hover:from-amber-600 hover:to-orange-500 shadow-elevation-2 transition-all disabled:opacity-60">
                    {resetLoading ? <span className="flex items-center justify-center gap-2"><Spinner />Resetting...</span> : 'Reset Password'}
                  </button>
                </div>
              </div>
            )}
          </ModalShell>
        )}

        {/* RESET TWO-FACTOR (MFA) MODAL */}
        {mfaTarget && (
          <ModalShell key="mfa-reset" title="Reset Two-Factor Authentication" subtitle={`${mfaTarget.firstName} ${mfaTarget.lastName} · ${mfaTarget.email}`} onClose={() => setMfaTarget(null)}>
            {mfaStep === 'success' ? (
              <SuccessCheck label="Two-Factor Reset!" />
            ) : (
              <div className="p-5 space-y-4">
                <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/20 border border-emerald-100 dark:border-emerald-900/40">
                  <p className="text-sm text-emerald-800 dark:text-emerald-200 font-medium">
                    Reset two-factor authentication for <span className="font-bold">{mfaTarget.firstName} {mfaTarget.lastName}</span>?
                  </p>
                  <p className="text-xs text-emerald-700 dark:text-emerald-400 mt-1">
                    Use this only when the user has lost their authenticator device and recovery codes. Their current authenticator and all recovery codes will stop working. After signing in with their password, they will be asked to set up two-factor again.
                  </p>
                </div>
                {mfaDoneMessage && (
                  <p className="text-xs text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/20 border border-emerald-100 dark:border-emerald-900/40 rounded-xl px-3 py-2">{mfaDoneMessage}</p>
                )}
                {mfaError && (
                  <p className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/20 border border-red-100 dark:border-red-900/40 rounded-xl px-3 py-2">{mfaError}</p>
                )}
                <div className="flex gap-3">
                  <button onClick={() => setMfaTarget(null)} className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-neutral-600 dark:text-neutral-300 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-all">
                    Cancel
                  </button>
                  <button onClick={handleResetMfa} disabled={mfaLoading} className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-emerald-500 to-teal-400 hover:from-emerald-600 hover:to-teal-500 shadow-elevation-2 transition-all disabled:opacity-60">
                    {mfaLoading ? <span className="flex items-center justify-center gap-2"><Spinner />Resetting...</span> : 'Reset Two-Factor'}
                  </button>
                </div>
              </div>
            )}
          </ModalShell>
        )}

        {/* TOGGLE STATUS MODAL */}
        {toggleTarget && (
          <ModalShell
            key="toggle"
            title={toggleTarget.status === 'ACTIVE' ? 'Deactivate User' : 'Activate User'}
            subtitle={`${toggleTarget.firstName} ${toggleTarget.lastName}`}
            onClose={() => setToggleTarget(null)}
          >
            {toggleStep === 'success' ? (
              <SuccessCheck label={toggleTarget.status === 'ACTIVE' ? 'User Deactivated' : 'User Activated'} />
            ) : (
              <div className="p-5 space-y-4">
                <div className={`p-4 rounded-xl border ${
                  toggleTarget.status === 'ACTIVE'
                    ? 'bg-red-50 dark:bg-red-950/20 border-red-100 dark:border-red-900/40'
                    : 'bg-green-50 dark:bg-green-950/20 border-green-100 dark:border-green-900/40'
                }`}>
                  <p className={`text-sm font-medium ${
                    toggleTarget.status === 'ACTIVE'
                      ? 'text-red-800 dark:text-red-200'
                      : 'text-green-800 dark:text-green-200'
                  }`}>
                    {toggleTarget.status === 'ACTIVE'
                      ? `Deactivate ${toggleTarget.firstName} ${toggleTarget.lastName}?`
                      : `Reactivate ${toggleTarget.firstName} ${toggleTarget.lastName}?`}
                  </p>
                  <p className={`text-xs mt-1 ${
                    toggleTarget.status === 'ACTIVE'
                      ? 'text-red-600 dark:text-red-400'
                      : 'text-green-600 dark:text-green-400'
                  }`}>
                    {toggleTarget.status === 'ACTIVE'
                      ? 'This user will lose access to the system immediately.'
                      : 'This user will regain full access to the system.'}
                  </p>
                </div>
                {toggleError && (
                  <p className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/20 border border-red-100 dark:border-red-900/40 rounded-xl px-3 py-2">{toggleError}</p>
                )}
                <div className="flex gap-3">
                  <button onClick={() => setToggleTarget(null)} className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-neutral-600 dark:text-neutral-300 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-all">
                    Cancel
                  </button>
                  <button
                    onClick={handleToggle}
                    disabled={toggleLoading}
                    className={`flex-1 py-2.5 rounded-xl text-sm font-semibold text-white shadow-elevation-2 transition-all disabled:opacity-60 ${
                      toggleTarget.status === 'ACTIVE'
                        ? 'bg-gradient-to-r from-red-500 to-rose-400 hover:from-red-600 hover:to-rose-500'
                        : 'bg-gradient-to-r from-green-500 to-emerald-400 hover:from-green-600 hover:to-emerald-500'
                    }`}
                  >
                    {toggleLoading
                      ? <span className="flex items-center justify-center gap-2"><Spinner />Processing...</span>
                      : toggleTarget.status === 'ACTIVE' ? 'Deactivate User' : 'Activate User'}
                  </button>
                </div>
              </div>
            )}
          </ModalShell>
        )}
      </AnimatePresence>

      <PatientAuditFlyout
        open={auditTarget !== null}
        onClose={() => setAuditTarget(null)}
        patient={auditTarget ? { id: auditTarget.id, firstName: auditTarget.firstName, lastName: auditTarget.lastName, email: auditTarget.email } : null}
      />

      <ConfirmActionModal
        open={revokeInviteTarget !== null}
        title="Revoke this invitation?"
        subject={revokeInviteTarget ? `${revokeInviteTarget.firstName} ${revokeInviteTarget.lastName} · ${revokeInviteTarget.email} · ${revokeInviteTarget.role.toLowerCase()}` : undefined}
        description="The invitation link stops working straight away, so the invitee can no longer join with it."
        consequences={[
          'The invite link they were sent stops working immediately.',
          'No staff account is created from this invitation.',
          'If they still need access, a new invitation has to be sent.',
        ]}
        confirmLabel="Revoke invitation"
        busyLabel="Revoking…"
        cancelLabel="Keep invitation"
        errorFallback="Failed to revoke invitation."
        onClose={() => setRevokeInviteTarget(null)}
        onConfirm={() => (revokeInviteTarget ? handleRevokeInvite(revokeInviteTarget) : Promise.resolve())}
      />

      <ToastContainer toasts={toast.toasts} onClose={toast.removeToast} />
    </PageTransition>
  );
};

export default UserManagementPage;
