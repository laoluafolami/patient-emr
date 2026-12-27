import { Router, Request, Response, NextFunction } from 'express';
import bcrypt from 'bcrypt';
import { BillingCycle, Plan, Prisma } from '@prisma/client';
import prisma from '../lib/prisma';
import { ApiError } from '../middleware/errorHandler';
import { DEFAULT_ORGANISATION_ID } from '../lib/tenant';
import { generateToken } from '../utils/jwt';
import { validateEmail, validateName, validatePassword, sanitizeString } from '../utils/validation';
import { loadPlatformSettings, parseRetentionOptions } from '../utils/subscription';
import { planPrice } from '../utils/platformBilling';
import { sendEmail, escapeHtml } from '../utils/email';
import { hashOpaqueToken } from '../utils/tokenHash';
import { loadSettings } from '../utils/settings';
import { businessOutcome } from '../observability/middleware';

/**
 * Public, unauthenticated endpoints: pricing, branding for the sign-in page, and self-serve
 * clinic sign-up. Nothing here is tenant-scoped; every write names its organisation explicitly.
 */
const router = Router();

export const publicPlanShape = (p: Plan) => ({
  code: p.code,
  name: p.name,
  tagline: p.tagline,
  description: p.description,
  price: {
    NGN: { monthly: p.monthlyPriceNgn, yearly: p.yearlyPriceNgn },
    USD: { monthly: p.monthlyPriceUsd, yearly: p.yearlyPriceUsd },
  },
  limits: { doctors: p.maxDoctors, staff: p.maxStaff, patients: p.maxPatients },
  features: p.features,
  sortOrder: p.sortOrder,
});

router.get('/plans', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const [plans, settings] = await Promise.all([
      prisma.plan.findMany({ where: { isActive: true, isPublic: true }, orderBy: { sortOrder: 'asc' } }),
      loadPlatformSettings(),
    ]);
    res.json({ success: true, data: { plans: plans.map(publicPlanShape), trialDays: settings.trialDays, defaultCurrency: settings.defaultCurrency, usdRateNgn: settings.usdRateNgn } });
  } catch (error) {
    next(error);
  }
});

router.get('/platform', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const settings = await loadPlatformSettings();
    res.json({ success: true, data: { platformName: settings.platformName, supportEmail: settings.supportEmail, defaultCurrency: settings.defaultCurrency, usdRateNgn: settings.usdRateNgn, trialDays: settings.trialDays } });
  } catch (error) {
    next(error);
  }
});

/** White-label branding for the sign-in page. `?slug=` picks a clinic; otherwise the default one. */
router.get('/branding', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const slug = typeof req.query.slug === 'string' ? req.query.slug.trim().toLowerCase() : '';
    const settings = await loadPlatformSettings();
    const org = slug
      ? await prisma.organisation.findUnique({ where: { slug } })
      : await prisma.organisation.findUnique({ where: { id: DEFAULT_ORGANISATION_ID } });
    res.json({
      success: true,
      data: {
        platformName: settings.platformName,
        supportEmail: settings.supportEmail,
        clinic: org && org.id !== 'org_platform'
          ? { name: org.name, displayName: org.displayName || org.name, slug: org.slug, logoUrl: org.logoUrl, primaryColor: org.primaryColor, supportEmail: org.supportEmail, currency: org.currency }
          : null,
      },
    });
  } catch (error) {
    next(error);
  }
});

