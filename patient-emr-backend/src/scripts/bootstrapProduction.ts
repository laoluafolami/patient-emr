/**
 * One-time production bootstrap: the platform organisation, the first PLATFORM_OWNER,
 * the three launch plans and the default platform settings.
 *
 * Safe to re-run: it only creates what is missing and never overwrites a value that
 * was later edited in the platform console.
 *
 *   PLATFORM_OWNER_EMAIL=you@task-app.online PLATFORM_OWNER_PASSWORD='...' \
 *   PLATFORM_OWNER_FIRST_NAME=Olaolu PLATFORM_OWNER_LAST_NAME=Afolami \
 *   node dist/scripts/bootstrapProduction.js
 */
import bcrypt from 'bcryptjs';
import { OrganisationStatus, Prisma, UserRole, UserStatus } from '@prisma/client';
import prisma from '../lib/prisma';
import { runUnscoped } from '../lib/tenant';
import { PLATFORM_ORGANISATION_ID } from '../utils/subscription';
import { validateEmail, validatePassword } from '../utils/validation';

type PlanSeed = Omit<Prisma.PlanCreateInput, 'id' | 'createdAt' | 'updatedAt'>;

export const LAUNCH_PLANS: PlanSeed[] = [
  {
    code: 'STARTER',
    name: 'Starter',
    tagline: 'For single-doctor and small clinics',
    description: 'Registration, front desk, nursing, consultations, appointments and notifications for small outpatient clinics.',
    monthlyPriceNgn: 3_500_000, // ₦35,000
    yearlyPriceNgn: 35_000_000, // ₦350,000 (two months free)
    monthlyPriceUsd: 2_500, // $25.00
    yearlyPriceUsd: 25_000, // $250.00
    maxDoctors: 3,
    maxStaff: 10,
    maxPatients: 2000,
    features: ['core', 'frontdesk', 'scheduling', 'notifications'],
    isActive: true,
    isPublic: true,
    sortOrder: 1,
  },
  {
    code: 'GROWTH',
    name: 'Growth',
    tagline: 'For busy multi-doctor clinics',
    description: 'Everything in Starter plus laboratory, pharmacy, accounts and HMO claims.',
    monthlyPriceNgn: 7_500_000, // ₦75,000
    yearlyPriceNgn: 75_000_000, // ₦750,000
    monthlyPriceUsd: 5_500, // $55.00
    yearlyPriceUsd: 55_000, // $550.00
    maxDoctors: 10,
    maxStaff: 40,
    maxPatients: 10000,
    features: ['core', 'frontdesk', 'scheduling', 'notifications', 'lab', 'pharmacy', 'accounts', 'hmoClaims'],
    isActive: true,
    isPublic: true,
    sortOrder: 2,
  },
  {
    code: 'PRO',
    name: 'Pro',
    tagline: 'For hospitals and multi-department groups',
    description: 'Everything in Growth plus unlimited seats, FHIR interoperability and priority support.',
    monthlyPriceNgn: 15_000_000, // ₦150,000
    yearlyPriceNgn: 150_000_000, // ₦1,500,000
    monthlyPriceUsd: 12_000, // $120.00
    yearlyPriceUsd: 120_000, // $1,200.00
    maxDoctors: null,
    maxStaff: null,
    maxPatients: null,
    features: ['core', 'frontdesk', 'scheduling', 'notifications', 'lab', 'pharmacy', 'accounts', 'hmoClaims', 'fhir', 'multiBranch', 'prioritySupport'],
    isActive: true,
    isPublic: true,
    sortOrder: 3,
  },
];

export const DEFAULT_SETTING_ROWS: Array<{ key: string; value: string; description: string }> = [
  { key: 'trialDays', value: '30', description: 'Free trial length for new clinics, in days' },
  { key: 'graceDays', value: '7', description: 'Days a clinic keeps access after a failed renewal before suspension' },
  { key: 'retentionOptions', value: '30,60,90', description: 'Selectable data-retention periods (days) after cancellation' },
  { key: 'defaultCurrency', value: 'NGN', description: 'Default display currency' },
  { key: 'supportEmail', value: 'support@medicore.health', description: 'Support email shown to clinics' },
  { key: 'platformName', value: 'MediCore EMR', description: 'Platform name shown on public pages' },
  { key: 'usdRateNgn', value: '1600', description: 'Indicative NGN per USD for combined revenue analytics' },
];

