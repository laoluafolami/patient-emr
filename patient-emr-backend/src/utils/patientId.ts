import { Prisma, PrismaClient } from '@prisma/client';
import prisma from '../lib/prisma';

type Db = PrismaClient | Prisma.TransactionClient;

const PREFIX = 'P-';
const MIN_DIGITS = 4;

/** Format a chart sequence number as a short patient ID, e.g. P-0042. */
export function formatPatientId(sequence: number): string {
  return `${PREFIX}${String(sequence).padStart(MIN_DIGITS, '0')}`;
}

/**
 * Allocate the next short patient chart ID from a Postgres sequence, so two
 * simultaneous registrations can never be handed the same number.
 */
export async function nextPatientId(db: Db = prisma): Promise<string> {
  const rows = await db.$queryRaw<Array<{ nextval: bigint }>>`SELECT nextval('patient_chart_number_seq') AS nextval`;
  const value = Number(rows[0]?.nextval ?? 0);
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error('Could not allocate a patient chart number.');
  }
  return formatPatientId(value);
}
