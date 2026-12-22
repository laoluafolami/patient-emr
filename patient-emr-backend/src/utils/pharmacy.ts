import { Prisma } from '@prisma/client';

export const MAX_PRICE_KOBO = 100_000_000; // ₦1,000,000 per unit

export const DRUG_FORMS = ['TABLET', 'CAPSULE', 'SYRUP', 'INJECTION', 'CREAM', 'OTHER'] as const;

export const formatNaira = (kobo: number): string =>
  `₦${(kobo / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 })}`;

export interface PaymentGateInput {
  status: string;
  totalKobo: number;
  amountPaidKobo: number;
  isHmo: boolean;
  claimStatus: string;
  claimApprovedAmountKobo: number | null;
  invoiceNumber?: string;
}

/**
 * Payment rule for the dispensary: medications are paid for before they are handed out.
 * HMO patients never pay from pocket — their medication is released once the HMO approves
 * the claim for the full outstanding balance (any unpaid part of a partly-approved claim
 * must still be paid first).
 */
export function pharmacyPaymentGate(invoice: PaymentGateInput | null | undefined): { cleared: boolean; reason: string | null } {
  if (!invoice) return { cleared: false, reason: 'No pharmacy invoice has been raised for this medication yet.' };
  if (invoice.status === 'VOID') {
    return { cleared: false, reason: 'The pharmacy invoice for this medication was voided. Raise a new invoice before dispensing.' };
  }
  const balance = Math.max(invoice.totalKobo - invoice.amountPaidKobo, 0);
  if (invoice.status === 'PAID' || balance === 0) return { cleared: true, reason: null };

  if (invoice.isHmo) {
    if (invoice.claimStatus === 'APPROVED' || invoice.claimStatus === 'SETTLED') {
      const approved = invoice.claimApprovedAmountKobo ?? 0;
      if (approved >= balance) return { cleared: true, reason: null };
      return {
        cleared: false,
        reason: `HMO approved ${formatNaira(approved)} of the ${formatNaira(balance)} balance. Collect ${formatNaira(balance - approved)} from the patient before dispensing.`,
      };
    }
    if (invoice.claimStatus === 'REJECTED') {
      return { cleared: false, reason: 'The HMO rejected this claim. The patient must pay the balance before dispensing.' };
    }
    return {
      cleared: false,
      reason: 'Awaiting HMO approval. Dispense once the HMO approves the claim, or once the patient pays.',
    };
  }

  return {
    cleared: false,
    reason: `Payment of ${formatNaira(balance)} is outstanding. Medications are dispensed after payment.`,
  };
}

export interface PharmacyChargeInput {
  patientId: string;
  visitId: string | null;
  issuedById: string;
  description: string;
  quantity: number;
  unitPriceKobo: number;
  hmoProvider: string | null;
  hmoMemberId: string | null;
}

/**
 * Adds a medication charge to the open pharmacy invoice for the visit (creating one when
 * there is none). A settled/submitted claim or a paid invoice is never modified; a fresh
 * invoice is raised instead. Must run inside the caller's transaction.
 */
export async function addPharmacyCharge(
  tx: Prisma.TransactionClient,
  input: PharmacyChargeInput
): Promise<{ invoiceId: string; invoiceNumber: string }> {
  const totalKobo = input.quantity * input.unitPriceKobo;

  const open = input.visitId
    ? await tx.invoice.findFirst({
        where: {
          pharmacyVisitId: input.visitId,
          status: { in: ['ISSUED', 'PARTIALLY_PAID'] },
          claimStatus: { in: ['NONE', 'PENDING'] },
        },
        orderBy: { createdAt: 'desc' },
      })
    : null;

  if (open) {
    await tx.invoiceItem.create({
      data: {
        invoiceId: open.id,
        description: input.description,
        category: 'MEDICATION',
        quantity: input.quantity,
        unitPriceKobo: input.unitPriceKobo,
        totalKobo,
      },
    });
    await tx.invoice.update({
      where: { id: open.id },
      data: { subtotalKobo: { increment: totalKobo }, totalKobo: { increment: totalKobo } },
    });
    return { invoiceId: open.id, invoiceNumber: open.invoiceNumber };
  }

  const isHmo = Boolean(input.hmoProvider && input.hmoMemberId);
  const seqRows = await tx.$queryRaw<Array<{ nextval: bigint }>>`SELECT nextval('invoice_number_seq') AS nextval`;
  const invoiceNumber = `INV-${String(Number(seqRows[0]?.nextval ?? 0)).padStart(5, '0')}`;
  const created = await tx.invoice.create({
    data: {
      invoiceNumber,
      patientId: input.patientId,
      visitId: input.visitId,
      issuedById: input.issuedById,
      subtotalKobo: totalKobo,
      discountKobo: 0,
      totalKobo,
      isHmo,
      hmoProvider: isHmo ? input.hmoProvider : null,
      hmoMemberId: isHmo ? input.hmoMemberId : null,
      claimStatus: isHmo ? 'PENDING' : 'NONE',
      pharmacyVisitId: input.visitId,
      items: {
        create: [
          {
            description: input.description,
            category: 'MEDICATION',
            quantity: input.quantity,
            unitPriceKobo: input.unitPriceKobo,
            totalKobo,
          },
        ],
      },
    },
  });
  return { invoiceId: created.id, invoiceNumber };
}
