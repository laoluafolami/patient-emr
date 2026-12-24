import React, { useCallback, useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { platformService, formatDate, apiErrorMessage } from '../../services/saasService';
import { useAuth } from '../../context/AuthContext';
import { buttonGhost, buttonPrimary, ErrorNote, Field, Flyout, GlassCard, inputCls, Skeleton, StatusPill } from '../../components/platform/ui';
import { ConfirmActionModal } from '../../components/ConfirmActionModal';

const emptyForm = { email: '', firstName: '', lastName: '', role: 'PLATFORM_SUPPORT', password: '' };

export const PlatformStaff: React.FC = () => {
  const { user } = useAuth();
  const isOwner = user?.role === 'PLATFORM_OWNER';
  const [rows, setRows] = useState<any[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [edit, setEdit] = useState<any>(null);
  const [deactivateTarget, setDeactivateTarget] = useState<any | null>(null);
  const [editForm, setEditForm] = useState({ role: 'PLATFORM_SUPPORT', password: '' });

  const load = useCallback(() => {
    setError(null);
    platformService.staff().then(setRows).catch((e) => setError(apiErrorMessage(e, 'Could not load platform staff.')));
  }, []);
  useEffect(() => { load(); }, [load]);

  const invite = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('invite'); setActionError(null); setNotice(null);
    try {
      const created = await platformService.createStaff(form);
      setNotice(`${created.firstName} ${created.lastName} can now sign in with ${created.email}. Share the password securely — it is not shown again.`);
      setForm(emptyForm); load();
    } catch (err) { setActionError(apiErrorMessage(err, 'Could not create the staff account.')); } finally { setBusy(null); }
  };

  const toggleStatus = async (member: any, rethrow = false) => {
    setBusy(member.id); setActionError(null); setNotice(null);
    try {
      const next = member.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
      await platformService.updateStaff(member.id, { status: next });
      setNotice(`${member.firstName} ${member.lastName} is now ${next.toLowerCase()}.${next === 'INACTIVE' ? ' Their sessions were signed out.' : ''}`);
      load();
    } catch (err) { setActionError(apiErrorMessage(err)); if (rethrow) throw err; } finally { setBusy(null); }
  };

  const saveEdit = async () => {
    if (!edit) return;
    setBusy(edit.id); setActionError(null);
    try {
      await platformService.updateStaff(edit.id, { role: editForm.role, ...(editForm.password ? { password: editForm.password } : {}) });
      setNotice(`${edit.firstName}'s access was updated.`); setEdit(null); load();
    } catch (err) { setActionError(apiErrorMessage(err)); } finally { setBusy(null); }
  };

  return (
    <div className="space-y-4">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-lime-600 dark:text-lime-400">Support staff</p>
        <h1 className="text-2xl font-black tracking-tight mt-1">People who run the platform</h1>
        <p className="text-sm text-slate-500 mt-0.5">Owners manage plans, billing and staff. Support staff can view clinics and extend trials, suspend or reactivate clinics.</p>
      </div>

      {error && <ErrorNote message={error} onRetry={load} />}
      {notice && <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} className="rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300">{notice}</motion.div>}
      {actionError && <ErrorNote message={actionError} />}

      <div className="grid gap-4 lg:grid-cols-[1fr_340px] items-start">
        <GlassCard className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="text-left text-[11px] uppercase tracking-wider text-slate-500 border-b border-slate-200 dark:border-white/10">
                <tr>{['Member', 'Role', 'Status', 'MFA', 'Joined', ''].map((h) => <th key={h} className="px-4 py-3 font-semibold">{h}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                {!rows && [0, 1].map((i) => <tr key={i}><td colSpan={6} className="px-4 py-4"><div className="h-6 animate-pulse rounded bg-slate-100 dark:bg-white/5" /></td></tr>)}
                {rows?.map((m, i) => (
                  <motion.tr key={m.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.04 }}>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <span className="grid h-9 w-9 place-items-center rounded-full bg-gradient-to-br from-lime-300 to-emerald-400 text-sm font-black text-slate-950">{m.firstName?.[0]}{m.lastName?.[0]}</span>
                        <div><p className="font-semibold text-slate-900 dark:text-white">{m.firstName} {m.lastName} {m.id === user?.id && <span className="text-[11px] font-normal text-slate-500">(you)</span>}</p><p className="text-[11px] text-slate-500">{m.email}</p></div>
                      </div>
                    </td>
                    <td className="px-4 py-3"><span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${m.role === 'PLATFORM_OWNER' ? 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300' : 'bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300'}`}>{m.role === 'PLATFORM_OWNER' ? 'Owner' : 'Support'}</span></td>
                    <td className="px-4 py-3"><StatusPill status={m.status} /></td>
                    <td className="px-4 py-3 text-slate-500">{m.mfaEnabled ? 'On' : 'Off'}</td>
                    <td className="px-4 py-3 text-slate-500 whitespace-nowrap">{formatDate(m.createdAt)}</td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      {isOwner && m.id !== user?.id && (
                        <div className="inline-flex gap-2">
                          <button className="text-xs font-semibold text-lime-700 dark:text-lime-400 hover:underline" onClick={() => { setEdit(m); setEditForm({ role: m.role, password: '' }); }}>Edit</button>
                          <button disabled={busy === m.id} className="text-xs font-semibold text-rose-600 hover:underline disabled:opacity-50" onClick={() => { if (m.status === 'ACTIVE') setDeactivateTarget(m); else void toggleStatus(m); }}>{m.status === 'ACTIVE' ? 'Deactivate' : 'Reactivate'}</button>
                        </div>
                      )}
                    </td>
                  </motion.tr>
                ))}
              </tbody>
            </table>
          </div>
        </GlassCard>

        {isOwner ? (
          <GlassCard className="p-5">
            <h2 className="font-bold">Add support staff</h2>
            <p className="text-xs text-slate-500 mt-0.5 mb-4">They sign in at the normal login page and land in this console.</p>
            <form onSubmit={invite} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <Field label="First name"><input required className={inputCls} value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} /></Field>
                <Field label="Last name"><input required className={inputCls} value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} /></Field>
              </div>
              <Field label="Work email"><input required type="email" className={inputCls} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
              <Field label="Role">
                <select className={inputCls} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                  <option value="PLATFORM_SUPPORT">Support staff — view, extend trials, suspend/reactivate</option>
                  <option value="PLATFORM_OWNER">Owner — full access including billing & plans</option>
                </select>
              </Field>
              <Field label="Temporary password" hint="At least 8 characters with upper, lower, number and symbol."><input required type="text" autoComplete="new-password" className={inputCls} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></Field>
              <button disabled={busy === 'invite'} className={buttonPrimary + ' w-full'}>{busy === 'invite' ? 'Creating…' : 'Create account'}</button>
            </form>
          </GlassCard>
        ) : (
          <GlassCard className="p-5 text-sm text-slate-500">Only platform owners can add or change staff.</GlassCard>
        )}
      </div>

      <Flyout open={Boolean(edit)} onClose={() => setEdit(null)} title={edit ? `Edit ${edit.firstName} ${edit.lastName}` : ''} width="max-w-md">
        {edit && (
          <div className="space-y-4">
            <Field label="Role">
              <select className={inputCls} value={editForm.role} onChange={(e) => setEditForm({ ...editForm, role: e.target.value })}>
                <option value="PLATFORM_SUPPORT">Support staff</option>
                <option value="PLATFORM_OWNER">Owner</option>
              </select>
            </Field>
            <Field label="Reset password (optional)" hint="Leave blank to keep the current password. Resetting signs them out everywhere."><input type="text" autoComplete="new-password" className={inputCls} value={editForm.password} onChange={(e) => setEditForm({ ...editForm, password: e.target.value })} /></Field>
            <div className="flex gap-2">
              <button disabled={busy === edit.id} className={buttonPrimary + ' flex-1'} onClick={saveEdit}>{busy === edit.id ? 'Saving…' : 'Save changes'}</button>
              <button className={buttonGhost} onClick={() => setEdit(null)}>Cancel</button>
            </div>
          </div>
        )}
      </Flyout>

      <ConfirmActionModal
        open={deactivateTarget !== null}
        title="Deactivate this staff account?"
        subject={deactivateTarget ? `${deactivateTarget.firstName} ${deactivateTarget.lastName} · ${deactivateTarget.email} · ${deactivateTarget.role === 'PLATFORM_OWNER' ? 'Owner' : 'Support staff'}` : undefined}
        description="They lose access to the platform console right away. Their account and activity history are kept."
        consequences={[
          'They are signed out of the console on every device immediately.',
          'Any sign-in attempt is refused until the account is reactivated.',
          'You can reactivate them here at any time.',
        ]}
        confirmLabel="Deactivate account"
        busyLabel="Deactivating…"
        cancelLabel="Keep access"
        errorFallback="Could not deactivate this account."
        onClose={() => setDeactivateTarget(null)}
        onConfirm={async () => {
          if (!deactivateTarget) return;
          await toggleStatus(deactivateTarget, true);
          setDeactivateTarget(null);
        }}
      />
    </div>
  );
};

export default PlatformStaff;
