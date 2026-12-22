import prisma from '../lib/prisma';
import { runUnscoped } from '../lib/tenant';

/**
 * Emails are unique across every clinic, but the tenant proxy only shows the current clinic's
 * users. Any flow that creates an account (invite, admin create-user, front-desk registration)
 * must use this cross-clinic lookup so a taken email is a clear 409 instead of a P2002 crash.
 */
export const findAccountByEmail = (email: string) =>
  runUnscoped(() => prisma.user.findUnique({ where: { email }, select: { id: true } }));

/** Prisma unique-constraint violation (P2002), e.g. two requests racing for the same email. */
export const isUniqueViolation = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: string }).code === 'P2002';
