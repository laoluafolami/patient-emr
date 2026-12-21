-- SaaS platform layer: white-label clinic lifecycle, plan catalogue, subscriptions,
-- platform staff (owner/support) and per-clinic settings.

-- AlterEnum
ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'PLATFORM_OWNER';
ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'PLATFORM_SUPPORT';

-- CreateEnum
CREATE TYPE "OrganisationStatus" AS ENUM ('TRIALING', 'ACTIVE', 'PAST_DUE', 'SUSPENDED', 'CANCELLED');
CREATE TYPE "BillingCycle" AS ENUM ('MONTHLY', 'YEARLY');
CREATE TYPE "SubscriptionStatus" AS ENUM ('TRIALING', 'ACTIVE', 'PAST_DUE', 'SUSPENDED', 'CANCELLED');
CREATE TYPE "PlatformPaymentStatus" AS ENUM ('PENDING', 'SUCCESS', 'FAILED');

-- AlterTable: organisation lifecycle + branding
ALTER TABLE "organisations"
  ADD COLUMN "displayName" TEXT,
  ADD COLUMN "logoUrl" TEXT,
  ADD COLUMN "primaryColor" TEXT NOT NULL DEFAULT '#3A7BC8',
  ADD COLUMN "supportEmail" TEXT,
  ADD COLUMN "billingEmail" TEXT,
  ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'NGN',
  ADD COLUMN "status" "OrganisationStatus" NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN "trialEndsAt" TIMESTAMP(3),
  ADD COLUMN "graceEndsAt" TIMESTAMP(3),
  ADD COLUMN "dataRetentionDays" INTEGER NOT NULL DEFAULT 90,
  ADD COLUMN "customDomain" TEXT;

CREATE UNIQUE INDEX "organisations_customDomain_key" ON "organisations"("customDomain");

