import { UserRole } from '@prisma/client';
import prisma from '../lib/prisma';
import { runUnscoped } from '../lib/tenant';
import { bootstrapProduction, LAUNCH_PLANS } from '../scripts/bootstrapProduction';
import { PLATFORM_ORGANISATION_ID } from '../utils/subscription';

describe('Production bootstrap', () => {
  const runId = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  const ownerEmail = `bootstrap.owner.${runId}@emr.test`;
  const ownerPassword = 'Bootstrap#Owner2026';
  const createdUserIds: string[] = [];

  afterAll(async () => {
    await runUnscoped(async () => {
      if (createdUserIds.length) {
        await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
      }
    });
    await prisma.$disconnect();
  });

  it('refuses an invalid owner email before touching the database', async () => {
    await expect(bootstrapProduction({ ownerEmail: 'not-an-email', ownerPassword })).rejects.toThrow(/PLATFORM_OWNER_EMAIL/);
  });

  it('refuses a password that fails the password policy', async () => {
    await expect(bootstrapProduction({ ownerEmail, ownerPassword: 'short' })).rejects.toThrow(/password policy/i);
  });

  it('creates the platform organisation, owner, launch plans and default settings', async () => {
    const result = await bootstrapProduction({
      ownerEmail: ownerEmail.toUpperCase(), // stored lowercase, like login expects
      ownerPassword,
      ownerFirstName: 'Boot',
      ownerLastName: 'Owner',
    });
    expect(result.ownerCreated).toBe(true);

    await runUnscoped(async () => {
      const platformOrg = await prisma.organisation.findUnique({ where: { id: PLATFORM_ORGANISATION_ID } });
      expect(platformOrg).not.toBeNull();
      expect(platformOrg?.status).toBe('ACTIVE');

      const owner = await prisma.user.findUnique({ where: { email: ownerEmail } });
      expect(owner).not.toBeNull();
      expect(owner?.role).toBe(UserRole.PLATFORM_OWNER);
      expect(owner?.organisationId).toBe(PLATFORM_ORGANISATION_ID);
      expect(owner?.status).toBe('ACTIVE');
      expect(owner?.emailVerified).toBe(true);
      expect(owner?.password).not.toBe(ownerPassword); // hashed, never stored in clear
      if (owner) createdUserIds.push(owner.id);

      const plans = await prisma.plan.findMany({ where: { code: { in: LAUNCH_PLANS.map((p) => p.code) } } });
      expect(plans.map((p) => p.code).sort()).toEqual(['GROWTH', 'PRO', 'STARTER']);
      const starter = plans.find((p) => p.code === 'STARTER');
      expect(starter).toMatchObject({ monthlyPriceNgn: 3_500_000, monthlyPriceUsd: 2_500, maxDoctors: 3, isActive: true, isPublic: true });
      const pro = plans.find((p) => p.code === 'PRO');
      expect(pro?.maxDoctors).toBeNull();

      const settings = await prisma.platformSetting.findMany({ where: { key: { in: ['trialDays', 'graceDays', 'retentionOptions', 'defaultCurrency', 'usdRateNgn'] } } });
      const byKey = Object.fromEntries(settings.map((s) => [s.key, s.value]));
      expect(byKey.trialDays).toBe('30');
      expect(byKey.graceDays).toBe('7');
      expect(byKey.retentionOptions).toBe('30,60,90');
      expect(byKey.defaultCurrency).toBe('NGN');
      expect(byKey.usdRateNgn).toBe('1600');
    });
  });

  it('is idempotent: a second run creates no duplicate owner and reports nothing new', async () => {
    const second = await bootstrapProduction({ ownerEmail, ownerPassword });
    expect(second.ownerCreated).toBe(false);
    expect(second.plansCreated).toEqual([]);
    expect(second.settingsCreated).toEqual([]);

    await runUnscoped(async () => {
      const owners = await prisma.user.findMany({ where: { email: ownerEmail } });
      expect(owners).toHaveLength(1);
    });
  });

  it('refuses to promote an existing non-platform user with the same email', async () => {
    const doctorEmail = `bootstrap.doctor.${runId}@emr.test`;
    await runUnscoped(async () => {
      const doctor = await prisma.user.create({
        data: { email: doctorEmail, password: 'x', firstName: 'Boot', lastName: 'Doctor', role: UserRole.DOCTOR, status: 'ACTIVE' },
      });
      createdUserIds.push(doctor.id);
    });
    await expect(bootstrapProduction({ ownerEmail: doctorEmail, ownerPassword })).rejects.toThrow(/refusing to promote/i);
  });
});
