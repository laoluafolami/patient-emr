-- CreateEnum
CREATE TYPE "DataExportStatus" AS ENUM ('PROCESSING', 'READY', 'FAILED', 'EXPIRED');

-- DropForeignKey
ALTER TABLE "activity_logs" DROP CONSTRAINT "activity_logs_organisationId_fkey";

-- DropForeignKey
ALTER TABLE "appointments" DROP CONSTRAINT "appointments_organisationId_fkey";

-- DropForeignKey
ALTER TABLE "consultations" DROP CONSTRAINT "consultations_organisationId_fkey";

-- DropForeignKey
ALTER TABLE "doctor_leaves" DROP CONSTRAINT "doctor_leaves_organisationId_fkey";

-- DropForeignKey
ALTER TABLE "doctor_profiles" DROP CONSTRAINT "doctor_profiles_organisationId_fkey";

-- DropForeignKey
ALTER TABLE "invites" DROP CONSTRAINT "invites_organisationId_fkey";

-- DropForeignKey
ALTER TABLE "invoice_items" DROP CONSTRAINT "invoice_items_organisationId_fkey";

-- DropForeignKey
ALTER TABLE "invoices" DROP CONSTRAINT "invoices_organisationId_fkey";

-- DropForeignKey
ALTER TABLE "lab_orders" DROP CONSTRAINT "lab_orders_organisationId_fkey";

-- DropForeignKey
ALTER TABLE "lab_results" DROP CONSTRAINT "lab_results_organisationId_fkey";

-- DropForeignKey
ALTER TABLE "messages" DROP CONSTRAINT "messages_organisationId_fkey";

-- DropForeignKey
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_organisationId_fkey";

-- DropForeignKey
ALTER TABLE "nurse_profiles" DROP CONSTRAINT "nurse_profiles_organisationId_fkey";

-- DropForeignKey
ALTER TABLE "patient_access_grants" DROP CONSTRAINT "patient_access_grants_organisationId_fkey";

-- DropForeignKey
ALTER TABLE "patient_profiles" DROP CONSTRAINT "patient_profiles_organisationId_fkey";

-- DropForeignKey
ALTER TABLE "patient_records" DROP CONSTRAINT "patient_records_organisationId_fkey";

-- DropForeignKey
ALTER TABLE "payments" DROP CONSTRAINT "payments_organisationId_fkey";

-- DropForeignKey
ALTER TABLE "prescriptions" DROP CONSTRAINT "prescriptions_organisationId_fkey";

-- DropForeignKey
ALTER TABLE "reports" DROP CONSTRAINT "reports_organisationId_fkey";

-- DropForeignKey
ALTER TABLE "users" DROP CONSTRAINT "users_organisationId_fkey";

-- DropForeignKey
ALTER TABLE "visits" DROP CONSTRAINT "visits_organisationId_fkey";

-- DropForeignKey
ALTER TABLE "vital_signs" DROP CONSTRAINT "vital_signs_organisationId_fkey";

-- DropForeignKey
ALTER TABLE "waitlist_entries" DROP CONSTRAINT "waitlist_entries_organisationId_fkey";

-- DropIndex
DROP INDEX "activity_logs_organisationId_idx";

-- DropIndex
DROP INDEX "appointments_organisationId_idx";

-- DropIndex
DROP INDEX "consultations_organisationId_idx";

-- DropIndex
DROP INDEX "doctor_leaves_organisationId_idx";

-- DropIndex
DROP INDEX "doctor_profiles_organisationId_idx";

-- DropIndex
DROP INDEX "invites_organisationId_idx";

-- DropIndex
DROP INDEX "invoice_items_organisationId_idx";

-- DropIndex
DROP INDEX "invoices_organisationId_idx";

-- DropIndex
DROP INDEX "lab_orders_organisationId_idx";

-- DropIndex
DROP INDEX "lab_results_organisationId_idx";

-- DropIndex
DROP INDEX "messages_organisationId_idx";

-- DropIndex
DROP INDEX "notifications_organisationId_idx";

-- DropIndex
DROP INDEX "nurse_profiles_organisationId_idx";

-- DropIndex
DROP INDEX "patient_access_grants_organisationId_idx";

-- DropIndex
DROP INDEX "patient_profiles_organisationId_idx";

-- DropIndex
DROP INDEX "patient_records_organisationId_idx";

