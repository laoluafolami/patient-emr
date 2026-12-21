import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { apiMessage, FormularyDrug, formatNaira, Prescription, prescriptionService } from '../../services/emrService';
import { useApi } from '../../hooks/useApi';
import { Field, inputCls } from '../clinical/ui';

interface Props {
  patientId: string | null;
  visitId: string | null;
  onToast: (kind: 'success' | 'error', message: string) => void;
}

const FREQUENCIES = ['Once daily', 'Twice daily', 'Three times daily', 'Four times daily', 'Every 8 hours', 'Every 12 hours', 'At bedtime', 'As needed (PRN)', 'Single dose'];

const drugLabel = (d: FormularyDrug) => `${d.name}${d.strength ? ` ${d.strength}` : ''} · ${d.form.toLowerCase()}`;

/** Patient-facing status of a prescription that has been sent to the pharmacy. Doctors never see prices or invoice totals here. */
const pharmacyState = (rx: Prescription): { label: string; tone: string } | null => {
  const d = rx.dispense;
  if (!d) return rx.sentToPharmacyAt ? { label: 'Sent to pharmacy', tone: 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800/60' } : null;
  if (d.status === 'DISPENSED') return { label: 'Dispensed', tone: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60' };
  if (d.status === 'PARTIAL') return { label: `Partly dispensed (${d.quantityDispensed}/${d.quantity})`, tone: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/60' };
  if (d.status === 'CANCELLED') return { label: 'Cancelled', tone: 'bg-neutral-100 text-neutral-500 border-neutral-200 dark:bg-neutral-800 dark:text-neutral-400 dark:border-neutral-700' };
  if (d.paymentCleared) return { label: 'Paid · ready at pharmacy', tone: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60' };
  if (d.paymentReason === 'HMO_PENDING') return { label: 'Awaiting HMO approval', tone: 'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/40 dark:text-violet-300 dark:border-violet-800/60' };
  if (d.paymentReason === 'HMO_REJECTED') return { label: 'HMO claim rejected', tone: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800/60' };
  return { label: 'Awaiting payment at front desk', tone: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/60' };
};

/**
 * Structured prescribing for the consultation screen: pick a drug from the pharmacy formulary, set dose and
 * quantity, then send it straight to the dispensary queue (which raises the medication charge).
 */
export const PrescriptionPanel: React.FC<Props> = ({ patientId, visitId, onToast }) => {
  const { data: formulary, reload: reloadFormulary } = useApi<FormularyDrug[]>(() => prescriptionService.formulary(), []);
  const [existing, setExisting] = useState<Prescription[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [drugId, setDrugId] = useState('');
  const [dosage, setDosage] = useState('');
  const [frequency, setFrequency] = useState(FREQUENCIES[1]);
  const [quantity, setQuantity] = useState('1');
  const [instructions, setInstructions] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const loadList = async () => {
    if (!patientId) return;
    setLoadingList(true);
    try {
      const list = await prescriptionService.list({ patientId });
      setExisting(list);
    } catch {
      // The formulary picker still works; the list will refresh on the next save or completion.
    } finally {
      setLoadingList(false);
    }
  };

  useEffect(() => {
    void loadList();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patientId, visitId]);

  const drugs = useMemo(() => formulary || [], [formulary]);
  const selected = drugs.find((d) => d.id === drugId) || null;

  const inStock = drugs.filter((d) => d.stockOnHand > 0);
  const outOfStock = drugs.filter((d) => d.stockOnHand <= 0);

  // Prescriptions written in this visit (or, before the visit row is attached, any still-unsent ones).
  const visitPrescriptions = useMemo(() => {
    const mine = existing.filter((rx) => (visitId ? rx.visitId === visitId : !rx.sentToPharmacyAt));
    return mine.sort((a, b) => new Date(b.createdAt || b.startDate || 0).getTime() - new Date(a.createdAt || a.startDate || 0).getTime());
  }, [existing, visitId]);

  const onPickDrug = (id: string) => {
    setDrugId(id);
    setError('');
    const d = drugs.find((x) => x.id === id);
    if (d) {
      const formWord = d.form === 'TABLET' || d.form === 'CAPSULE' ? d.form.toLowerCase() + 's' : d.form.toLowerCase();
      setDosage(d.strength ? `${d.strength} ${formWord}` : formWord);
    }
  };

  const prescribe = async (sendNow: boolean) => {
    if (!patientId || submitting) return;
    if (!drugId || !selected) return setError('Choose a drug from the formulary.');
    const qty = Number(quantity);
    if (!Number.isInteger(qty) || qty < 1 || qty > 1000) return setError('Quantity must be a whole number between 1 and 1000.');
    if (!dosage.trim()) return setError('Enter the dose, e.g. "500 mg tablets".');
    if (!frequency.trim()) return setError('Choose how often the drug is taken.');
    setSubmitting(true);
    setError('');
    try {
      const created = await prescriptionService.create({
        patientId,
        drugId,
        quantity: qty,
        visitId: visitId || undefined,
        dosage: dosage.trim(),
        frequency,
        instructions: instructions.trim() || undefined,
      });
      const rx = created.data.prescription;
      if (sendNow) {
        const sent = await prescriptionService.sendToPharmacy(rx.id);
        onToast('success', sent.message || 'Sent to the pharmacy.');
      } else {
        onToast('success', created.message || 'Prescription saved.');
      }
      setDrugId('');
      setDosage('');
      setQuantity('1');
      setInstructions('');
      await loadList();
      void reloadFormulary();
    } catch (err) {
      setError(apiMessage(err, 'Could not prescribe this drug.'));
    } finally {
      setSubmitting(false);
    }
  };

  const sendExisting = async (rx: Prescription) => {
    if (sendingId) return;
    setSendingId(rx.id);
    try {
      const sent = await prescriptionService.sendToPharmacy(rx.id);
      onToast('success', sent.message || 'Sent to the pharmacy.');
      await loadList();
    } catch (err) {
      onToast('error', apiMessage(err, 'Could not send this prescription to the pharmacy.'));
    } finally {
      setSendingId(null);
    }
  };

  if (!patientId) return null;

  return (
    <div className="rounded-2xl border border-teal-200/70 dark:border-teal-800/50 bg-gradient-to-br from-teal-50/70 via-white to-emerald-50/50 dark:from-teal-950/30 dark:via-neutral-900 dark:to-emerald-950/20 p-4 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-wide text-teal-700 dark:text-teal-300">Prescribe from pharmacy formulary</p>
          <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
            Sending a prescription raises its charge automatically: paid-before-dispense for self-pay patients, or HMO approval for covered patients — they never pay from pocket.
          </p>
        </div>
        <span className="text-[11px] font-semibold text-teal-700 dark:text-teal-300 bg-teal-100/70 dark:bg-teal-900/40 px-2.5 py-1 rounded-full flex-shrink-0">{inStock.length} in stock</span>
      </div>

      {visitPrescriptions.length > 0 && (
        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">Prescriptions this visit</p>
          <AnimatePresence initial={false}>
            {visitPrescriptions.map((rx) => {
              const state = pharmacyState(rx);
              return (
                <motion.div
                  key={rx.id}
                  layout
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, height: 0 }}
                  className="rounded-xl bg-white dark:bg-neutral-800/80 border border-neutral-100 dark:border-neutral-700 px-3 py-2.5 flex flex-wrap items-center gap-2"
                >
                  <div className="flex-1 min-w-[160px]">
                    <p className="text-sm font-semibold text-neutral-900 dark:text-white">
                      {rx.medicationName} <span className="font-normal text-neutral-500 dark:text-neutral-400">· {rx.dosage}</span>
                    </p>
                    <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                      {rx.frequency} · {rx.quantity ?? 1} unit(s){rx.instructions ? ` · ${rx.instructions}` : ''}
                    </p>
                  </div>
                  {state ? (
                    <span className={`px-2 py-0.5 rounded-full border text-[11px] font-semibold ${state.tone}`}>{state.label}</span>
                  ) : (
                    <button
                      onClick={() => void sendExisting(rx)}
                      disabled={sendingId === rx.id}
                      className="px-3 py-1.5 rounded-lg text-[11px] font-semibold text-white bg-gradient-to-r from-teal-500 to-emerald-500 hover:from-teal-600 hover:to-emerald-600 transition-colors disabled:opacity-50"
                    >
                      {sendingId === rx.id ? 'Sending…' : 'Send to pharmacy'}
                    </button>
                  )}
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      )}

      {drugs.length === 0 ? (
        <p className="text-xs text-neutral-500 dark:text-neutral-400 bg-white/70 dark:bg-neutral-800/60 rounded-xl px-3 py-2.5">
          The pharmacy formulary is empty. Ask the pharmacist to add drugs and receive stock; until then, use the treatment notes below.
        </p>
      ) : (
        <motion.div layout className="grid sm:grid-cols-2 gap-3">
          <div className="sm:col-span-2">
            <Field label="Drug" required hint={selected ? `${formatNaira(selected.unitPriceKobo)} per unit · ${selected.stockOnHand} in stock${selected.genericName ? ` · ${selected.genericName}` : ''}` : undefined}>
              <select value={drugId} onChange={(e) => onPickDrug(e.target.value)} className={inputCls}>
                <option value="">Select a drug…</option>
                {inStock.length > 0 && (
                  <optgroup label="In stock">
                    {inStock.map((d) => (
                      <option key={d.id} value={d.id}>{drugLabel(d)} — {d.stockOnHand} in stock</option>
                    ))}
                  </optgroup>
                )}
                {outOfStock.length > 0 && (
                  <optgroup label="Out of stock (cannot be dispensed yet)">
                    {outOfStock.map((d) => (
                      <option key={d.id} value={d.id}>{drugLabel(d)} — out of stock</option>
                    ))}
                  </optgroup>
                )}
              </select>
            </Field>
          </div>
          <Field label="Dose" required>
            <input value={dosage} onChange={(e) => setDosage(e.target.value)} placeholder="e.g. 500 mg tablets" className={inputCls} />
          </Field>
          <Field label="How often" required>
            <select value={frequency} onChange={(e) => setFrequency(e.target.value)} className={inputCls}>
              {FREQUENCIES.map((f) => (
                <option key={f} value={f}>{f}</option>
              ))}
            </select>
          </Field>
          <Field label="Quantity (units)" required>
            <input type="number" min={1} max={1000} value={quantity} onChange={(e) => setQuantity(e.target.value)} className={inputCls} />
          </Field>
          <Field label="Instructions (optional)">
            <input value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="e.g. Take after food" className={inputCls} />
          </Field>
          {selected && selected.stockOnHand < (Number(quantity) || 0) && (
            <p className="sm:col-span-2 text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 rounded-lg px-3 py-2">
              Only {selected.stockOnHand} unit(s) of {selected.name} are in date. The pharmacy can dispense the rest once stock is received.
            </p>
          )}
          {error && <p className="sm:col-span-2 text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 rounded-xl px-3 py-2">{error}</p>}
          <div className="sm:col-span-2 flex flex-wrap gap-2">
            <button
              onClick={() => void prescribe(true)}
              disabled={submitting || !drugId}
              className="flex-1 min-w-[180px] py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-teal-500 to-emerald-500 hover:from-teal-600 hover:to-emerald-600 shadow-elevation-2 transition-all hover:scale-[1.01] disabled:opacity-50 disabled:hover:scale-100"
            >
              {submitting ? 'Sending…' : 'Prescribe & send to pharmacy'}
            </button>
            <button
              onClick={() => void prescribe(false)}
              disabled={submitting || !drugId}
              className="px-4 py-2.5 rounded-xl text-sm font-semibold text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800/60 hover:bg-teal-100 dark:hover:bg-teal-900/40 transition-colors disabled:opacity-50"
            >
              Save without sending
            </button>
          </div>
          {loadingList && <p className="sm:col-span-2 text-[11px] text-neutral-400">Refreshing prescriptions…</p>}
        </motion.div>
      )}
    </div>
  );
};