// --- sign-up rate limit: new clinics per IP per hour, persisted in the database so a
// restart or a second app instance does not reset the allowance. ---
const SIGNUP_WINDOW_MS = 60 * 60 * 1000;
// SIGNUP_MAX_PER_HOUR overrides the default; 20/hour still stops abuse but leaves room for retries on shared IPs.
const signupMax = (): number => {
  const configured = parseInt(process.env.SIGNUP_MAX_PER_HOUR ?? '', 10);
  return Number.isInteger(configured) && configured > 0 ? configured : 20;
};
const signupLimiter = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = new Date();
    const windowStart = new Date(now.getTime() - SIGNUP_WINDOW_MS);
    const recent = await prisma.signupAttempt.count({
      where: { ipAddress: ip, createdAt: { gte: windowStart } },
    });
    if (recent >= signupMax()) {
      res.setHeader('Retry-After', String(Math.ceil(SIGNUP_WINDOW_MS / 1000)));
      res.status(429).json({ success: false, message: 'Too many sign-up attempts from this address. Please try again later.' });
      return;
    }
    await prisma.signupAttempt.create({
      data: { ipAddress: ip, expiresAt: new Date(now.getTime() + SIGNUP_WINDOW_MS) },
    });
    // Opportunistic cleanup of expired rows; never blocks the request.
    if (Math.random() < 0.02) {
      prisma.signupAttempt.deleteMany({ where: { expiresAt: { lt: now } } }).catch(() => undefined);
    }
    next();
  } catch (error) {
    next(error);
  }
};

const RESERVED_SLUGS = new Set(['platform', 'admin', 'api', 'www', 'app', 'login', 'signup', 'pricing', 'mail', 'ftp', 'support', 'billing', 'help', 'docs', 'status']);

const slugify = (input: string): string =>
  input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30)
    .replace(/-+$/g, '');

