import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from '../../components/motion';
import { ToastContainer, useToast } from '../../components/Toast';
import { Field, inputCls, PatientAvatar } from '../clinical/ui';
import {
  apiMessage,
  BillingItemCategory,
  billingService,
  CreateInvoicePayload,
  ExistingPatient,
  formatNaira,
  Invoice,
  koboFromNaira,
  visitService,
} from '../../services/emrService';
import { Money } from './ui';

interface Props {
  open: boolean;
  onClose: () => void;
  onCreated: (invoice: Invoice) => void;
}

interface ItemRow {
  key: string;
  description: string;
  category: BillingItemCategory;
  quantity: string;
  unitPrice: string;
}

const CATEGORIES: Array<{ value: BillingItemCategory; label: string }> = [
  { value: 'CONSULTATION', label: 'Consultation' },
  { value: 'LAB', label: 'Laboratory' },
  { value: 'MEDICATION', label: 'Medication' },
  { value: 'PROCEDURE', label: 'Procedure' },
  { value: 'OTHER', label: 'Other' },
];

const blankRow = (category: BillingItemCategory = 'CONSULTATION'): ItemRow => ({
  key: Math.random().toString(36).slice(2),
  description: '',
  category,
  quantity: '1',
  unitPrice: '',
});

export const NewInvoiceFlyout: React.FC<Props> = ({ open, onClose, onCreated }) => {
  const { toasts, success, error: toastError, removeToast } = useToast();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ExistingPatient[]>([]);
  const [searching, setSearching] = useState(false);
  const [patient, setPatient] = useState<ExistingPatient | null>(null);
  const [rows, setRows] = useState<ItemRow[]>([blankRow()]);
  const [discount, setDiscount] = useState('');
  const [notes, setNotes] = useState('');
  const [isHmo, setIsHmo] = useState(false);
  const [hmoProvider, setHmoProvider] = useState('');
  const [hmoMemberId, setHmoMemberId] = useState('');
  const [busy, setBusy] = useState(false);
  const searchSeq = useRef(0);

  // Reset the form each time the panel opens.
  useEffect(() => {
    if (!open) return;
    setQuery('');
    setResults([]);
    setPatient(null);
    setRows([blankRow()]);
    setDiscount('');
    setNotes('');
    setIsHmo(false);
    setHmoProvider('');
    setHmoMemberId('');
  }, [open]);

  // Debounced patient lookup.
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }
    const seq = ++searchSeq.current;
    setSearching(true);
    const t = setTimeout(async () => {
      try {
        const found = await visitService.searchPatients(q);
        if (seq === searchSeq.current) setResults(found);
      } catch {
        if (seq === searchSeq.current) setResults([]);
      } finally {
        if (seq === searchSeq.current) setSearching(false);
      }
    }, 300);
    return () => clearTimeout(t);
  }, [query]);

  const choosePatient = (p: ExistingPatient) => {
    setPatient(p);
    setResults([]);
    setQuery('');
    const provider = p.patientProfile?.hmoProvider || '';
    if (provider) {
      setIsHmo(true);
      setHmoProvider(provider);
      setHmoMemberId(p.patientProfile?.hmoMemberId || '');
    }
  };

  const updateRow = (key: string, patch: Partial<ItemRow>) =>
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const totals = useMemo(() => {
    const lineTotals = rows.map((r) => {
      const qty = Math.max(0, Math.floor(Number(r.quantity) || 0));
      const unit = koboFromNaira(r.unitPrice) ?? 0;
      return qty * unit;
    });
    const subtotal = lineTotals.reduce((a, b) => a + b, 0);
    const discountKobo = koboFromNaira(discount) ?? 0;
    return { lineTotals, subtotal, discountKobo, total: Math.max(subtotal - discountKobo, 0) };
  }, [rows, discount]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!patient) return toastError('Choose the patient this invoice is for.');
    const items: CreateInvoicePayload['items'] = [];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const quantity = Math.floor(Number(r.quantity));
      const unitPriceKobo = koboFromNaira(r.unitPrice);
      if (!r.description.trim()) return toastError(`Item ${i + 1}: enter a description.`);
      if (!Number.isFinite(quantity) || quantity < 1) return toastError(`Item ${i + 1}: quantity must be a whole number of at least 1.`);
      if (unitPriceKobo === null || unitPriceKobo <= 0) return toastError(`Item ${i + 1}: enter a valid unit price in Naira.`);
      items.push({ description: r.description.trim(), category: r.category, quantity, unitPriceKobo });
    }
    if (discount.trim() && koboFromNaira(discount) === null) return toastError('Enter the discount in Naira, e.g. 500 or 500.50.');
    if ((koboFromNaira(discount) ?? 0) > totals.subtotal) return toastError('The discount cannot be larger than the subtotal.');
    if (isHmo && !hmoProvider.trim()) return toastError('Enter the HMO provider for this claim.');

    const payload: CreateInvoicePayload = {
      patientId: patient.id,
      items,
      discountKobo: totals.discountKobo || undefined,
      notes: notes.trim() || undefined,
      isHmo,
      hmoProvider: isHmo ? hmoProvider.trim() : undefined,
      hmoMemberId: isHmo ? hmoMemberId.trim() || undefined : undefined,
    };
    setBusy(true);
    try {
      const res = await billingService.create(payload);
      success(`Invoice ${res.data.invoice.invoiceNumber} created for ${formatNaira(res.data.invoice.totalKobo)}.`);
      onCreated(res.data.invoice);
    } catch (err) {
      toastError(apiMessage(err, 'Could not create the invoice.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <AnimatePresence>
        {open && (
          <motion.div className="fixed inset-0 z-50 flex justify-end" initial="hidden" animate="show" exit="hidden">
            <motion.div
              className="absolute inset-0 bg-neutral-950/40 backdrop-blur-[2px]"
              variants={{ hidden: { opacity: 0 }, show: { opacity: 1 } }}
              transition={{ duration: 0.25 }}
              onClick={onClose}
            />
            <motion.aside
              role="dialog"
              aria-modal="true"
              aria-label="New invoice"
              className="relative h-full w-full max-w-xl bg-neutral-50 dark:bg-neutral-950 shadow-2xl border-l border-neutral-100 dark:border-neutral-800 flex flex-col"
              variants={{ hidden: { x: '100%' }, show: { x: 0 } }}
              transition={{ type: 'spring', stiffness: 320, damping: 34 }}
            >
              <div className="relative overflow-hidden px-6 py-5 bg-gradient-to-br from-sky-600 via-indigo-600 to-violet-600 text-white">
                <div className="absolute -top-10 -right-10 w-44 h-44 rounded-full bg-white/10 blur-2xl" />
                <div className="relative flex items-center justify-between gap-4">
                  <div>
                    <p className="text-[11px] uppercase tracking-widest font-bold text-white/70">Billing</p>
                    <h2 className="text-xl font-bold font-headline">New invoice</h2>
                    <p className="text-xs text-white/80 mt-0.5">Issue a bill to a patient. It is saved immediately and can be paid in person or online.</p>
                  </div>
                  <button onClick={onClose} aria-label="Close panel" className="p-2 rounded-xl bg-white/10 hover:bg-white/20 transition-colors">
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                </div>
              </div>

              <form onSubmit={submit} className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
                {/* Patient */}
                <section className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-5">
                  <h3 className="text-sm font-bold text-neutral-900 dark:text-white mb-3">Patient</h3>
                  {patient ? (
                    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="flex items-center gap-3">
                      <PatientAvatar first={patient.firstName} last={patient.lastName} tone="from-indigo-400 to-violet-400" />
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-neutral-900 dark:text-white truncate">
                          {patient.firstName} {patient.lastName}
                        </p>
                        <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
                          {patient.patientProfile?.patientId ? `${patient.patientProfile.patientId} · ` : ''}
                          {patient.email}
                          {patient.patientProfile?.hmoProvider ? ` · ${patient.patientProfile.hmoProvider}` : ''}
                        </p>
                      </div>
                      <button type="button" onClick={() => setPatient(null)} className="text-xs font-semibold text-primary-600 dark:text-primary-400 hover:underline">
                        Change
                      </button>
                    </motion.div>
                  ) : (
                    <div>
                      <div className="relative">
                        <input
                          className={`${inputCls} pl-9`}
                          value={query}
                          onChange={(e) => setQuery(e.target.value)}
                          placeholder="Search by name, patient ID, phone or email…"
                          autoFocus
                        />
                        <svg className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-4.35-4.35M17 11a6 6 0 11-12 0 6 6 0 0112 0z" />
                        </svg>
                        {searching && <span className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 rounded-full border-2 border-indigo-500 border-t-transparent animate-spin" />}
                      </div>
                      <AnimatePresence>
                        {results.length > 0 && (
                          <motion.ul
                            initial={{ opacity: 0, y: -6, height: 0 }}
                            animate={{ opacity: 1, y: 0, height: 'auto' }}
                            exit={{ opacity: 0, y: -6, height: 0 }}
                            className="mt-2 rounded-xl border border-neutral-100 dark:border-neutral-800 overflow-hidden divide-y divide-neutral-50 dark:divide-neutral-800"
                          >
                            {results.map((p) => (
                              <li key={p.id}>
                                <button type="button" onClick={() => choosePatient(p)} className="w-full flex items-center gap-3 px-3 py-2.5 text-left hover:bg-indigo-50/60 dark:hover:bg-indigo-950/30 transition-colors">
                                  <PatientAvatar first={p.firstName} last={p.lastName} size="sm" tone="from-sky-400 to-indigo-400" />
                                  <span className="min-w-0">
                                    <span className="block text-sm font-semibold text-neutral-900 dark:text-white truncate">
                                      {p.firstName} {p.lastName}
                                    </span>
                                    <span className="block text-xs text-neutral-500 dark:text-neutral-400 truncate">
                                      {p.patientProfile?.patientId || '—'} · {p.email}
                                      {p.patientProfile?.hmoProvider ? ` · ${p.patientProfile.hmoProvider}` : ''}
                                    </span>
                                  </span>
                                </button>
                              </li>
                            ))}
                          </motion.ul>
                        )}
                      </AnimatePresence>
                      {query.trim().length >= 2 && !searching && results.length === 0 && (
                        <p className="mt-2 text-xs text-neutral-500 dark:text-neutral-400">No patients match “{query.trim()}”. Register them at reception first.</p>
                      )}
                    </div>
                  )}
                </section>

                {/* Items */}
                <section className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-5 space-y-3">
                  <h3 className="text-sm font-bold text-neutral-900 dark:text-white">Items</h3>
                  <AnimatePresence initial={false}>
                    {rows.map((r, idx) => (
                      <motion.div
                        key={r.key}
                        layout
                        initial={{ opacity: 0, y: -8 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, x: 24, height: 0, marginBottom: 0 }}
                        transition={{ duration: 0.22 }}
                        className="rounded-xl border border-neutral-100 dark:border-neutral-800 p-3 space-y-2 bg-neutral-50/60 dark:bg-neutral-950/40 overflow-hidden"
                      >
                        <div className="flex items-center gap-2">
                          <input
                            className={inputCls}
                            value={r.description}
                            onChange={(e) => updateRow(r.key, { description: e.target.value })}
                            placeholder={`Item ${idx + 1} — e.g. General consultation`}
                            aria-label={`Item ${idx + 1} description`}
                          />
                          {rows.length > 1 && (
                            <button
                              type="button"
                              onClick={() => setRows((prev) => prev.filter((x) => x.key !== r.key))}
                              aria-label={`Remove item ${idx + 1}`}
                              className="p-2 rounded-xl text-neutral-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors flex-shrink-0"
                            >
                              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                              </svg>
                            </button>
                          )}
                        </div>
                        <div className="grid grid-cols-12 gap-2 items-end">
                          <label className="col-span-5 block">
                            <span className="block text-[11px] font-semibold text-neutral-500 dark:text-neutral-400 mb-1">Category</span>
                            <select className={inputCls} value={r.category} onChange={(e) => updateRow(r.key, { category: e.target.value as BillingItemCategory })}>
                              {CATEGORIES.map((c) => (
                                <option key={c.value} value={c.value}>
                                  {c.label}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label className="col-span-2 block">
                            <span className="block text-[11px] font-semibold text-neutral-500 dark:text-neutral-400 mb-1">Qty</span>
                            <input className={inputCls} inputMode="numeric" value={r.quantity} onChange={(e) => updateRow(r.key, { quantity: e.target.value })} />
                          </label>
                          <label className="col-span-5 block">
                            <span className="block text-[11px] font-semibold text-neutral-500 dark:text-neutral-400 mb-1">Unit price (₦)</span>
                            <input className={inputCls} inputMode="decimal" value={r.unitPrice} onChange={(e) => updateRow(r.key, { unitPrice: e.target.value })} placeholder="0.00" />
                          </label>
                        </div>
                        <p className="text-right text-xs text-neutral-500 dark:text-neutral-400">
                          Line total: <Money kobo={totals.lineTotals[idx] || 0} className="font-semibold text-neutral-700 dark:text-neutral-200" />
                        </p>
                      </motion.div>
                    ))}
                  </AnimatePresence>
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.98 }}
                    onClick={() => setRows((prev) => [...prev, blankRow(prev[prev.length - 1]?.category || 'CONSULTATION')])}
                    className="w-full py-2.5 rounded-xl border border-dashed border-neutral-300 dark:border-neutral-700 text-sm font-semibold text-neutral-600 dark:text-neutral-300 hover:border-indigo-400 hover:text-indigo-600 dark:hover:text-indigo-300 transition-colors"
                  >
                    + Add another item
                  </motion.button>
                </section>

                {/* Totals, discount, HMO */}
                <section className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-100 dark:border-neutral-800 p-5 space-y-4">
                  <div className="space-y-1 text-sm">
                    <div className="flex justify-between text-neutral-500 dark:text-neutral-400">
                      <span>Subtotal</span>
                      <Money kobo={totals.subtotal} />
                    </div>
                    {totals.discountKobo > 0 && (
                      <div className="flex justify-between text-emerald-600 dark:text-emerald-400">
                        <span>Discount</span>
                        <span>
                          −<Money kobo={totals.discountKobo} />
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between text-lg font-bold text-neutral-900 dark:text-white pt-1">
                      <span>Total due</span>
                      <Money kobo={totals.total} />
                    </div>
                  </div>
                  <div className="grid sm:grid-cols-2 gap-3">
                    <Field label="Discount (₦, optional)">
                      <input className={inputCls} inputMode="decimal" value={discount} onChange={(e) => setDiscount(e.target.value)} placeholder="0.00" />
                    </Field>
                    <Field label="Note (optional)">
                      <input className={inputCls} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Shown on the invoice" maxLength={200} />
                    </Field>
                  </div>
                  <div className="pt-1">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={isHmo}
                      onClick={() => setIsHmo((v) => !v)}
                      className="flex items-center gap-3 text-sm font-semibold text-neutral-800 dark:text-neutral-100"
                    >
                      <span className={`relative w-11 h-6 rounded-full transition-colors ${isHmo ? 'bg-gradient-to-r from-amber-400 to-orange-500' : 'bg-neutral-300 dark:bg-neutral-700'}`}>
                        <motion.span layout transition={{ type: 'spring', stiffness: 500, damping: 32 }} className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow ${isHmo ? 'left-[22px]' : 'left-0.5'}`} />
                      </span>
                      <span>
                        <span aria-hidden="true">🛡️ </span>HMO claim (bill the patient's HMO)
                      </span>
                    </button>
                    <AnimatePresence initial={false}>
                      {isHmo && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: 'auto', opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
                          className="overflow-hidden"
                        >
                          <div className="grid sm:grid-cols-2 gap-3 pt-3">
                            <Field label="HMO provider" required>
                              <input className={inputCls} value={hmoProvider} onChange={(e) => setHmoProvider(e.target.value)} placeholder="e.g. AXA Mansard Health" />
                            </Field>
                            <Field label="HMO member ID">
                              <input className={inputCls} value={hmoMemberId} onChange={(e) => setHmoMemberId(e.target.value)} placeholder="Member / enrollee number" />
                            </Field>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                </section>

                <div className="sticky bottom-0 -mx-6 px-6 py-4 bg-neutral-50/95 dark:bg-neutral-950/95 backdrop-blur border-t border-neutral-100 dark:border-neutral-800 flex items-center justify-between gap-3">
                  <div className="text-sm">
                    <span className="text-neutral-500 dark:text-neutral-400">Total due </span>
                    <Money kobo={totals.total} className="text-lg font-bold text-neutral-900 dark:text-white" />
                  </div>
                  <div className="flex gap-2">
                    <button type="button" onClick={onClose} className="px-4 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 text-sm font-semibold text-neutral-600 dark:text-neutral-300">
                      Cancel
                    </button>
                    <motion.button
                      whileTap={{ scale: 0.97 }}
                      type="submit"
                      disabled={busy || !patient}
                      className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 text-white text-sm font-semibold shadow-elevation-2 disabled:opacity-60"
                    >
                      {busy ? 'Creating…' : 'Create invoice'}
                    </motion.button>
                  </div>
                </div>
              </form>
            </motion.aside>
          </motion.div>
        )}
      </AnimatePresence>
      <ToastContainer toasts={toasts} onClose={removeToast} />
    </>
  );
};
