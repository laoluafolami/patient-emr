import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from './motion';
import { apiErrorMessage } from '../services/saasService';

export interface ConfirmActionModalProps {
  open: boolean;
  /** One line that names the action, e.g. "Suspend this clinic?" */
  title: string;
  /** The specific thing being acted on, shown under the title. */
  subject?: React.ReactNode;
  description?: React.ReactNode;
  /** Short "what will happen" bullets. */
  consequences?: string[];
  confirmLabel: string;
  busyLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'warning';
  /** Make the user type an exact phrase (e.g. the clinic name) before the button unlocks. */
  requireText?: { label: string; expected: string; placeholder?: string };
  reason?: { label?: string; placeholder?: string; required?: boolean; minLength?: number; maxLength?: number };
  /** Ask for the user's current password (re-authentication before a data-releasing or destructive action). */
  secret?: { label: string; placeholder?: string; hint?: string };
  errorFallback?: string;
  onClose: () => void;
  onConfirm: (reason: string, secret: string) => void | Promise<void>;
}

const WarningIcon: React.FC = () => (
  <svg className="w-6 h-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
    <path d="M12 9v4" />
    <path d="M12 17h.01" />
  </svg>
);

/**
 * Shared confirmation dialog for delete / cancel / void / revoke / deactivate actions.
 * Centred, portalled to <body> (so an open fly-out's transform cannot clip or trap it),
 * and always offers a way back out before anything is applied.
 */