router.post('/signup', signupLimiter, businessOutcome('signup'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const b = req.body ?? {};

    const clinicName = sanitizeString(String(b.clinicName ?? '')).trim();
    if (clinicName.length < 2 || clinicName.length > 80) throw new ApiError(400, 'Clinic name must be between 2 and 80 characters.');
    const firstNameCheck = validateName(b.adminFirstName ?? b.firstName, 'First name');
    if (!firstNameCheck.valid) throw new ApiError(400, firstNameCheck.message || 'Invalid first name.');
    const lastNameCheck = validateName(b.adminLastName ?? b.lastName, 'Last name');
    if (!lastNameCheck.valid) throw new ApiError(400, lastNameCheck.message || 'Invalid last name.');
    const emailCheck = validateEmail(b.email);
    if (!emailCheck.valid) throw new ApiError(400, emailCheck.message || 'Invalid email.');
    const pwCheck = validatePassword(String(b.password ?? ''));
    if (!pwCheck.valid) throw new ApiError(400, pwCheck.errors.join('. '));
    if (b.acceptedTerms !== true) throw new ApiError(400, 'You must accept the Terms of Service and Privacy Notice to create an account.');

    const planCode = String(b.planCode ?? '').trim().toUpperCase();
    const cycle: BillingCycle = b.cycle === 'YEARLY' ? 'YEARLY' : 'MONTHLY';
    const currency = b.currency === 'USD' ? 'USD' : 'NGN';

    const [plan, settings] = await Promise.all([
      prisma.plan.findUnique({ where: { code: planCode } }),
      loadPlatformSettings(),
    ]);
    if (!plan || !plan.isActive) throw new ApiError(400, 'Please choose a valid plan.');

    const email = String(b.email).trim().toLowerCase();
    const existingUser = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (existingUser) throw new ApiError(409, 'An account with this email address already exists. Sign in instead, or use another email.');

    // Slug: requested one if valid, otherwise derived from the clinic name; make it unique.
    let base: string;
    if (typeof b.slug === 'string' && b.slug.trim()) {
      base = slugify(b.slug);
      if (base.length < 3) throw new ApiError(400, 'Clinic address must be at least 3 characters (letters, numbers, hyphens).');
      if (RESERVED_SLUGS.has(base)) throw new ApiError(400, 'That clinic address is reserved. Please choose another.');
      const taken = await prisma.organisation.findUnique({ where: { slug: base }, select: { id: true } });
      if (taken) throw new ApiError(409, 'That clinic address is already taken. Please choose another.');
    } else {
      base = slugify(clinicName) || 'clinic';
      if (RESERVED_SLUGS.has(base)) base = `${base}-clinic`;
    }
    let slug = base;
    for (let i = 2; i < 50; i += 1) {
      if (i > 2) slug = `${base.slice(0, 26)}-${i}`;
      // eslint-disable-next-line no-await-in-loop
      const clash = await prisma.organisation.findUnique({ where: { slug }, select: { id: true } });
      if (!clash) break;
    }

    const now = new Date();
    const trialEndsAt = new Date(now.getTime() + settings.trialDays * 24 * 60 * 60 * 1000);
    const retentionOptions = parseRetentionOptions(settings);
    const retention = retentionOptions.includes(90) ? 90 : retentionOptions[retentionOptions.length - 1] ?? 90;
    const passwordHash = await bcrypt.hash(String(b.password), 12);
    const phone = b.phone ? sanitizeString(String(b.phone)).slice(0, 30) : null;

    const { organisation, user } = await prisma.$transaction(async (tx) => {
      const organisation = await tx.organisation.create({
        data: {
          name: clinicName,
          displayName: clinicName,
          slug,
          plan: planCode,
          status: 'TRIALING',
          trialEndsAt,
          billingEmail: email,
          supportEmail: settings.supportEmail,
          currency,
          dataRetentionDays: retention,
        },
      });
      const user = await tx.user.create({
        data: {
          email,
          password: passwordHash,
          firstName: sanitizeString(String(b.adminFirstName ?? b.firstName)),
          lastName: sanitizeString(String(b.adminLastName ?? b.lastName)),
          role: 'ADMIN',
          phone,
          organisationId: organisation.id,
          status: 'ACTIVE',
        },
      });
      await tx.subscription.create({
        data: {
          organisationId: organisation.id,
          planCode,
          cycle,
          currency,
          amount: planPrice(plan, cycle, currency),
          status: 'TRIALING',
          periodStart: now,
          periodEnd: trialEndsAt,
          trialEndsAt,
        },
      });
      return { organisation, user };
    });

    const token = generateToken({ userId: user.id, email: user.email, role: user.role });
    // Same admin-configured session lifetime as a normal sign-in; only the digest is stored.
    const { sessionTimeout } = await loadSettings(organisation.id);
    const expiresAt = new Date(Date.now() + sessionTimeout * 60 * 1000);
    await prisma.session.create({
      data: { userId: user.id, token: hashOpaqueToken(token), expiresAt, ipAddress: req.ip, userAgent: req.headers['user-agent'] },
    });

    const safeClinic = escapeHtml(clinicName);
    const safePlatform = escapeHtml(settings.platformName);
    sendEmail({
      to: email,
      subject: `Welcome to ${settings.platformName} — ${clinicName} is ready`,
      html: `<p>Hi ${escapeHtml(user.firstName)},</p><p>Your clinic <strong>${safeClinic}</strong> is on ${safePlatform} with a ${settings.trialDays}-day free trial ending on ${trialEndsAt.toDateString()}.</p><p>Sign in with <strong>${escapeHtml(email)}</strong> to add doctors and staff and see your first patients.</p><p>— ${safePlatform}</p>`,
    }).catch((error) => console.error('Welcome email failed:', error?.message));

    res.status(201).json({
      success: true,
      message: 'Clinic created. Welcome aboard!',
      data: {
        token,
        expiresAt,
        user: { id: user.id, email: user.email, firstName: user.firstName, lastName: user.lastName, role: user.role, status: user.status },
        organisation: { id: organisation.id, name: organisation.name, displayName: organisation.displayName, slug: organisation.slug, plan: organisation.plan, status: organisation.status, trialEndsAt: organisation.trialEndsAt, primaryColor: organisation.primaryColor },
      },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      next(new ApiError(409, 'That email or clinic address is already registered.'));
      return;
    }
    next(error);
  }
});

export default router;
