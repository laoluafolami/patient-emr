import prisma from '../lib/prisma';
import { DEFAULT_ORGANISATION_ID, getTenantOrganisationId } from '../lib/tenant';

/**
 * Admin-configurable settings that are actually enforced by the backend.
 * Anything listed here must have a runtime consumer (login, sessions, appointments, billing).
 */
export const DEFAULT_SETTINGS = {
  appointmentDuration: 30, // minutes, default when a booking omits duration
  maxPerDay: 20, // max non-cancelled appointments a doctor can take in one day
  advanceBookingDays: 30, // furthest ahead a booking may be scheduled
  sessionTimeout: 60, // minutes a login session stays valid
  maxLoginAttempts: 5, // failed passwords before the account locks for LOCKOUT_MINUTES
  allowDoctorBillingView: false, // doctors cannot see invoices, payments or claims unless switched on
  allowFrontDeskBillingView: false, // front desk cannot see invoices, payments or claims unless switched on
} as const;

export type SettingKey = keyof typeof DEFAULT_SETTINGS;
export type NumericSettingKey = { [K in SettingKey]: (typeof DEFAULT_SETTINGS)[K] extends number ? K : never }[SettingKey];
export type BooleanSettingKey = Exclude<SettingKey, NumericSettingKey>;
export type SettingValue = number | boolean;
export type AppSettings = { [K in NumericSettingKey]: number } & { [K in BooleanSettingKey]: boolean };

const BOUNDS: Record<NumericSettingKey, [number, number]> = {
  appointmentDuration: [5, 240],
  maxPerDay: [1, 200],
  advanceBookingDays: [1, 365],
  sessionTimeout: [5, 720],
  maxLoginAttempts: [1, 20],
};

export const LOCKOUT_MINUTES = 15;

const isBooleanKey = (key: SettingKey): key is Exclude<SettingKey, NumericSettingKey> =>
  typeof DEFAULT_SETTINGS[key] === 'boolean';

export const validateSetting = (key: SettingKey, value: unknown): SettingValue => {
  if (isBooleanKey(key)) {
    if (typeof value !== 'boolean') {
      throw new Error(`Invalid value for ${key}: expected true or false.`);
    }
    return value;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Invalid value for ${key}: expected a number.`);
  }
  const [min, max] = BOUNDS[key as NumericSettingKey];
  if (value < min || value > max) {
    throw new Error(`Invalid value for ${key}: must be between ${min} and ${max}.`);
  }
  return Math.round(value);
};

/**
 * Settings are per clinic. The organisation is the explicit argument when given (login,
 * before a tenant context exists), else the current request's organisation, else the
 * original clinic that owns the legacy rows.
 */
export const loadSettings = async (organisationId?: string): Promise<AppSettings> => {
  const orgId = organisationId ?? getTenantOrganisationId() ?? DEFAULT_ORGANISATION_ID;
  const rows = await prisma.systemSetting.findMany({
    where: { organisationId: orgId, key: { in: Object.keys(DEFAULT_SETTINGS) } },
  });
  const settings: Record<string, SettingValue> = { ...DEFAULT_SETTINGS };
  for (const row of rows) {
    try {
      const parsed = JSON.parse(row.value);
      const key = row.key as SettingKey;
      if (isBooleanKey(key)) {
        if (typeof parsed === 'boolean') settings[key] = parsed;
        continue;
      }
      const [min, max] = BOUNDS[key as NumericSettingKey];
      if (typeof parsed === 'number' && parsed >= min && parsed <= max) settings[key] = parsed;
    } catch {
      // Ignore malformed rows; the default stays in force.
    }
  }
  return settings as AppSettings;
};
