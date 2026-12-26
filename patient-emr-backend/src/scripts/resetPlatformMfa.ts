/**
 * Break-glass reset for the platform owner's own two-factor authentication.
 *
 * Use only when every PLATFORM_OWNER has lost their authenticator and recovery codes,
 * because no signed-in owner can reset their own MFA from the console. Requires shell
 * access to the backend with production DATABASE_URL. Clears the owner's MFA, recovery
 * codes and sessions, and writes a PLATFORM_OWNER_MFA_BREAK_GLASS_RESET audit row.
 *
 *   PLATFORM_MFA_RESET_EMAIL=you@example.com \
 *   PLATFORM_MFA_RESET_CONFIRM=you@example.com \
 *   PLATFORM_MFA_RESET_REASON="Lost phone, verified identity by video call" \
 *   node dist/scripts/resetPlatformMfa.js
 *
 * The owner signs in with their password afterwards and enrols a new authenticator.
 */
import prisma from '../lib/prisma';
import { runUnscoped } from '../lib/tenant';
import { validateEmail } from '../utils/validation';

export interface BreakGlassOptions {
  email: string;
  confirmEmail: string;
  reason: string;
}

export async function resetPlatformOwnerMfa(opts: BreakGlassOptions): Promise<{
  userId: string;
  email: string;
  sessionsRevoked: number;
}> {
  const email = String(opts.email ?? '').trim().toLowerCase();
  const confirmEmail = String(opts.confirmEmail ?? '').trim().toLowerCase();
  const reason = String(opts.reason ?? '').trim();

  const emailCheck = validateEmail(email);
  if (!emailCheck.valid) throw new Error('PLATFORM_MFA_RESET_EMAIL must be a valid email address.');
  if (email !== confirmEmail) throw new Error('PLATFORM_MFA_RESET_CONFIRM must exactly match PLATFORM_MFA_RESET_EMAIL.');
  if (reason.length < 10) throw new Error('PLATFORM_MFA_RESET_REASON is required (at least 10 characters) so the audit trail explains this reset.');

  return runUnscoped(async () => {
    const user = await prisma.user.findFirst({
      where: { email, role: 'PLATFORM_OWNER' },
      select: { id: true, email: true, mfaEnabled: true },
    });
    if (!user) throw new Error(`No PLATFORM_OWNER account found for ${email}.`);
    if (!user.mfaEnabled) throw new Error(`Two-factor authentication is not enabled for ${email}; nothing to reset.`);

    const sessionsRevoked = await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { mfaEnabled: false, mfaSecret: null, mfaPendingSecret: null, failedLoginAttempts: 0, lockedUntil: null },
      });
      await tx.mfaRecoveryCode.deleteMany({ where: { userId: user.id } });
      const sessions = await tx.session.deleteMany({ where: { userId: user.id } });
      await tx.platformAuditLog.create({
        data: {
          actorId: user.id,
          actorEmail: 'break-glass-script',
          actorRole: 'SYSTEM',
          action: 'PLATFORM_OWNER_MFA_BREAK_GLASS_RESET',
          targetType: 'user',
          targetId: user.id,
          metadata: { email: user.email, reason, sessionsRevoked: sessions.count },
        },
      });
      return sessions.count;
    });

    return { userId: user.id, email: user.email, sessionsRevoked };
  });
}

async function main(): Promise<void> {
  const result = await resetPlatformOwnerMfa({
    email: process.env.PLATFORM_MFA_RESET_EMAIL || '',
    confirmEmail: process.env.PLATFORM_MFA_RESET_CONFIRM || '',
    reason: process.env.PLATFORM_MFA_RESET_REASON || '',
  });
  console.log(JSON.stringify({
    reset: result.email,
    sessionsRevoked: result.sessionsRevoked,
    next: 'The owner can now sign in with their password and enrol a new authenticator. The reset is recorded in the platform audit trail.',
  }, null, 2));
}

if (require.main === module) {
  main()
    .catch((error) => {
      console.error(`Break-glass reset failed: ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