-- DropIndex
DROP INDEX "payments_organisationId_idx";

-- DropIndex
DROP INDEX "prescriptions_organisationId_idx";

-- DropIndex
DROP INDEX "reports_organisationId_idx";

-- DropIndex
DROP INDEX "users_organisationId_idx";

-- DropIndex
DROP INDEX "visits_organisationId_idx";

-- DropIndex
DROP INDEX "vital_signs_organisationId_idx";

-- DropIndex
DROP INDEX "waitlist_entries_organisationId_idx";

-- AlterTable
ALTER TABLE "activity_logs" ALTER COLUMN "organisationId" SET DEFAULT 'org_default';

-- AlterTable
ALTER TABLE "appointments" ALTER COLUMN "organisationId" SET DEFAULT 'org_default';

-- AlterTable
ALTER TABLE "consultations" ALTER COLUMN "organisationId" SET DEFAULT 'org_default';

-- AlterTable
ALTER TABLE "doctor_leaves" ALTER COLUMN "organisationId" SET DEFAULT 'org_default';

-- AlterTable
ALTER TABLE "doctor_profiles" ALTER COLUMN "organisationId" SET DEFAULT 'org_default';

-- AlterTable
ALTER TABLE "invites" ALTER COLUMN "organisationId" SET DEFAULT 'org_default';

-- AlterTable
ALTER TABLE "lab_orders" ALTER COLUMN "organisationId" SET DEFAULT 'org_default';

-- AlterTable
ALTER TABLE "lab_results" ALTER COLUMN "organisationId" SET DEFAULT 'org_default';

-- AlterTable
ALTER TABLE "messages" ALTER COLUMN "organisationId" SET DEFAULT 'org_default';

-- AlterTable
ALTER TABLE "notifications" ALTER COLUMN "organisationId" SET DEFAULT 'org_default';

-- AlterTable
ALTER TABLE "nurse_profiles" ALTER COLUMN "organisationId" SET DEFAULT 'org_default';

-- AlterTable
ALTER TABLE "organisations" ADD COLUMN     "closurePurgeAfter" TIMESTAMP(3),
ADD COLUMN     "closureReason" TEXT,
ADD COLUMN     "closureRequestedAt" TIMESTAMP(3),
ADD COLUMN     "legalHold" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "purgedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "patient_access_grants" ALTER COLUMN "organisationId" SET DEFAULT 'org_default';

-- AlterTable
ALTER TABLE "patient_profiles" ALTER COLUMN "organisationId" SET DEFAULT 'org_default';

-- AlterTable
ALTER TABLE "patient_records" ALTER COLUMN "organisationId" SET DEFAULT 'org_default';

-- AlterTable
ALTER TABLE "prescriptions" ALTER COLUMN "organisationId" SET DEFAULT 'org_default';

-- AlterTable
ALTER TABLE "reports" ALTER COLUMN "organisationId" SET DEFAULT 'org_default';

-- AlterTable
ALTER TABLE "users" ALTER COLUMN "organisationId" SET DEFAULT 'org_default';

-- AlterTable
ALTER TABLE "visits" ALTER COLUMN "organisationId" SET DEFAULT 'org_default';

-- AlterTable
ALTER TABLE "vital_signs" ALTER COLUMN "organisationId" SET DEFAULT 'org_default';

-- AlterTable
ALTER TABLE "waitlist_entries" ALTER COLUMN "organisationId" SET DEFAULT 'org_default';

-- CreateTable
CREATE TABLE "data_exports" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT 'org_default',
    "requestedById" TEXT,
    "requestedByEmail" TEXT,
    "requestedByName" TEXT,
    "status" "DataExportStatus" NOT NULL DEFAULT 'PROCESSING',
    "fileName" TEXT NOT NULL,
    "storedName" TEXT NOT NULL,
    "fileSizeBytes" INTEGER NOT NULL DEFAULT 0,
    "recordCounts" TEXT,
    "errorMessage" TEXT,
    "expiresAt" TIMESTAMP(3),
    "downloadedAt" TIMESTAMP(3),
    "downloadCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "data_exports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "data_exports_organisationId_createdAt_idx" ON "data_exports"("organisationId", "createdAt");

-- AddForeignKey
ALTER TABLE "prescription_dispenses" ADD CONSTRAINT "prescription_dispenses_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;