export const ConfirmActionModal: React.FC<ConfirmActionModalProps> = ({
  open,
  title,
  subject,
  description,
  consequences,
  confirmLabel,
  busyLabel = 'Working…',
  cancelLabel = 'Cancel',
  tone = 'danger',
  requireText,
  reason,
  secret,
  errorFallback,
  onClose,
  onConfirm,
}) => {
  const [typed, setTyped] = useState('');
  const [reasonText, setReasonText] = useState('');
  const [secretText, setSecretText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const typedRef = useRef<HTMLInputElement>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const secretRef = useRef<HTMLInputElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descId = useId();
  const typedId = useId();
  const reasonId = useId();
  const secretId = useId();

  useEffect(() => {
    if (!open) return;
    setTyped('');
    setReasonText('');
    setSecretText('');
    setError(null);
    setBusy(false);
    const t = window.setTimeout(() => {
      if (requireText) typedRef.current?.focus();
      else if (reason?.required) reasonRef.current?.focus();
      else if (secret) secretRef.current?.focus();
      else cancelRef.current?.focus();
    }, 60);
    return () => window.clearTimeout(t);
    // Only reset when the dialog opens, not when callbacks change identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Capture phase: Escape closes this dialog only, not a fly-out underneath it.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      if (!busy) onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, busy, onClose]);

  const expected = requireText?.expected.trim().toLowerCase() ?? '';
  const typedOk = !requireText || typed.trim().toLowerCase() === expected;
  const minLen = reason?.minLength ?? 1;
  const reasonOk = !reason?.required || reasonText.trim().length >= minLen;
  const secretOk = !secret || secretText.length > 0;
  const canConfirm = !busy && typedOk && reasonOk && secretOk;

  const close = () => {
    if (!busy) onClose();
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canConfirm) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm(reasonText.trim(), secretText);
    } catch (err) {
      setError(apiErrorMessage(err, errorFallback || 'Something went wrong. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  if (typeof document === 'undefined') return null;

  const danger = tone === 'danger';
  const accent = danger ? 'from-error-500 via-rose-500 to-error-600' : 'from-amber-400 via-orange-400 to-amber-500';
  const iconBox = danger
    ? 'bg-error-50 text-error-600 dark:bg-error-500/15 dark:text-error-400'
    : 'bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300';
  const ring = danger ? 'bg-error-400/50' : 'bg-amber-400/50';
  const dot = danger ? 'bg-error-500' : 'bg-amber-500';
  const confirmBtn = danger
    ? 'bg-error-600 hover:bg-error-700 focus-visible:ring-error-500/40'
    : 'bg-amber-600 hover:bg-amber-700 focus-visible:ring-amber-500/40';

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-[90] flex items-center justify-center overflow-y-auto p-4"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
        >
          <motion.div
            className="absolute inset-0 bg-neutral-950/60 backdrop-blur-sm"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={close}
          />
          <motion.form
            onSubmit={submit}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={description || consequences?.length ? descId : undefined}
            className="relative my-auto w-full max-w-md overflow-hidden rounded-3xl border border-neutral-200/70 bg-white shadow-2xl dark:border-neutral-700/60 dark:bg-neutral-900"
            initial={{ opacity: 0, y: 28, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 360, damping: 30 }}
          >
            <div className={`h-1.5 w-full bg-gradient-to-r ${accent}`} />
            <div className="p-6">
              <div className="flex items-start gap-4">
                <motion.span
                  className={`relative grid h-12 w-12 shrink-0 place-items-center rounded-2xl ${iconBox}`}
                  initial={{ scale: 0.5, rotate: -14 }}
                  animate={{ scale: 1, rotate: 0 }}
                  transition={{ type: 'spring', stiffness: 420, damping: 16, delay: 0.05 }}
                >
                  <motion.span
                    className={`absolute inset-0 rounded-2xl ${ring}`}
                    animate={{ scale: [1, 1.45], opacity: [0.55, 0] }}
                    transition={{ duration: 1.8, repeat: Infinity, ease: 'easeOut' }}
                  />
                  <WarningIcon />
                </motion.span>
                <div className="min-w-0 pt-0.5">
                  <h2 id={titleId} className="font-headline text-lg font-extrabold leading-tight text-neutral-900 dark:text-white">
                    {title}
                  </h2>
                  {subject && <div className="mt-1 break-words text-sm font-medium text-neutral-600 dark:text-neutral-300">{subject}</div>}
                </div>
              </div>

              <div id={descId}>
                {description && (
                  <p className="mt-4 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">{description}</p>
                )}

                {consequences && consequences.length > 0 && (
                  <ul className="mt-4 space-y-2 rounded-2xl border border-neutral-200/70 bg-neutral-50 p-3.5 dark:border-neutral-700/60 dark:bg-white/[0.03]">
                    {consequences.map((line) => (
                      <li key={line} className="flex gap-2.5 text-[13px] leading-snug text-neutral-600 dark:text-neutral-300">
                        <span className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${dot}`} />
                        <span>{line}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {requireText && (
                <div className="mt-4">
                  <label htmlFor={typedId} className="block text-xs font-semibold text-neutral-700 dark:text-neutral-200">
                    {requireText.label}
                  </label>
                  <input
                    id={typedId}
                    ref={typedRef}
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    disabled={busy}
                    value={typed}
                    onChange={(e) => setTyped(e.target.value)}
                    placeholder={requireText.placeholder}
                    className={`mt-1.5 w-full rounded-xl border bg-white px-3 py-2.5 text-sm text-neutral-900 placeholder:text-neutral-500 dark:placeholder:text-neutral-400 outline-none transition focus:ring-2 dark:bg-neutral-800 dark:text-white ${
                      typed && !typedOk
                        ? 'border-error-300 focus:ring-error-500/30 dark:border-error-500/50'
                        : typed
                          ? 'border-emerald-400 focus:ring-emerald-500/30 dark:border-emerald-500/60'
                          : 'border-neutral-200 focus:ring-primary-500/30 dark:border-neutral-700'
                    }`}
                  />
                  <p className={`mt-1 text-xs ${typed && !typedOk ? 'text-error-600 dark:text-error-400' : 'text-neutral-500 dark:text-neutral-400'}`}>
                    {typed && !typedOk ? 'Not quite — it must match exactly.' : 'This unlocks the button once it matches.'}
                  </p>
                </div>
              )}

              {secret && (
                <div className="mt-4">
                  <label htmlFor={secretId} className="block text-xs font-semibold text-neutral-700 dark:text-neutral-200">
                    {secret.label}
                  </label>
                  <input
                    id={secretId}
                    ref={secretRef}
                    type="password"
                    autoComplete="current-password"
                    disabled={busy}
                    value={secretText}
                    onChange={(e) => setSecretText(e.target.value)}
                    placeholder={secret.placeholder}
                    className="mt-1.5 w-full rounded-xl border border-neutral-200 bg-white px-3 py-2.5 text-sm text-neutral-900 placeholder:text-neutral-500 dark:placeholder:text-neutral-400 outline-none transition focus:ring-2 focus:ring-primary-500/30 dark:border-neutral-700 dark:bg-neutral-800 dark:text-white"
                  />
                  <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                    {secret.hint ?? 'We ask for your password so a stolen session cannot do this on its own.'}
                  </p>
                </div>
              )}

              {reason && (
                <div className="mt-4">
                  <label htmlFor={reasonId} className="block text-xs font-semibold text-neutral-700 dark:text-neutral-200">
                    {reason.label ?? 'Reason'}{reason.required ? '' : ' (optional)'}
                  </label>
                  <textarea
                    id={reasonId}
                    ref={reasonRef}
                    rows={2}
                    disabled={busy}
                    maxLength={reason.maxLength ?? 300}
                    value={reasonText}
                    onChange={(e) => setReasonText(e.target.value)}
                    placeholder={reason.placeholder}
                    className="mt-1.5 w-full resize-none rounded-xl border border-neutral-200 bg-white px-3 py-2.5 text-sm text-neutral-900 placeholder:text-neutral-500 dark:placeholder:text-neutral-400 outline-none transition focus:ring-2 focus:ring-error-500/30 dark:border-neutral-700 dark:bg-neutral-800 dark:text-white"
                  />
                  {reason.required && !reasonOk && (
                    <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                      {minLen > 1 ? `At least ${minLen} characters.` : 'A short reason is required.'}
                    </p>
                  )}
                </div>
              )}

              {error && (
                <motion.div
                  role="alert"
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="mt-4 rounded-xl border border-error-200 bg-error-50 px-3 py-2 text-xs text-error-700 dark:border-error-500/30 dark:bg-error-500/10 dark:text-error-300"
                >
                  {error}
                </motion.div>
              )}

              <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <button
                  ref={cancelRef}
                  type="button"
                  onClick={close}
                  disabled={busy}
                  className="rounded-xl border border-neutral-200 bg-white px-4 py-2.5 text-sm font-semibold text-neutral-700 transition hover:bg-neutral-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400/40 disabled:opacity-50 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-200 dark:hover:bg-neutral-700"
                >
                  {cancelLabel}
                </button>
                <button
                  type="submit"
                  disabled={!canConfirm}
                  className={`inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold text-white shadow-lg transition focus-visible:outline-none focus-visible:ring-2 disabled:cursor-not-allowed disabled:bg-neutral-200 disabled:text-neutral-500 disabled:shadow-none dark:disabled:bg-neutral-700 dark:disabled:text-neutral-300 ${confirmBtn}`}
                >
                  {busy && (
                    <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white" aria-hidden="true" />
                  )}
                  {busy ? busyLabel : confirmLabel}
                </button>
              </div>
              <p className="mt-3 text-right text-xs text-neutral-500 dark:text-neutral-400">Esc takes you back without changing anything.</p>
            </div>
          </motion.form>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
};

export default ConfirmActionModal;
