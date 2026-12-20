import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from '../motion';

interface Props {
  open: boolean;
  title: string;
  description?: string;
  placeholder?: string;
  confirmLabel: string;
  tone?: 'danger' | 'primary';
  required?: boolean;
  busy?: boolean;
  error?: string | null;
  onClose: () => void;
  onConfirm: (reason: string) => void;
}

/** Small centred dialog that collects an optional (or required) reason before a destructive/important action. */
export const ReasonDialog: React.FC<Props> = ({ open, title, description, placeholder, confirmLabel, tone = 'primary', required = false, busy = false, error, onClose, onConfirm }) => {
  const [reason, setReason] = useState('');
  useEffect(() => { if (open) setReason(''); }, [open]);

  const accent = tone === 'danger'
    ? 'from-error-500 to-error-600 shadow-error-500/20'
    : 'from-blue-500 to-cyan-400 shadow-blue-500/20';

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 bg-black/50 backdrop-blur-sm z-[60] flex items-center justify-center p-4"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={busy ? undefined : onClose}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={title}
            className="bg-white dark:bg-neutral-900 rounded-2xl shadow-elevation-4 w-full max-w-md border border-neutral-100 dark:border-neutral-800 overflow-hidden"
            initial={{ opacity: 0, y: 24, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.97 }}
            transition={{ type: 'spring', stiffness: 340, damping: 28 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className={`h-1.5 bg-gradient-to-r ${accent}`} />
            <div className="p-6 space-y-4">
              <div>
                <h3 className="font-bold text-neutral-900 dark:text-white">{title}</h3>
                {description && <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-1">{description}</p>}
              </div>
              <textarea
                autoFocus
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={placeholder}
                rows={3}
                className="w-full px-3 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-sm text-neutral-900 dark:text-white placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-400 transition-all resize-none"
              />
              {error && <p className="text-xs text-error-600 dark:text-error-400">{error}</p>}
              <div className="flex gap-3">
                <button onClick={onClose} disabled={busy} className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-neutral-600 dark:text-neutral-300 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-all disabled:opacity-50">Cancel</button>
                <button
                  onClick={() => onConfirm(reason.trim())}
                  disabled={busy || (required && !reason.trim())}
                  className={`flex-1 py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r ${accent} shadow-lg disabled:opacity-50 disabled:cursor-not-allowed transition-all`}
                >
                  {busy ? 'Working…' : confirmLabel}
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
