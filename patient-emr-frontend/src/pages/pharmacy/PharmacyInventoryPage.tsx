import React, { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { ToastContainer, useToast } from '../../components/Toast';
import { EmptyState } from '../../components/dashboard/EmptyState';
import { AmbientOrbs, AnimatedNumber, ErrorPanel, Flyout, MotionCard, PageTransition, PageLoader, fadeUp, staggerContainer } from '../../components/motion';
import { useLiveData } from '../../hooks/useLiveData';
import {
  apiMessage,
  Drug,
  DRUG_FORM_LABEL,
  DrugForm,
  formatDate,
  formatNaira,
  koboFromNaira,
  PharmacyAlerts,
  pharmacyService,
} from '../../services/emrService';
import { Field, inputCls, toDateInputSafe } from './pharmacyUtils';

const FORMS = Object.keys(DRUG_FORM_LABEL) as DrugForm[];

interface DrugDraft {
  name: string;
  genericName: string;
  strength: string;
  form: DrugForm;
  price: string;
  reorderLevel: string;
  isActive: boolean;
}

const emptyDraft = (): DrugDraft => ({ name: '', genericName: '', strength: '', form: 'TABLET', price: '', reorderLevel: '10', isActive: true });

const draftFrom = (d: Drug): DrugDraft => ({
  name: d.name,
  genericName: d.genericName || '',
  strength: d.strength || '',
  form: d.form,
  price: (d.unitPriceKobo / 100).toString(),
  reorderLevel: String(d.reorderLevel),
  isActive: d.isActive,
});

export const PharmacyInventoryPage: React.FC = () => {
  const { toasts, success, error: toastError, removeToast } = useToast();
  const { data, loading, error, refresh } = useLiveData<{ drugs: Drug[]; alerts: PharmacyAlerts }>(() => pharmacyService.inventory(), [], 15000);
  const [search, setSearch] = useState('');
  const [drugFlyout, setDrugFlyout] = useState<{ mode: 'add' } | { mode: 'edit'; drug: Drug } | null>(null);
  const [draft, setDraft] = useState<DrugDraft>(emptyDraft());
  const [savingDrug, setSavingDrug] = useState(false);
  const [stockDrug, setStockDrug] = useState<Drug | null>(null);
  const [batchNumber, setBatchNumber] = useState('');
  const [batchQty, setBatchQty] = useState('');
  const [batchExpiry, setBatchExpiry] = useState('');
  const [receiving, setReceiving] = useState(false);
  const [drugError, setDrugError] = useState('');
  const [stockError, setStockError] = useState('');

  const drugs = useMemo(() => data?.drugs || [], [data]);
  const alerts = data?.alerts;

  const stats = useMemo(
    () => ({
      items: drugs.filter((d) => d.isActive).length,
      units: drugs.reduce((s, d) => s + (d.totalStock || 0), 0),
      value: drugs.reduce((s, d) => s + (d.inventoryValueKobo || 0), 0),
      low: alerts?.lowStock.length || 0,
      expiring: alerts?.expiringSoon.length || 0,
    }),
    [drugs, alerts]
  );

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return drugs;
    return drugs.filter((d) => `${d.name} ${d.genericName || ''} ${d.strength || ''} ${DRUG_FORM_LABEL[d.form]}`.toLowerCase().includes(q));
  }, [drugs, search]);

  const openAdd = () => {
    setDraft(emptyDraft());
    setDrugError('');
    setDrugFlyout({ mode: 'add' });
  };
  const openEdit = (drug: Drug) => {
    setDraft(draftFrom(drug));
    setDrugError('');
    setDrugFlyout({ mode: 'edit', drug });
  };
  const openStock = (drug: Drug) => {
    setStockDrug(drug);
    setBatchNumber('');
    setBatchQty('');
    setBatchExpiry('');
    setStockError('');
  };

  const saveDrug = async () => {
    if (savingDrug) return;
    if (!draft.name.trim()) return setDrugError('Drug name is required.');
    const unitPriceKobo = koboFromNaira(draft.price);
    if (unitPriceKobo === null || unitPriceKobo <= 0) return setDrugError('Enter a valid unit price in Naira, e.g. 1500 or 1,500.00.');
    const reorderLevel = Number(draft.reorderLevel);
    if (!Number.isInteger(reorderLevel) || reorderLevel < 0) return setDrugError('Reorder level must be a whole number (0 or more).');
    const payload = {
      name: draft.name.trim(),
      genericName: draft.genericName.trim() || null,
      strength: draft.strength.trim() || null,
      form: draft.form,
      unitPriceKobo,
      reorderLevel,
      isActive: draft.isActive,
    };
    setSavingDrug(true);
    setDrugError('');
    try {
      const res = drugFlyout?.mode === 'edit' ? await pharmacyService.updateDrug(drugFlyout.drug.id, payload) : await pharmacyService.addDrug(payload);
      success(res.message || (drugFlyout?.mode === 'edit' ? 'Drug updated.' : 'Drug added to the formulary.'));
      setDrugFlyout(null);
      void refresh(true);
    } catch (err) {
      setDrugError(apiMessage(err, 'Could not save this drug.'));
    } finally {
      setSavingDrug(false);
    }
  };

  const receiveStock = async () => {
    if (!stockDrug || receiving) return;
    if (!batchNumber.trim()) return setStockError('Batch number is required.');
    const qty = Number(batchQty);
    if (!Number.isInteger(qty) || qty <= 0) return setStockError('Quantity must be a whole number above zero.');
    if (!batchExpiry) return setStockError('Expiry date is required.');
    setReceiving(true);
    setStockError('');
    try {
      const res = await pharmacyService.receiveStock(stockDrug.id, { batchNumber: batchNumber.trim(), quantity: qty, expiryDate: batchExpiry });
      success(res.message || 'Stock received.');
      setStockDrug(null);
      void refresh(true);
    } catch (err) {
      setStockError(apiMessage(err, 'Could not receive this stock batch.'));
    } finally {
      setReceiving(false);
    }
  };

  return (
    <PageTransition>
      <ToastContainer toasts={toasts} onClose={removeToast} />
      <div className="space-y-6">
        <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-emerald-600 via-teal-500 to-cyan-500 text-white p-6 sm:p-7 shadow-elevation-3">
          <AmbientOrbs />
          <div className="relative flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-white/70">Pharmacy</p>
              <h1 className="text-2xl sm:text-3xl font-bold font-headline mt-1">Drug inventory</h1>
              <p className="text-sm text-white/80 mt-1 max-w-xl">
                The formulary doctors prescribe from. Stock is tracked by batch so expiring packs are dispensed first (FEFO) and nothing leaves the shelf past its expiry.
              </p>
            </div>
            <button
              onClick={openAdd}
              className="px-4 py-2.5 rounded-xl text-sm font-semibold text-teal-700 bg-white hover:bg-teal-50 shadow-elevation-2 transition-all hover:scale-[1.02]"
            >
              + Add drug
            </button>
          </div>
        </div>

        {error && <ErrorPanel message={error} onRetry={() => void refresh(true)} />}

        <motion.div variants={staggerContainer} initial="hidden" animate="show" className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          {[
            { label: 'Formulary items', value: stats.items, icon: '💊', tone: 'from-teal-500 to-emerald-500' },
            { label: 'Units in stock', value: stats.units, icon: '📦', tone: 'from-emerald-500 to-lime-500' },
            { label: 'Low stock', value: stats.low, icon: '⚠️', tone: 'from-amber-500 to-orange-500' },
            { label: 'Expiring ≤ 30 days', value: stats.expiring, icon: '⏳', tone: 'from-rose-500 to-pink-500' },
          ].map((s) => (
            <motion.div key={s.label} variants={fadeUp} className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-100 dark:border-neutral-800 p-4 shadow-elevation-1">
              <div className="flex items-center gap-3">
                <div className={`w-11 h-11 rounded-2xl bg-gradient-to-br ${s.tone} text-white flex items-center justify-center text-lg shadow-elevation-1`}>{s.icon}</div>
                <div>
                  <p className="text-[11px] uppercase tracking-wide font-semibold text-neutral-400">{s.label}</p>
                  <AnimatedNumber value={s.value} className="text-2xl font-bold text-neutral-900 dark:text-white tabular-nums" />
                </div>
              </div>
            </motion.div>
          ))}
          <motion.div variants={fadeUp} className="rounded-2xl bg-gradient-to-br from-neutral-900 to-neutral-800 text-white p-4 shadow-elevation-2">
            <p className="text-[11px] uppercase tracking-wide font-semibold text-white/60">Stock value</p>
            <p className="text-xl font-bold tabular-nums mt-1.5">{formatNaira(stats.value)}</p>
            <p className="text-[11px] text-white/50 mt-0.5">In-date stock at unit price</p>
          </motion.div>
        </motion.div>

        {alerts && (alerts.lowStock.length > 0 || alerts.expiringSoon.length > 0 || alerts.expired.length > 0) && (
          <motion.div variants={staggerContainer} initial="hidden" animate="show" className="grid md:grid-cols-3 gap-3">
            {alerts.lowStock.length > 0 && (
              <motion.div variants={fadeUp} className="rounded-2xl border border-amber-200 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/30 p-4">
                <p className="text-xs font-bold uppercase tracking-wide text-amber-700 dark:text-amber-300 mb-2">Low stock — reorder</p>
                <ul className="space-y-1 text-sm text-amber-900 dark:text-amber-200">
                  {alerts.lowStock.map((a) => (
                    <li key={a.id} className="flex items-center justify-between gap-2">
                      <span className="truncate">{a.name}</span>
                      <span className="tabular-nums text-xs flex-shrink-0">{a.totalStock} / {a.reorderLevel} min</span>
                    </li>
                  ))}
                </ul>
              </motion.div>
            )}
            {alerts.expiringSoon.length > 0 && (
              <motion.div variants={fadeUp} className="rounded-2xl border border-orange-200 dark:border-orange-800/60 bg-orange-50 dark:bg-orange-950/30 p-4">
                <p className="text-xs font-bold uppercase tracking-wide text-orange-700 dark:text-orange-300 mb-2">Expiring within 30 days</p>
                <ul className="space-y-1 text-sm text-orange-900 dark:text-orange-200">
                  {alerts.expiringSoon.map((a) => (
                    <li key={a.id} className="flex items-center justify-between gap-2">
                      <span className="truncate">{a.name}</span>
                      <span className="tabular-nums text-xs flex-shrink-0">{a.units} units{a.earliestExpiry ? ` · ${formatDate(a.earliestExpiry)}` : ''}</span>
                    </li>
                  ))}
                </ul>
              </motion.div>
            )}
            {alerts.expired.length > 0 && (
              <motion.div variants={fadeUp} className="rounded-2xl border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/30 p-4">
                <p className="text-xs font-bold uppercase tracking-wide text-rose-700 dark:text-rose-300 mb-2">Expired — do not dispense</p>
                <ul className="space-y-1 text-sm text-rose-900 dark:text-rose-200">
                  {alerts.expired.map((a) => (
                    <li key={a.id} className="flex items-center justify-between gap-2">
                      <span className="truncate">{a.name}</span>
                      <span className="tabular-nums text-xs flex-shrink-0">{a.units} units</span>
                    </li>
                  ))}
                </ul>
              </motion.div>
            )}
          </motion.div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search drug, generic or strength…" className={`${inputCls} sm:w-80`} />
          <button onClick={() => void refresh(true)} className="ml-auto px-3.5 py-2 rounded-xl text-xs font-semibold text-neutral-600 dark:text-neutral-300 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-colors">
            Refresh
          </button>
        </div>

        {loading && !data ? (
          <PageLoader label="Loading inventory…" />
        ) : visible.length === 0 ? (
          <EmptyState icon="📦" title={drugs.length === 0 ? 'No drugs in the formulary yet' : 'No drugs match your search'} description={drugs.length === 0 ? 'Add your first drug, then receive its first stock batch so doctors can prescribe it.' : 'Try a different name or clear the search.'} />
        ) : (
          <motion.div variants={staggerContainer} initial="hidden" animate="show" className="space-y-2.5">
            {visible.map((d) => {
              const total = d.totalStock ?? 0;
              const batches = d.batches || [];
              const earliest = batches.length > 0 ? batches.map((b) => b.expiryDate).sort()[0] : null;
              return (
                <MotionCard key={d.id} className={`rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-100 dark:border-neutral-800 p-4 shadow-elevation-1 ${d.isActive ? '' : 'opacity-60'}`}>
                  <div className="flex flex-wrap items-start gap-4">
                    <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-teal-500 to-emerald-400 text-white flex items-center justify-center text-lg flex-shrink-0 shadow-elevation-1">💊</div>
                    <div className="flex-1 min-w-[180px]">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="font-bold text-neutral-900 dark:text-white">{d.name} {d.strength ? <span className="font-semibold text-neutral-500 dark:text-neutral-400">{d.strength}</span> : null}</p>
                        <span className="px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-[11px] font-semibold text-neutral-500 dark:text-neutral-300">{DRUG_FORM_LABEL[d.form]}</span>
                        {!d.isActive && <span className="px-2 py-0.5 rounded-full bg-neutral-200 dark:bg-neutral-700 text-[11px] font-semibold text-neutral-600 dark:text-neutral-300">Inactive</span>}
                      </div>
                      <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                        {[d.genericName, `Reorder at ${d.reorderLevel}`].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-[11px] uppercase tracking-wide font-semibold text-neutral-400">Unit price</p>
                      <p className="font-bold tabular-nums text-neutral-900 dark:text-white">{formatNaira(d.unitPriceKobo)}</p>
                    </div>
                    <div className="text-right min-w-[92px]">
                      <p className="text-[11px] uppercase tracking-wide font-semibold text-neutral-400">In stock</p>
                      <p className={`font-bold tabular-nums ${total <= 0 ? 'text-rose-600 dark:text-rose-400' : (d.lowStock ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400')}`}>
                        {total}
                      </p>
                      {(d.expiringSoonUnits || 0) > 0 && <p className="text-[11px] text-orange-600 dark:text-orange-400">{d.expiringSoonUnits} expiring soon</p>}
                    </div>
                    <div className="flex gap-2 flex-shrink-0">
                      <button onClick={() => openStock(d)} className="px-3 py-2 rounded-xl text-xs font-semibold text-white bg-gradient-to-r from-teal-500 to-emerald-500 hover:from-teal-600 hover:to-emerald-600 transition-colors">
                        Receive stock
                      </button>
                      <button onClick={() => openEdit(d)} className="px-3 py-2 rounded-xl text-xs font-semibold text-neutral-600 dark:text-neutral-300 bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-colors">
                        Edit
                      </button>
                    </div>
                  </div>
                  {batches.length > 0 && (
                    <div className="mt-3 pt-3 border-t border-neutral-100 dark:border-neutral-800 flex flex-wrap gap-2">
                      {batches.map((b) => {
                        const days = Math.ceil((new Date(b.expiryDate).getTime() - Date.now()) / 86_400_000);
                        const expired = days < 0;
                        const soon = !expired && days <= 30;
                        return (
                          <span key={b.id} className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
                            expired
                              ? 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800/60'
                              : soon
                                ? 'bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-950/40 dark:text-orange-300 dark:border-orange-800/60'
                                : 'bg-neutral-50 text-neutral-600 border-neutral-200 dark:bg-neutral-800 dark:text-neutral-300 dark:border-neutral-700'
                          }`}>
                            {b.batchNumber} · {b.quantityOnHand} left · exp {formatDate(b.expiryDate)}{expired ? ' (expired)' : ''}
                          </span>
                        );
                      })}
                    </div>
                  )}
                  {earliest === null && <p className="mt-3 pt-3 border-t border-neutral-100 dark:border-neutral-800 text-xs text-neutral-400">No stock batches yet — receive stock before doctors can prescribe this drug.</p>}
                </MotionCard>
              );
            })}
          </motion.div>
        )}
      </div>

      {/* Add / edit drug */}
      <Flyout
        open={!!drugFlyout}
        onClose={() => setDrugFlyout(null)}
        title={drugFlyout?.mode === 'edit' ? 'Edit drug' : 'Add drug to formulary'}
        subtitle={drugFlyout?.mode === 'edit' ? drugFlyout.drug.name : 'Doctors can only prescribe active drugs with stock'}
        widthClass="max-w-md"
      >
        {drugFlyout && (
          <motion.div variants={staggerContainer} initial="hidden" animate="show" className="space-y-3.5">
            <motion.div variants={fadeUp}>
              <Field label="Drug name" required>
                <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="e.g. Amoxicillin" className={inputCls} />
              </Field>
            </motion.div>
            <motion.div variants={fadeUp} className="grid grid-cols-2 gap-3">
              <Field label="Generic name">
                <input value={draft.genericName} onChange={(e) => setDraft({ ...draft, genericName: e.target.value })} placeholder="e.g. Amoxicillin trihydrate" className={inputCls} />
              </Field>
              <Field label="Strength">
                <input value={draft.strength} onChange={(e) => setDraft({ ...draft, strength: e.target.value })} placeholder="e.g. 500 mg" className={inputCls} />
              </Field>
            </motion.div>
            <motion.div variants={fadeUp} className="grid grid-cols-2 gap-3">
              <Field label="Form" required>
                <select value={draft.form} onChange={(e) => setDraft({ ...draft, form: e.target.value as DrugForm })} className={inputCls}>
                  {FORMS.map((f) => (
                    <option key={f} value={f}>{DRUG_FORM_LABEL[f]}</option>
                  ))}
                </select>
              </Field>
              <Field label="Unit price (₦)" required>
                <input value={draft.price} onChange={(e) => setDraft({ ...draft, price: e.target.value })} placeholder="e.g. 1500" inputMode="decimal" className={inputCls} />
              </Field>
            </motion.div>
            <motion.div variants={fadeUp}>
              <Field label="Reorder level" hint="Alert when in-date stock falls to or below this many units.">
                <input type="number" min={0} value={draft.reorderLevel} onChange={(e) => setDraft({ ...draft, reorderLevel: e.target.value })} className={inputCls} />
              </Field>
            </motion.div>
            <motion.div variants={fadeUp}>
              <label className="flex items-center gap-2.5 text-sm text-neutral-700 dark:text-neutral-200">
                <input type="checkbox" checked={draft.isActive} onChange={(e) => setDraft({ ...draft, isActive: e.target.checked })} className="w-4 h-4 rounded accent-teal-600" />
                Active — visible to doctors in the formulary picker
              </label>
            </motion.div>
            {drugError && <p className="text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 rounded-xl px-3 py-2">{drugError}</p>}
            <button onClick={() => void saveDrug()} disabled={savingDrug} className="w-full py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-teal-500 to-emerald-500 hover:from-teal-600 hover:to-emerald-600 shadow-elevation-2 transition-all hover:scale-[1.01] disabled:opacity-50">
              {savingDrug ? 'Saving…' : drugFlyout.mode === 'edit' ? 'Save changes' : 'Add drug'}
            </button>
          </motion.div>
        )}
      </Flyout>

      {/* Receive stock */}
      <Flyout
        open={!!stockDrug}
        onClose={() => setStockDrug(null)}
        title="Receive stock batch"
        subtitle={stockDrug ? `${stockDrug.name}${stockDrug.strength ? ` ${stockDrug.strength}` : ''}` : undefined}
        widthClass="max-w-md"
      >
        {stockDrug && (
          <motion.div variants={staggerContainer} initial="hidden" animate="show" className="space-y-3.5">
            <motion.p variants={fadeUp} className="text-xs text-neutral-500 dark:text-neutral-400">
              Each batch has its own expiry. Dispensing always takes the earliest-expiring batch first (FEFO); expired units are never handed out. Receiving the same batch number and expiry tops up that batch.
            </motion.p>
            <motion.div variants={fadeUp}>
              <Field label="Batch number" required>
                <input value={batchNumber} onChange={(e) => setBatchNumber(e.target.value)} placeholder="e.g. AMX-2401" className={inputCls} />
              </Field>
            </motion.div>
            <motion.div variants={fadeUp} className="grid grid-cols-2 gap-3">
              <Field label="Quantity (units)" required>
                <input type="number" min={1} value={batchQty} onChange={(e) => setBatchQty(e.target.value)} placeholder="e.g. 200" className={inputCls} />
              </Field>
              <Field label="Expiry date" required>
                <input type="date" value={batchExpiry} min={toDateInputSafe(new Date())} onChange={(e) => setBatchExpiry(e.target.value)} className={inputCls} />
              </Field>
            </motion.div>
            {stockError && <p className="text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 rounded-xl px-3 py-2">{stockError}</p>}
            <button onClick={() => void receiveStock()} disabled={receiving} className="w-full py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-teal-500 to-emerald-500 hover:from-teal-600 hover:to-emerald-600 shadow-elevation-2 transition-all hover:scale-[1.01] disabled:opacity-50">
              {receiving ? 'Receiving…' : 'Receive stock'}
            </button>
          </motion.div>
        )}
      </Flyout>
    </PageTransition>
  );
};
