import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import bcrypt from 'bcrypt';
import { InviteStatus, UserRole as PrismaUserRole } from '@prisma/client';
import prisma from '../lib/prisma';
import { runWithTenant } from '../lib/tenant';
import { validateEmail, validatePassword, validateName, sanitizeString } from '../utils/validation';
import { sendEmail, emailTemplates, EmailOrganisationBrand } from '../utils/email';
import { ApiError } from '../middleware/errorHandler';
import { logActivity } from '../middleware/activityLogger';
import { assertWithinPlanLimit } from '../utils/subscription';
import { inviteAppUrl } from '../utils/appUrl';
import { findAccountByEmail, isUniqueViolation } from '../utils/accountLookup';

const INVITE_TTL_HOURS = 72;

// Patients are registered at the front desk (they get a chart number); invitations are for staff only.
const INVITABLE_ROLES = ['DOCTOR', 'NURSE', 'FRONT_DESK', 'LAB_TECHNICIAN', 'PHARMACIST', 'ACCOUNTS', 'ADMIN'] as const;
type InvitableRole = (typeof INVITABLE_ROLES)[number];

const ROLE_LABELS: Record<InvitableRole, string> = {
  DOCTOR: 'Doctor',
  NURSE: 'Nurse',
  FRONT_DESK: 'Front Desk',
  LAB_TECHNICIAN: 'Lab Technician',
  PHARMACIST: 'Pharmacist',
  ACCOUNTS: 'Accounts Officer',
  ADMIN: 'Administrator',
};

const hashToken = (token: string): string => crypto.createHash('sha256').update(token).digest('hex');

const newInviteToken = (): string => crypto.randomBytes(32).toString('base64url');

const inviteExpiry = (): Date => new Date(Date.now() + INVITE_TTL_HOURS * 60 * 60 * 1000);

const inviteUrlFor = (req: Request, token: string): string => `${inviteAppUrl(req)}/accept-invite?token=${token}`;

const serializeInvite = (invite: {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: PrismaUserRole;
  status: InviteStatus;
  expiresAt: Date;
  acceptedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
  invitedBy?: { firstName: string; lastName: string } | null;
}) => {
  const expired = invite.status === InviteStatus.PENDING && invite.expiresAt.getTime() <= Date.now();
  return {
    id: invite.id,
    email: invite.email,
    firstName: invite.firstName,
    lastName: invite.lastName,
    role: invite.role,
    status: expired ? 'EXPIRED' : invite.status,
    expiresAt: invite.expiresAt,
    acceptedAt: invite.acceptedAt,
    revokedAt: invite.revokedAt,
    createdAt: invite.createdAt,
    invitedBy: invite.invitedBy ? `${invite.invitedBy.firstName} ${invite.invitedBy.lastName}` : null,
  };
};

const inviteEmailContent = (firstName: string, roleLabel: string, inviteUrl: string, organisation?: EmailOrganisationBrand | null) =>
  emailTemplates.staffInvite(firstName, roleLabel, inviteUrl, INVITE_TTL_HOURS, organisation);

// Email delivery is best-effort: the admin always receives the link so it can be shared directly.
// Resolves to the Ethereal preview URL when the message went to the dev test inbox, else null.
const trySendInviteEmail = async (to: string, firstName: string, roleLabel: string, inviteUrl: string, organisation?: EmailOrganisationBrand | null): Promise<string | null> => {
  const template = inviteEmailContent(firstName, roleLabel, inviteUrl, organisation);
  try {
    return await sendEmail({ to, subject: template.subject, html: template.html, text: template.text });
  } catch (err) {
    console.error('Failed to send invite email:', err instanceof Error ? err.message : err);
    return null;
  }
};

/**
 * In local development the email lands in the Ethereal test inbox, so wait for it and hand
 * the admin a preview link. Real SMTP delivery stays off the request path.
 */
const deliverInviteEmail = async (to: string, firstName: string, roleLabel: string, inviteUrl: string, organisation?: EmailOrganisationBrand | null): Promise<string | null> => {
  const usesTestInbox = process.env.NODE_ENV !== 'production' && !process.env.SMTP_HOST;
  if (process.env.NODE_ENV === 'development' && usesTestInbox) {
    return trySendInviteEmail(to, firstName, roleLabel, inviteUrl, organisation);
  }
  void trySendInviteEmail(to, firstName, roleLabel, inviteUrl, organisation);
  return null;
};

/**
 * POST /api/invites
 * Admin: invite a staff member. Creates a single-use, expiring link; no password is ever set by the admin.
 */