export interface BootstrapOptions {
  ownerEmail: string;
  ownerPassword: string;
  ownerFirstName?: string;
  ownerLastName?: string;
  supportEmail?: string;
}

export interface BootstrapResult {
  ownerCreated: boolean;
  plansCreated: string[];
  settingsCreated: string[];
}

export async function bootstrapProduction(opts: BootstrapOptions): Promise<BootstrapResult> {
  const email = (opts.ownerEmail || '').trim().toLowerCase();
  const emailCheck = validateEmail(email);
  if (!emailCheck.valid) {
    throw new Error(`PLATFORM_OWNER_EMAIL is not valid: ${emailCheck.message || 'invalid email'}`);
  }
  const passwordCheck = validatePassword(opts.ownerPassword || '');
  if (!passwordCheck.valid) {
    throw new Error(`PLATFORM_OWNER_PASSWORD does not meet the password policy: ${passwordCheck.errors.join('; ')}`);
  }

  return runUnscoped(async () => {
    await prisma.organisation.upsert({
      where: { id: PLATFORM_ORGANISATION_ID },
      update: {},
      create: {
        id: PLATFORM_ORGANISATION_ID,
        name: 'MediCore Platform',
        slug: 'platform',
        plan: 'PLATFORM',
        status: OrganisationStatus.ACTIVE,
      },
    });

    const existingOwner = await prisma.user.findUnique({ where: { email } });
    let ownerCreated = false;
    if (!existingOwner) {
      await prisma.user.create({
        data: {
          email,
          password: await bcrypt.hash(opts.ownerPassword, 12),
          firstName: opts.ownerFirstName?.trim() || 'Platform',
          lastName: opts.ownerLastName?.trim() || 'Owner',
          role: UserRole.PLATFORM_OWNER,
          organisationId: PLATFORM_ORGANISATION_ID,
          status: UserStatus.ACTIVE,
          emailVerified: true,
        },
      });
      ownerCreated = true;
    } else if (existingOwner.role !== UserRole.PLATFORM_OWNER) {
      throw new Error(`A user with email ${email} already exists with role ${existingOwner.role}; refusing to promote it to PLATFORM_OWNER. Use a different PLATFORM_OWNER_EMAIL.`);
    }

    const plansCreated: string[] = [];
    for (const plan of LAUNCH_PLANS) {
      const exists = await prisma.plan.findUnique({ where: { code: plan.code } });
      if (exists) continue;
      await prisma.plan.create({ data: plan });
      plansCreated.push(plan.code);
    }

    const settingsCreated: string[] = [];
    for (const row of DEFAULT_SETTING_ROWS) {
      const exists = await prisma.platformSetting.findUnique({ where: { key: row.key } });
      if (exists) continue;
      const value = row.key === 'supportEmail' && opts.supportEmail ? opts.supportEmail : row.value;
      await prisma.platformSetting.create({ data: { key: row.key, value, description: row.description } });
      settingsCreated.push(row.key);
    }

    return { ownerCreated, plansCreated, settingsCreated };
  });
}

async function main(): Promise<void> {
  const result = await bootstrapProduction({
    ownerEmail: process.env.PLATFORM_OWNER_EMAIL || '',
    ownerPassword: process.env.PLATFORM_OWNER_PASSWORD || '',
    ownerFirstName: process.env.PLATFORM_OWNER_FIRST_NAME,
    ownerLastName: process.env.PLATFORM_OWNER_LAST_NAME,
    supportEmail: process.env.PLATFORM_SUPPORT_EMAIL,
  });
  console.log(JSON.stringify({
    platformOrganisation: PLATFORM_ORGANISATION_ID,
    ownerAccount: result.ownerCreated ? 'created' : 'already existed (unchanged)',
    plansCreated: result.plansCreated,
    settingsCreated: result.settingsCreated,
  }, null, 2));
}

if (require.main === module) {
  main()
    .catch((error) => {
      console.error(`Bootstrap failed: ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
