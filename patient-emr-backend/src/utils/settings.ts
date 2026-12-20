import prisma from '../lib/prisma';

/**
 * Admin-configurable settings that are actually enforced by the backend.
 * Anything listed here must have a runtime consumer (login, sessions, appointments).
 */
export const DEFAULT_SETTINGS = {
  appointmentDuration: 30, // minutes, default when a booking omits duration
  maxPerDay: 20, // max non-cancelled appointments a doctor can take in one day
  advanceBookingDays: 30, // furthest ahead a booking may be scheduled
  sessionTimeout: 60, // minutes a login session stays valid
  maxLoginAttempts: 5, // failed passwords before the account locks for LOCKOUT_MINUTES
} as const;

export type SettingKey = keyof typeof DEFAULT_SETTINGS;
export type AppSettings = { [K in SettingKey]: number };

const BOUNDS: Record<SettingKey, [number, number]> = {
  appointmentDuration: [5, 240],
  maxPerDay: [1, 200],
  advanceBookingDays: [1, 365],
  sessionTimeout: [5, 720],
  maxLoginAttempts: [1, 20],
};

export const LOCKOUT_MINUTES = 15;

export const validateSetting = (key: SettingKey, value: unknown): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Invalid value for ${key}: expected a number.`);
  }
  const [min, max] = BOUNDS[key];
  if (value < min || value > max) {
    throw new Error(`Invalid value for ${key}: must be between ${min} and ${max}.`);
  }
  return Math.round(value);
};

export const loadSettings = async (): Promise<AppSettings> => {
  const rows = await prisma.systemSetting.findMany({ where: { key: { in: Object.keys(DEFAULT_SETTINGS) } } });
  const settings: Record<string, number> = { ...DEFAULT_SETTINGS };
  for (const row of rows) {
    try {
      const parsed = JSON.parse(row.value);
      const key = row.key as SettingKey;
      const [min, max] = BOUNDS[key];
      if (typeof parsed === 'number' && parsed >= min && parsed <= max) settings[key] = parsed;
    } catch {
      // Ignore malformed rows; the default stays in force.
    }
  }
  return settings as AppSettings;
};