export const createInvite = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { email, firstName, lastName, role, phone } = req.body ?? {};

    const emailValidation = validateEmail(email);
    if (!emailValidation.valid) {
      throw new ApiError(400, emailValidation.message || 'Invalid email.');
    }

    const firstNameValidation = validateName(firstName, 'First name');
    if (!firstNameValidation.valid) {
      throw new ApiError(400, firstNameValidation.message || 'Invalid first name.');
    }

    const lastNameValidation = validateName(lastName, 'Last name');
    if (!lastNameValidation.valid) {
      throw new ApiError(400, lastNameValidation.message || 'Invalid last name.');
    }

    const normalizedRole = typeof role === 'string' ? role.toUpperCase() : '';
    if (!INVITABLE_ROLES.includes(normalizedRole as InvitableRole)) {
      throw new ApiError(400, `Invalid role. Must be one of: ${INVITABLE_ROLES.join(', ')}. Patients are registered at the front desk.`);
    }

    const normalizedEmail = email.trim().toLowerCase();

    // Inviting someone takes a seat: enforce the plan's doctor/staff limits up front.
    await assertWithinPlanLimit(req.user!.organisationId, normalizedRole === 'DOCTOR' ? 'DOCTOR' : 'STAFF');

    // Emails are global: the account may belong to another clinic, which tenant scoping hides.
    const existingUser = await findAccountByEmail(normalizedEmail);
    if (existingUser) {
      throw new ApiError(409, 'An account with this email address already exists.');
    }

    const token = newInviteToken();

    // Only the newest link for an email should work: retire earlier pending invites for the same address.
    const invite = await prisma.$transaction(async (tx) => {
      await tx.invite.updateMany({
        where: { email: normalizedEmail, status: InviteStatus.PENDING },
        data: { status: InviteStatus.REVOKED, revokedAt: new Date() },
      });
      return tx.invite.create({
        data: {
          email: normalizedEmail,
          firstName: sanitizeString(firstName),
          lastName: sanitizeString(lastName),
          phone: phone ? sanitizeString(phone) : null,
          role: normalizedRole as PrismaUserRole,
          tokenHash: hashToken(token),
          expiresAt: inviteExpiry(),
          invitedById: req.user!.userId,
        },
        include: { invitedBy: { select: { firstName: true, lastName: true } } },
      });
    });

    const inviteUrl = inviteUrlFor(req, token);
    const organisation = await prisma.organisation.findUnique({
      where: { id: req.user!.organisationId },
      select: { name: true, displayName: true },
    });
    const emailPreviewUrl = await deliverInviteEmail(invite.email, invite.firstName, ROLE_LABELS[invite.role as InvitableRole], inviteUrl, organisation);

    await logActivity(
      req.user?.userId,
      'INVITE_SENT',
      'invites',
      invite.id,
      { invitedEmail: invite.email, role: invite.role },
      req
    );

    res.status(201).json({
      success: true,
      message: `Invitation created for ${invite.email}.`,
      data: {
        invite: serializeInvite(invite),
        inviteUrl,
        emailPreviewUrl,
        expiresInHours: INVITE_TTL_HOURS,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/invites
 * Admin: list invitations. Raw tokens are never returned here — use Resend to mint a fresh link.
 */
export const listInvites = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const invites = await prisma.invite.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: { invitedBy: { select: { firstName: true, lastName: true } } },
    });
    res.status(200).json({
      success: true,
      data: { invites: invites.map(serializeInvite) },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/invites/:id/revoke
 * Admin: cancel a pending invitation.
 */
export const revokeInvite = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { id } = req.params;
    const updated = await prisma.invite.updateMany({
      where: { id, status: InviteStatus.PENDING },
      data: { status: InviteStatus.REVOKED, revokedAt: new Date() },
    });
    if (updated.count === 0) {
      const existing = await prisma.invite.findUnique({ where: { id }, select: { status: true } });
      if (!existing) throw new ApiError(404, 'Invitation not found.');
      throw new ApiError(409, existing.status === InviteStatus.ACCEPTED
        ? 'This invitation was already accepted.'
        : 'This invitation is no longer pending.');
    }

    await logActivity(req.user?.userId, 'INVITE_REVOKED', 'invites', id, undefined, req);
    res.status(200).json({ success: true, message: 'Invitation revoked.' });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/invites/:id/resend
 * Admin: replace the invite link with a fresh one (the previous link stops working) and extend the expiry.
 */
export const resendInvite = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { id } = req.params;
    const existing = await prisma.invite.findUnique({ where: { id }, include: { invitedBy: { select: { firstName: true, lastName: true } } } });
    if (!existing) throw new ApiError(404, 'Invitation not found.');
    if (existing.status !== InviteStatus.PENDING) {
      throw new ApiError(409, existing.status === InviteStatus.ACCEPTED
        ? 'This invitation was already accepted.'
        : 'This invitation was revoked. Create a new invitation instead.');
    }
    // The invitee may have signed up with this email after the invite was created.
    if (await findAccountByEmail(existing.email)) {
      throw new ApiError(409, 'An account with this email address already exists. Revoke this invitation instead.');
    }

    const token = newInviteToken();
    const invite = await prisma.invite.update({
      where: { id },
      data: { tokenHash: hashToken(token), expiresAt: inviteExpiry() },
      include: { invitedBy: { select: { firstName: true, lastName: true } } },
    });

    const inviteUrl = inviteUrlFor(req, token);
    const organisation = await prisma.organisation.findUnique({
      where: { id: req.user!.organisationId },
      select: { name: true, displayName: true },
    });
    const emailPreviewUrl = await deliverInviteEmail(invite.email, invite.firstName, ROLE_LABELS[invite.role as InvitableRole], inviteUrl, organisation);

    await logActivity(req.user?.userId, 'INVITE_RESENT', 'invites', invite.id, { invitedEmail: invite.email }, req);

    res.status(200).json({
      success: true,
      message: `A new invitation link was created for ${invite.email}. The previous link no longer works.`,
      data: { invite: serializeInvite(invite), inviteUrl, emailPreviewUrl, expiresInHours: INVITE_TTL_HOURS },
    });
  } catch (error) {
    next(error);
  }
};

const findUsableInvite = async (token: string) => {
  if (!token || typeof token !== 'string' || token.length > 200) return null;
  return prisma.invite.findFirst({
    where: { tokenHash: hashToken(token), status: InviteStatus.PENDING, expiresAt: { gt: new Date() } },
  });
};

const INVITE_GONE_MESSAGE = 'This invitation is invalid, has expired, or was already used. Ask your administrator for a new one.';
const EXISTING_ACCOUNT_MESSAGE = 'An account with this email address already exists. Sign in with it instead, or ask your administrator to invite a different email address.';

/**
 * GET /api/invites/token/:token
 * Public: lets the accept-invite page show who was invited before they choose a password.
 */
export const getInviteByToken = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const invite = await findUsableInvite(req.params.token);
    if (!invite) throw new ApiError(404, INVITE_GONE_MESSAGE);

    res.status(200).json({
      success: true,
      data: {
        invite: {
          email: invite.email,
          firstName: invite.firstName,
          lastName: invite.lastName,
          role: invite.role,
          roleLabel: ROLE_LABELS[invite.role as InvitableRole] ?? invite.role,
          expiresAt: invite.expiresAt,
          // Tells the accept page up front when the email already has an account (here or at
          // another clinic) so it can say so before the invitee picks a password.
          accountExists: Boolean(await findAccountByEmail(invite.email)),
        },
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/invites/accept
 * Public: the invitee sets their own password and the staff account is created.
 */
export const acceptInvite = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { token, password, confirmPassword } = req.body ?? {};

    if (!token || typeof token !== 'string') {
      throw new ApiError(400, INVITE_GONE_MESSAGE);
    }

    if (!password) {
      throw new ApiError(400, 'Password is required.');
    }
    if (password !== confirmPassword) {
      throw new ApiError(400, 'Passwords do not match.');
    }

    const passwordValidation = validatePassword(password);
    if (!passwordValidation.valid) {
      throw new ApiError(400, 'Password does not meet requirements.', { errors: passwordValidation.errors });
    }

    const invite = await findUsableInvite(token);
    if (!invite) {
      throw new ApiError(410, INVITE_GONE_MESSAGE);
    }

    // The invitee is not signed in yet, so the invite's organisation is the tenant for the
    // account, the role profile and the audit entry created below.
    await runWithTenant(invite.organisationId, async () => {
    // Global check: the email may already be an account at another clinic (the invite is for a
    // different address, or the invitee signed up after it was sent).
    const existingUser = await findAccountByEmail(invite.email);
    if (existingUser) {
      throw new ApiError(409, EXISTING_ACCOUNT_MESSAGE);
    }

    const hashedPassword = await bcrypt.hash(password, 12);
    const role = invite.role;
    const now = new Date();

    const user = await prisma.$transaction(async (tx) => {
      // Claim the invite first so two concurrent accepts can never both create an account.
      const claimed = await tx.invite.updateMany({
        where: { id: invite.id, status: InviteStatus.PENDING, expiresAt: { gt: now } },
        data: { status: InviteStatus.ACCEPTED, acceptedAt: now },
      });
      if (claimed.count === 0) {
        throw new ApiError(410, INVITE_GONE_MESSAGE);
      }

      return tx.user.create({
        data: {
          email: invite.email,
          password: hashedPassword,
          firstName: invite.firstName,
          lastName: invite.lastName,
          phone: invite.phone,
          role,
          emailVerified: true,
          createdBy: invite.invitedById,
          ...(role === PrismaUserRole.DOCTOR && { doctorProfile: { create: {} } }),
          ...(role === PrismaUserRole.NURSE && { nurseProfile: { create: {} } }),
        },
        select: { id: true, email: true, firstName: true, lastName: true, role: true },
      });
    }).catch((error: unknown) => {
      // Race: the same email was registered (here or at another clinic) between the check and the insert.
      if (isUniqueViolation(error)) throw new ApiError(409, EXISTING_ACCOUNT_MESSAGE);
      throw error;
    });

    await logActivity(user.id, 'INVITE_ACCEPTED', 'invites', invite.id, { email: user.email, role: user.role }, req);

    res.status(201).json({
      success: true,
      message: 'Your account is ready. You can now sign in with your new password.',
      data: { user },
    });
    });
  } catch (error) {
    next(error);
  }
};