-- The original clinic keeps full access (it is the platform's own reference clinic).
UPDATE "organisations" SET "plan" = 'PRO', "status" = 'ACTIVE' WHERE "id" = 'org_default';

-- Per-clinic settings: existing rows belong to the original clinic.
ALTER TABLE "system_settings" ADD COLUMN "organisationId" TEXT NOT NULL DEFAULT 'org_default';
DROP INDEX IF EXISTS "system_settings_key_key";
CREATE UNIQUE INDEX "system_settings_organisationId_key_key" ON "system_settings"("organisationId", "key");

-- CreateTable: plan catalogue
CREATE TABLE "plans" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "tagline" TEXT,
    "description" TEXT,
    "monthlyPriceNgn" INTEGER NOT NULL DEFAULT 0,
    "yearlyPriceNgn" INTEGER NOT NULL DEFAULT 0,
    "monthlyPriceUsd" INTEGER NOT NULL DEFAULT 0,
    "yearlyPriceUsd" INTEGER NOT NULL DEFAULT 0,
    "maxDoctors" INTEGER,
    "maxStaff" INTEGER,
    "maxPatients" INTEGER,
    "features" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "paystackPlanNgn" TEXT,
    "paystackPlanUsd" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isPublic" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "plans_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "plans_code_key" ON "plans"("code");

-- CreateTable: subscriptions
CREATE TABLE "subscriptions" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT 'org_default',
    "planCode" TEXT NOT NULL,
    "cycle" "BillingCycle" NOT NULL DEFAULT 'MONTHLY',
    "status" "SubscriptionStatus" NOT NULL DEFAULT 'TRIALING',
    "currency" TEXT NOT NULL DEFAULT 'NGN',
    "amount" INTEGER NOT NULL DEFAULT 0,
    "periodStart" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "trialEndsAt" TIMESTAMP(3),
    "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
    "cancelledAt" TIMESTAMP(3),
    "paystackSubscriptionCode" TEXT,
    "paystackEmailToken" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "subscriptions_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "subscriptions_organisationId_idx" ON "subscriptions"("organisationId");
CREATE INDEX "subscriptions_status_idx" ON "subscriptions"("status");

-- CreateTable: subscription payments
CREATE TABLE "subscription_payments" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT 'org_default',
    "subscriptionId" TEXT,
    "reference" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'NGN',
    "status" "PlatformPaymentStatus" NOT NULL DEFAULT 'PENDING',
    "channel" TEXT,
    "provider" TEXT NOT NULL DEFAULT 'PAYSTACK',
    "receiptNumber" TEXT,
    "periodStart" TIMESTAMP(3),
    "periodEnd" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "subscription_payments_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "subscription_payments_reference_key" ON "subscription_payments"("reference");
CREATE UNIQUE INDEX "subscription_payments_receiptNumber_key" ON "subscription_payments"("receiptNumber");
CREATE INDEX "subscription_payments_organisationId_idx" ON "subscription_payments"("organisationId");
CREATE INDEX "subscription_payments_status_idx" ON "subscription_payments"("status");

-- CreateTable: platform settings
CREATE TABLE "platform_settings" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "description" TEXT,
    "updatedBy" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "platform_settings_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "platform_settings_key_key" ON "platform_settings"("key");

-- CreateTable: platform audit log
CREATE TABLE "platform_audit_logs" (
    "id" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "actorEmail" TEXT NOT NULL,
    "actorRole" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "targetType" TEXT NOT NULL,
    "targetId" TEXT,
    "metadata" JSONB,
    "ip" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "platform_audit_logs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "platform_audit_logs_createdAt_idx" ON "platform_audit_logs"("createdAt");
CREATE INDEX "platform_audit_logs_targetType_targetId_idx" ON "platform_audit_logs"("targetType", "targetId");

-- CreateTable: webhook events (provider idempotency)
CREATE TABLE "platform_webhook_events" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'PAYSTACK',
    "eventId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RECEIVED',
    "error" TEXT,
    "processedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "platform_webhook_events_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "platform_webhook_events_eventId_key" ON "platform_webhook_events"("eventId");

-- Foreign keys
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_organisationId_fkey"
  FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_organisationId_fkey"
  FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "subscription_payments" ADD CONSTRAINT "subscription_payments_subscriptionId_fkey"
  FOREIGN KEY ("subscriptionId") REFERENCES "subscriptions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Plan catalogue (prices in minor units: kobo for NGN, cents for USD)
INSERT INTO "plans" ("id", "code", "name", "tagline", "description", "monthlyPriceNgn", "yearlyPriceNgn", "monthlyPriceUsd", "yearlyPriceUsd", "maxDoctors", "maxStaff", "maxPatients", "features", "sortOrder", "updatedAt")
VALUES
  ('plan_starter', 'STARTER', 'Starter', 'For single-doctor and small clinics',
   'Registration, front desk, nursing, consultations, appointments and notifications for small outpatient clinics.',
   3500000, 35000000, 2500, 25000, 3, 10, 2000,
   ARRAY['core', 'frontdesk', 'scheduling', 'notifications'], 1, CURRENT_TIMESTAMP),
  ('plan_growth', 'GROWTH', 'Growth', 'For busy multi-doctor clinics',
   'Everything in Starter plus laboratory, pharmacy, accounts and HMO claims.',
   7500000, 75000000, 5500, 55000, 10, 40, 10000,
   ARRAY['core', 'frontdesk', 'scheduling', 'notifications', 'lab', 'pharmacy', 'accounts', 'hmoClaims'], 2, CURRENT_TIMESTAMP),
  ('plan_pro', 'PRO', 'Pro', 'For hospitals and multi-department groups',
   'Everything in Growth plus unlimited seats, FHIR interoperability and priority support.',
   15000000, 150000000, 12000, 120000, NULL, NULL, NULL,
   ARRAY['core', 'frontdesk', 'scheduling', 'notifications', 'lab', 'pharmacy', 'accounts', 'hmoClaims', 'fhir', 'multiBranch', 'prioritySupport'], 3, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

-- Platform settings
INSERT INTO "platform_settings" ("id", "key", "value", "description", "updatedAt")
VALUES
  ('ps_default', 'trialDays', '30', 'Free trial length for new clinics, in days', CURRENT_TIMESTAMP),
  ('ps_grace', 'graceDays', '7', 'Days a clinic keeps access after a failed renewal before suspension', CURRENT_TIMESTAMP),
  ('ps_retention', 'retentionOptions', '30,60,90', 'Selectable data-retention periods (days) after cancellation', CURRENT_TIMESTAMP),
  ('ps_currency', 'defaultCurrency', 'NGN', 'Default display currency', CURRENT_TIMESTAMP),
  ('ps_support', 'supportEmail', 'support@medicore.health', 'Support email shown to clinics', CURRENT_TIMESTAMP),
  ('ps_brand', 'platformName', 'MediCore EMR', 'Platform name shown on public pages', CURRENT_TIMESTAMP),
  ('ps_fx', 'usdRateNgn', '1600', 'Indicative NGN per USD for combined revenue analytics', CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;

-- Platform staff organisation (belongs to no clinic; invisible in clinic lists)
INSERT INTO "organisations" ("id", "name", "slug", "plan", "isActive", "status", "displayName", "primaryColor", "dataRetentionDays", "createdAt", "updatedAt")
VALUES ('org_platform', 'MediCore Platform', 'platform', 'PLATFORM', true, 'ACTIVE', 'MediCore Platform', '#111827', 90, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;
