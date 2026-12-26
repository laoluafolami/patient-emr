import bcrypt from 'bcryptjs';
import prisma from '../lib/prisma';
import { resetPlatformOwnerMfa } from '../scripts/resetPlatformMfa';

describe('platform owner MFA break-glass reset', () => {
  const runId = Date.now().toString(36);
  const email = `breakglass.owner.${runId}@emr.test`;
  let userId = '';

  beforeAll(async () => {
    const user = await prisma.user.create({
      data: {
        email,
        password: await bcrypt.hash('Strong#Pass123', 10),
        firstName: 'Break',
        lastName: 'Glass',
        role: 'PLATFORM_OWNER',
        organisationId: 'org_platform',
        status: 'ACTIVE',
        mfaEnabled: true,
        mfaSecret: 'encrypted-secret-placeholder',
        mfaPendingSecret: null,
      },
    });
    userId = user.id;
    await prisma.mfaRecoveryCode.createMany({ data: [{ userId, codeHash: 'hash-one' }, { userId, codeHash: 'hash-two' }] });
    await prisma.session.createMany({
      data: [1, 2].map((n) => ({ userId, token: `breakglass-${runId}-${n}`, expiresAt: new Date(Date.now() + 3600000) })),
    });
  });

  afterAll(async () => {
    await prisma.platformAuditLog.deleteMany({ where: { targetId: userId } }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { id: userId } }).catch(() => undefined);
  });

  it('refuses invalid confirmation or a missing reason before touching the account', async () => {
    await expect(resetPlatformOwnerMfa({ email, confirmEmail: 'someone.else@emr.test', reason: 'Lost phone, identity verified' }))
      .rejects.toThrow(/must exactly match/i);
    await expect(resetPlatformOwnerMfa({ email, confirmEmail: email, reason: 'lost' }))
      .rejects.toThrow(/at least 10 characters/i);

    const untouched = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { mfaEnabled: true, _count: { select: { recoveryCodes: true, sessions: true } } } });
    expect(untouched.mfaEnabled).toBe(true);
    expect(untouched._count.recoveryCodes).toBe(2);
    expect(untouched._count.sessions).toBe(2);
  });

  it('refuses a non-owner email and an owner without MFA', async () => {
    await expect(resetPlatformOwnerMfa({ email: `nobody.${runId}@emr.test`, confirmEmail: `nobody.${runId}@emr.test`, reason: 'Lost phone, identity verified' }))
      .rejects.toThrow(/No PLATFORM_OWNER account/i);

    const plain = await prisma.user.create({
      data: {
        email: `breakglass.plain.${runId}@emr.test`,
        password: await bcrypt.hash('Strong#Pass123', 10),
        firstName: 'Plain', lastName: 'Owner', role: 'PLATFORM_OWNER', organisationId: 'org_platform', status: 'ACTIVE',
      },
    });
    try {
      await expect(resetPlatformOwnerMfa({ email: plain.email, confirmEmail: plain.email, reason: 'Lost phone, identity verified' }))
        .rejects.toThrow(/not enabled/i);
    } finally {
      await prisma.user.deleteMany({ where: { id: plain.id } });
    }
  });

  it('clears MFA, recovery codes and sessions, and writes an audit row with the reason', async () => {
    const reason = `Lost phone; identity verified by video call (${runId})`;
    const result = await resetPlatformOwnerMfa({ email: email.toUpperCase(), confirmEmail: email, reason });
    expect(result).toEqual({ userId, email, sessionsRevoked: 2 });

    const row = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { mfaEnabled: true, mfaSecret: true, mfaPendingSecret: true, _count: { select: { recoveryCodes: true, sessions: true } } } });
    expect(row.mfaEnabled).toBe(false);
    expect(row.mfaSecret).toBeNull();
    expect(row.mfaPendingSecret).toBeNull();
    expect(row._count.recoveryCodes).toBe(0);
    expect(row._count.sessions).toBe(0);

    const audit = await prisma.platformAuditLog.findFirst({ where: { action: 'PLATFORM_OWNER_MFA_BREAK_GLASS_RESET', targetId: userId } });
    expect(audit?.actorEmail).toBe('break-glass-script');
    expect(audit?.actorRole).toBe('SYSTEM');
    expect((audit?.metadata as any)?.reason).toBe(reason);
    expect((audit?.metadata as any)?.sessionsRevoked).toBe(2);
  });
});
