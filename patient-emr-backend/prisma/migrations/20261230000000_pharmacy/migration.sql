-- Pharmacy department: drug formulary, expiry-tracked stock batches, dispense records.

-- CreateEnum
CREATE TYPE "DispenseStatus" AS ENUM ('PENDING', 'PARTIAL', 'DISPENSED', 'CANCELLED');

-- AlterEnum
ALTER TYPE "VisitStatus" ADD VALUE IF NOT EXISTS 'AWAITING_PHARMACY';

-- AlterTable
ALTER TABLE "prescriptions"
  ADD COLUMN "drugId" TEXT,
  ADD COLUMN "quantity" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "visitId" TEXT,
  ADD COLUMN "sentToPharmacyAt" TIMESTAMP(3);

CREATE INDEX "prescriptions_visitId_idx" ON "prescriptions"("visitId");

-- AlterTable
ALTER TABLE "invoices" ADD COLUMN "pharmacyVisitId" TEXT;
CREATE INDEX "invoices_pharmacyVisitId_idx" ON "invoices"("pharmacyVisitId");

-- CreateTable
CREATE TABLE "drugs" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "genericName" TEXT,
    "form" TEXT NOT NULL DEFAULT 'TABLET',
    "strength" TEXT,
    "unitPriceKobo" INTEGER NOT NULL DEFAULT 0,
    "reorderLevel" INTEGER NOT NULL DEFAULT 10,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT 'org_default',
    CONSTRAINT "drugs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "drugs_name_idx" ON "drugs"("name");

-- CreateTable
CREATE TABLE "stock_batches" (
    "id" TEXT NOT NULL,
    "drugId" TEXT NOT NULL,
    "batchNumber" TEXT NOT NULL,
    "quantityReceived" INTEGER NOT NULL,
    "quantityOnHand" INTEGER NOT NULL,
    "expiryDate" TIMESTAMP(3) NOT NULL,
    "receivedById" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "organisationId" TEXT NOT NULL DEFAULT 'org_default',
    CONSTRAINT "stock_batches_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "stock_batches_drugId_expiryDate_idx" ON "stock_batches"("drugId", "expiryDate");

-- CreateTable
CREATE TABLE "prescription_dispenses" (
    "id" TEXT NOT NULL,
    "prescriptionId" TEXT NOT NULL,
    "visitId" TEXT,
    "patientProfileId" TEXT NOT NULL,
    "invoiceId" TEXT,
    "quantity" INTEGER NOT NULL,
    "quantityDispensed" INTEGER NOT NULL DEFAULT 0,
    "status" "DispenseStatus" NOT NULL DEFAULT 'PENDING',
    "dispensedById" TEXT,
    "dispensedAt" TIMESTAMP(3),
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT 'org_default',
    CONSTRAINT "prescription_dispenses_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "prescription_dispenses_prescriptionId_key" ON "prescription_dispenses"("prescriptionId");
CREATE INDEX "prescription_dispenses_status_idx" ON "prescription_dispenses"("status");
CREATE INDEX "prescription_dispenses_visitId_idx" ON "prescription_dispenses"("visitId");

-- CreateTable
CREATE TABLE "dispense_items" (
    "id" TEXT NOT NULL,
    "dispenseId" TEXT NOT NULL,
    "drugId" TEXT NOT NULL,
    "drugName" TEXT NOT NULL,
    "batchId" TEXT,
    "batchNumber" TEXT,
    "expiryDate" TIMESTAMP(3),
    "quantity" INTEGER NOT NULL,
    "unitPriceKobo" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "organisationId" TEXT NOT NULL DEFAULT 'org_default',
    CONSTRAINT "dispense_items_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "dispense_items_dispenseId_idx" ON "dispense_items"("dispenseId");

-- AddForeignKey
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_drugId_fkey" FOREIGN KEY ("drugId") REFERENCES "drugs"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "visits"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "stock_batches" ADD CONSTRAINT "stock_batches_drugId_fkey" FOREIGN KEY ("drugId") REFERENCES "drugs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "prescription_dispenses" ADD CONSTRAINT "prescription_dispenses_prescriptionId_fkey" FOREIGN KEY ("prescriptionId") REFERENCES "prescriptions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "dispense_items" ADD CONSTRAINT "dispense_items_dispenseId_fkey" FOREIGN KEY ("dispenseId") REFERENCES "prescription_dispenses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
