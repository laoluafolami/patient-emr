import { Prisma, PrismaClient } from '@prisma/client';
import { currentOrganisationId, getTenantOrganisationId, isTenantBypassed } from './tenant';

/**
 * Models that belong to one clinic. Session and MfaRecoveryCode are global.
 * Keep this list in sync with the models that have an organisationId in prisma/schema.prisma.
 */
export const TENANT_MODELS = new Set<string>([
  'User',
  'PatientProfile',
  'DoctorProfile',
  'NurseProfile',
  'Appointment',
  'DoctorLeave',
  'WaitlistEntry',
  'VitalSign',
  'LabResult',
  'Prescription',
  'Consultation',
  'Report',
  'PatientRecord',
  'Message',
  'Notification',
  'ActivityLog',
  'Visit',
  'LabOrder',
  'PatientAccessGrant',
  'Invite',
  'Invoice',
  'InvoiceItem',
  'Payment',
  'Drug',
  'StockBatch',
  'PrescriptionDispense',
  'DispenseItem',
  'SystemSetting',
  'Subscription',
  'SubscriptionPayment',
  'DataExport',
]);

/** relation field name -> target model, taken from the Prisma schema at runtime. */
const RELATIONS: Record<string, Record<string, string>> = {};
for (const model of Prisma.dmmf.datamodel.models) {
  RELATIONS[model.name] = {};
  for (const field of model.fields) {
    if (field.kind === 'object') RELATIONS[model.name][field.name] = field.type;
  }
}

const WRITE_DATA_OPS = new Set(['update', 'updateMany', 'delete', 'deleteMany']);
const READ_OPS = new Set([
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'count',
  'aggregate',
  'groupBy',
  // Prisma 5+ lets findUnique/update/delete carry extra non-unique filters alongside the unique key.
  'findUnique',
  'findUniqueOrThrow',
  'update',
  'updateMany',
  'delete',
  'deleteMany',
]);

const isObject = (value: unknown): value is Record<string, any> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Stamp organisationId on nested creates (e.g. `user.create({ data: { patientProfile: { create: {...} } } })`). */
function scopeNested(model: string, payload: Record<string, any>, orgId: string): void {
  const relations = RELATIONS[model] || {};
  for (const key of Object.keys(payload)) {
    const target = relations[key];
    if (!target || !TENANT_MODELS.has(target)) continue;
    const value = payload[key];
    if (!value) continue;
    const ops = Array.isArray(value) ? value : [value];
    for (const op of ops) {
      if (!isObject(op)) continue;
      if (op.create !== undefined) {
        const rows = Array.isArray(op.create) ? op.create : [op.create];
        for (const row of rows) {
          if (!isObject(row)) continue;
          row.organisationId = row.organisationId ?? orgId;
          scopeNested(target, row, orgId);
        }
      }
      if (isObject(op.createMany) && op.createMany.data !== undefined) {
        const rows = Array.isArray(op.createMany.data) ? op.createMany.data : [op.createMany.data];
        for (const row of rows) {
          if (!isObject(row)) continue;
          row.organisationId = row.organisationId ?? orgId;
          scopeNested(target, row, orgId);
        }
      }
      if (isObject(op.connectOrCreate) && isObject(op.connectOrCreate.create)) {
        op.connectOrCreate.create.organisationId = op.connectOrCreate.create.organisationId ?? orgId;
        scopeNested(target, op.connectOrCreate.create, orgId);
      }
      if (isObject(op.upsert)) {
        if (isObject(op.upsert.create)) {
          op.upsert.create.organisationId = op.upsert.create.organisationId ?? orgId;
          scopeNested(target, op.upsert.create, orgId);
        }
        if (isObject(op.upsert.update)) scopeNested(target, op.upsert.update, orgId);
      }
      if (op.update !== undefined) {
        const updates = Array.isArray(op.update) ? op.update : [op.update];
        for (const upd of updates) {
          if (!isObject(upd)) continue;
          if (isObject(upd.data)) scopeNested(target, upd.data, orgId);
          else scopeNested(target, upd, orgId);
        }
      }
      if (isObject(op.updateMany) && isObject(op.updateMany.data)) {
        scopeNested(target, op.updateMany.data, orgId);
      }
    }
  }
}

