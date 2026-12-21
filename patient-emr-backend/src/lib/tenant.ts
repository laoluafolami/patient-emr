import { AsyncLocalStorage } from 'async_hooks';

/**
 * Multi-tenancy context. Every clinic is an Organisation; all clinical rows carry an
 * organisationId and the Prisma extension in src/lib/prisma.ts scopes each query to the
 * organisation stored here. The auth middleware opens this store around every authenticated
 * request so route handlers never see another clinic's data.
 */

export const DEFAULT_ORGANISATION_ID = 'org_default';

interface TenantStore {
  organisationId: string;
  /** Platform-console requests: tenant tables are read and written without clinic scoping. */
  bypass?: boolean;
}

const storage = new AsyncLocalStorage<TenantStore>();

/** Run `fn` with all database access scoped to one organisation. */
export const runWithTenant = <T>(organisationId: string, fn: () => T): T =>
  storage.run({ organisationId }, fn);

/**
 * Run `fn` with clinic scoping switched off. Only the platform console (mounted under
 * /api/platform behind the PLATFORM_* role guard) may use this; never call it from a
 * clinic-facing route.
 */
export const runUnscoped = <T>(fn: () => T): T =>
  storage.run({ organisationId: getTenantOrganisationId() ?? DEFAULT_ORGANISATION_ID, bypass: true }, fn);

/** True while inside runUnscoped (platform console). */
export const isTenantBypassed = (): boolean => storage.getStore()?.bypass === true;

/** The organisation of the current request, or undefined for system-level work (login, health checks, jobs). */
export const getTenantOrganisationId = (): string | undefined => storage.getStore()?.organisationId;

/**
 * Organisation to stamp on new rows. Writes outside a request (seeds, tests, pre-login flows
 * such as a patient filling in a public form) land in the default organisation.
 */
export const currentOrganisationId = (): string =>
  storage.getStore()?.organisationId ?? DEFAULT_ORGANISATION_ID;
