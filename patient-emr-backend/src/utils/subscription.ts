import { NextFunction, Request, Response } from 'express';
import { UserRole } from '@prisma/client';
import prisma from '../lib/prisma';
import { ApiError } from '../middleware/errorHandler';

/** The platform's own organisation; platform staff belong to it and it is never a clinic. */
export const PLATFORM_ORGANISATION_ID = 'org_platform';

export const PLATFORM_ROLES: UserRole[] = [UserRole.PLATFORM_OWNER, UserRole.PLATFORM_SUPPORT];

export const isPlatformRole = (role: string): boolean => role === 'PLATFORM_OWNER' || role === 'PLATFORM_SUPPORT';

export const ALL_FEATURES = [
  'core',
  'frontdesk',
  'scheduling',
  'notifications',
  'lab',
  'pharmacy',
  'accounts',
  'hmoClaims',
  'fhir',
  'multiBranch',
  'prioritySupport',
] as const;

export type FeatureKey = (typeof ALL_FEATURES)[number];

export const FEATURE_LABELS: Record<FeatureKey, string> = {
  core: 'Registration & consultations',
  frontdesk: 'Front desk & check-in',
  scheduling: 'Appointments & scheduling',
  notifications: 'In-app & email notifications',
  lab: 'Laboratory',
  pharmacy: 'Pharmacy & dispensary',
  accounts: 'Accounts & finance',
  hmoClaims: 'HMO claims',
  fhir: 'FHIR interoperability',
  multiBranch: 'Multi-branch',
  prioritySupport: 'Priority support',
};

export interface PlatformSettings {
  trialDays: number;
  graceDays: number;
  retentionOptions: string;
  defaultCurrency: string;
  supportEmail: string;
  platformName: string;
  usdRateNgn: number; // indicative NGN per USD, used only to combine USD and NGN revenue in analytics
}

export const DEFAULT_PLATFORM_SETTINGS: PlatformSettings = {
  trialDays: 30,
  graceDays: 7,
  retentionOptions: '30,60,90',
  defaultCurrency: 'NGN',
  supportEmail: 'support@medicore.health',
  platformName: 'MediCore EMR',
  usdRateNgn: 1600,
};

export const PLATFORM_SETTING_KEYS = Object.keys(DEFAULT_PLATFORM_SETTINGS) as (keyof PlatformSettings)[];

export const parseRetentionOptions = (value: string | Pick<PlatformSettings, 'retentionOptions'>): number[] =>
  (typeof value === 'string' ? value : value.retentionOptions)
    .split(',')
    .map((v) => parseInt(v.trim(), 10))
    .filter((n) => Number.isInteger(n) && n >= 30 && n <= 90)
    .sort((a, b) => a - b);

export const loadPlatformSettings = async (): Promise<PlatformSettings> => {
  const rows = await prisma.platformSetting.findMany({
    where: { key: { in: Object.keys(DEFAULT_PLATFORM_SETTINGS) } },
  });
  const settings: Record<string, unknown> = { ...DEFAULT_PLATFORM_SETTINGS };
  for (const row of rows) {
    const key = row.key as keyof PlatformSettings;
    if (!(key in DEFAULT_PLATFORM_SETTINGS)) continue;
    if (key === 'trialDays' || key === 'graceDays') {
      const n = parseInt(row.value, 10);
      if (Number.isInteger(n) && n >= 0 && n <= 365) settings[key] = n;
    } else if (key === 'usdRateNgn') {
      const n = parseInt(row.value, 10);
      if (Number.isInteger(n) && n >= 100 && n <= 1_000_000) settings[key] = n;
    } else if (key === 'retentionOptions') {
      if (parseRetentionOptions(row.value).length > 0) settings[key] = parseRetentionOptions(row.value).join(',');
    } else if (typeof row.value === 'string' && row.value.trim()) {
      settings[key] = row.value.trim();
    }
  }
  return settings as unknown as PlatformSettings;
};

/** Validate one platform setting; throws a 400 ApiError on bad input. */
export const validatePlatformSetting = (key: string, value: unknown): string => {
  if (!(key in DEFAULT_PLATFORM_SETTINGS)) throw new ApiError(400, `Unknown setting: ${key}`);
  if (key === 'trialDays' || key === 'graceDays') {
    const n = typeof value === 'number' ? value : parseInt(String(value), 10);
    if (!Number.isInteger(n) || n < 0 || n > 365) throw new ApiError(400, `${key} must be a whole number between 0 and 365.`);
    return String(n);
  }
  if (key === 'retentionOptions') {
    const raw = Array.isArray(value) ? value.join(',') : String(value ?? '');
    const opts = parseRetentionOptions(raw);
    if (opts.length === 0) throw new ApiError(400, 'retentionOptions must list at least one day count between 30 and 90.');
    return opts.join(',');
  }
  if (key === 'usdRateNgn') {
    const n = typeof value === 'number' ? value : parseFloat(String(value));
    if (!Number.isFinite(n) || n < 100 || n > 1_000_000) throw new ApiError(400, 'usdRateNgn must be between 100 and 1,000,000.');
    return String(Math.round(n));
  }
  if (key === 'defaultCurrency') {
    const cur = String(value ?? '').toUpperCase();
    if (cur !== 'NGN' && cur !== 'USD') throw new ApiError(400, 'defaultCurrency must be NGN or USD.');
    return cur;
  }
  const str = String(value ?? '').trim();
  if (!str || str.length > 200) throw new ApiError(400, `${key} must be a non-empty string.`);
  return str;
};