function scopeCreate(model: string, data: any, orgId: string): any {
  if (Array.isArray(data)) return data.map((row) => scopeCreate(model, row, orgId));
  if (!isObject(data)) return data;
  const copy: Record<string, any> = { ...data };
  copy.organisationId = copy.organisationId ?? orgId;
  scopeNested(model, copy, orgId);
  return copy;
}

/** Delegates for tenant models, keyed by the camelCase property name on the Prisma client. */
const TENANT_DELEGATES = new Map<string, string>();
for (const model of Prisma.dmmf.datamodel.models) {
  if (TENANT_MODELS.has(model.name)) {
    TENANT_DELEGATES.set(model.name[0].toLowerCase() + model.name.slice(1), model.name);
  }
}

/** Delegate methods that take args we rewrite; everything else (fields, etc.) passes through. */
const TENANT_OPERATIONS = new Set([
  ...READ_OPS,
  'create',
  'createMany',
  'createManyAndReturn',
  'upsert',
]);

/**
 * Rewrite the arguments of one tenant-model call. Runs synchronously in the caller's async
 * context (Prisma extension hooks lose AsyncLocalStorage, which is why this is a proxy rather
 * than $extends).
 */
function scopeArgs(model: string, operation: string, originalArgs: unknown): Record<string, any> {
  const args: Record<string, any> = isObject(originalArgs) ? { ...originalArgs } : {};
  // Platform console: unscoped by design (walled off in src/routes/platform.ts).
  if (isTenantBypassed()) return args;
  const orgId = getTenantOrganisationId();
  const writeOrg = orgId ?? currentOrganisationId();

  if (operation === 'create') {
    args.data = scopeCreate(model, args.data, writeOrg);
  } else if (operation === 'createMany' || operation === 'createManyAndReturn') {
    args.data = scopeCreate(model, args.data, writeOrg);
  } else if (operation === 'upsert') {
    args.create = scopeCreate(model, args.create, writeOrg);
    if (isObject(args.update)) {
      args.update = { ...args.update };
      scopeNested(model, args.update, writeOrg);
    }
    if (orgId) args.where = { ...(args.where || {}), organisationId: orgId };
  } else {
    // Reads and writes by id: add the tenant to the where clause, so another clinic's row is
    // simply "not found" and can be neither read nor changed.
    if (orgId) args.where = { ...(args.where || {}), organisationId: orgId };
    if (WRITE_DATA_OPS.has(operation) && isObject(args.data)) {
      args.data = { ...args.data };
      scopeNested(model, args.data, writeOrg);
    }
  }
  return args;
}

function wrapDelegate(delegate: any, model: string): any {
  return new Proxy(delegate, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      if (typeof prop !== 'string' || typeof value !== 'function' || !TENANT_OPERATIONS.has(prop)) {
        return typeof value === 'function' ? value.bind(target) : value;
      }
      return (args?: unknown) => value.call(target, scopeArgs(model, prop, args));
    },
  });
}

function wrapClient(client: any): PrismaClient {
  const delegates = new Map<string, any>();
  return new Proxy(client, {
    get(target, prop) {
      if (typeof prop === 'string' && TENANT_DELEGATES.has(prop)) {
        if (!delegates.has(prop)) delegates.set(prop, wrapDelegate(target[prop], TENANT_DELEGATES.get(prop)!));
        return delegates.get(prop);
      }
      if (prop === '$transaction') {
        return (arg: any, options?: any) => {
          // Interactive transactions hand out a transaction client that must stay tenant-scoped.
          if (typeof arg === 'function') return target.$transaction((tx: any) => arg(wrapClient(tx)), options);
          return target.$transaction(arg, options);
        };
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

// Prevent multiple instances of Prisma Client in development
declare global {
  // eslint-disable-next-line no-var
  var prisma: PrismaClient | undefined;
}

/**
 * Every tenant-model call is rewritten by the proxy above to carry the current request's
 * organisationId (or, outside a request, to be unscoped on reads / go to the default
 * organisation on writes). Raw SQL ($queryRaw) bypasses the proxy and must filter itself.
 */
function createPrismaClient(): PrismaClient {
  const base = new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['query', 'error', 'warn'] : ['error'],
  });
  return wrapClient(base);
}

export const prisma = global.prisma || createPrismaClient();

if (process.env.NODE_ENV !== 'production') {
  global.prisma = prisma;
}

export default prisma;