/** Why a clinic cannot use the app right now, or null when access is allowed. */
export const organisationAccessError = (
  org: { status: string; trialEndsAt: Date | null; graceEndsAt: Date | null; isActive: boolean; subscriptionEndsAt?: Date | null },
  now: Date = new Date()
): string | null => {
  if (!org.isActive || org.status === 'SUSPENDED' || org.status === 'CANCELLED') {
    return 'This clinic account is currently suspended. Please contact the platform support team.';
  }
  if (org.status === 'TRIALING' && org.trialEndsAt && org.trialEndsAt.getTime() < now.getTime()) {
    return 'Your free trial has ended. Choose a plan in Billing to keep using the clinic.';
  }
  if (org.status === 'PAST_DUE' && (!org.graceEndsAt || org.graceEndsAt.getTime() < now.getTime())) {
    return 'Your subscription payment is overdue. Update your billing to restore access.';
  }
  // A cancelled subscription runs to the end of the paid period, then access stops.
  if (org.status === 'ACTIVE' && org.subscriptionEndsAt && org.subscriptionEndsAt.getTime() < now.getTime()) {
    return 'Your subscription has ended. Renew in Billing to continue using the clinic.';
  }
  return null;
};

/** Features unlocked for a clinic: everything during the free trial, then the plan's list. */
export const featuresForOrganisation = async (org: { status: string; plan: string; trialEndsAt: Date | null }): Promise<Set<string>> => {
  const now = new Date();
  if (org.status === 'TRIALING' && org.trialEndsAt && org.trialEndsAt.getTime() > now.getTime()) {
    return new Set(ALL_FEATURES);
  }
  const plan = await prisma.plan.findUnique({ where: { code: org.plan } });
  return new Set(plan?.features ?? ['core']);
};

/** Route guard: rejects with 403 PLAN_FEATURE when the clinic's plan lacks a module. */
export const requireFeature = (feature: FeatureKey) => {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) throw new ApiError(401, 'Authentication required.');
      if (isPlatformRole(req.user.role)) return next();
      const org = await prisma.organisation.findUnique({ where: { id: req.user.organisationId } });
      if (!org) throw new ApiError(403, 'Clinic account not found.');
      const features = await featuresForOrganisation(org);
      if (!features.has(feature)) {
        throw new ApiError(403, `The ${feature} module is not included in your plan. Upgrade in Billing to enable it.`, {
          code: 'PLAN_FEATURE',
          feature,
        });
      }
      next();
    } catch (error) {
      next(error);
    }
  };
};

const ROLE_FOR_RESOURCE: Record<string, string> = {
  DOCTOR: 'DOCTOR',
};

/**
 * Seat/patient limits from the clinic's plan. Throws 403 PLAN_LIMIT when adding one more
 * would exceed it. Unlimited plans have null limits.
 */
export const assertWithinPlanLimit = async (
  organisationId: string,
  resource: 'DOCTOR' | 'STAFF' | 'PATIENT'
): Promise<void> => {
  const org = await prisma.organisation.findUnique({ where: { id: organisationId } });
  if (!org) throw new ApiError(403, 'Clinic account not found.');
  const plan = await prisma.plan.findUnique({ where: { code: org.plan } });
  if (!plan) return;
  // Trials and the legacy reference clinic are not capped.
  if (org.status === 'TRIALING' || organisationId === 'org_default') return;

  const limit =
    resource === 'DOCTOR' ? plan.maxDoctors : resource === 'STAFF' ? plan.maxStaff : plan.maxPatients;
  if (limit === null || limit === undefined) return;

  let current = 0;
  if (resource === 'PATIENT') {
    current = await prisma.patientProfile.count({ where: { organisationId } });
  } else {
    const base = { organisationId, status: 'ACTIVE' as const };
    if (resource === 'DOCTOR') {
      current = await prisma.user.count({ where: { ...base, role: ROLE_FOR_RESOURCE.DOCTOR as any } });
    } else {
      current = await prisma.user.count({ where: { ...base, role: { not: 'PATIENT' as any } } });
    }
  }

  if (current >= limit) {
    const label = resource === 'PATIENT' ? 'patient records' : resource === 'DOCTOR' ? 'doctor seats' : 'staff seats';
    throw new ApiError(403, `Your ${plan.name} plan includes ${limit} ${label}. Upgrade your plan to add more.`, {
      code: 'PLAN_LIMIT',
      resource,
      limit,
      plan: plan.code,
    });
  }
};
