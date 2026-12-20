-- Multi-tenancy foundation: one Organisation per clinic, every clinical row carries organisationId.
-- Existing data is backfilled into a single default organisation so the app keeps working unchanged.

CREATE TABLE "organisations" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "plan" TEXT NOT NULL DEFAULT 'STARTER',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "organisations_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "organisations_slug_key" ON "organisations"("slug");

INSERT INTO "organisations" ("id", "name", "slug", "plan", "isActive", "createdAt", "updatedAt")
VALUES ('org_default', 'MediCore Clinic', 'medicore-clinic', 'STARTER', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);

-- Tenant scope for users
ALTER TABLE "users" ADD COLUMN "organisationId" TEXT;
UPDATE "users" SET "organisationId" = 'org_default';
ALTER TABLE "users" ALTER COLUMN "organisationId" SET NOT NULL;
CREATE INDEX "users_organisationId_idx" ON "users"("organisationId");
ALTER TABLE "users" ADD CONSTRAINT "users_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Tenant scope for patient_profiles
ALTER TABLE "patient_profiles" ADD COLUMN "organisationId" TEXT;
UPDATE "patient_profiles" SET "organisationId" = 'org_default';
ALTER TABLE "patient_profiles" ALTER COLUMN "organisationId" SET NOT NULL;
CREATE INDEX "patient_profiles_organisationId_idx" ON "patient_profiles"("organisationId");
ALTER TABLE "patient_profiles" ADD CONSTRAINT "patient_profiles_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Tenant scope for doctor_profiles
ALTER TABLE "doctor_profiles" ADD COLUMN "organisationId" TEXT;
UPDATE "doctor_profiles" SET "organisationId" = 'org_default';
ALTER TABLE "doctor_profiles" ALTER COLUMN "organisationId" SET NOT NULL;
CREATE INDEX "doctor_profiles_organisationId_idx" ON "doctor_profiles"("organisationId");
ALTER TABLE "doctor_profiles" ADD CONSTRAINT "doctor_profiles_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Tenant scope for nurse_profiles
ALTER TABLE "nurse_profiles" ADD COLUMN "organisationId" TEXT;
UPDATE "nurse_profiles" SET "organisationId" = 'org_default';
ALTER TABLE "nurse_profiles" ALTER COLUMN "organisationId" SET NOT NULL;
CREATE INDEX "nurse_profiles_organisationId_idx" ON "nurse_profiles"("organisationId");
ALTER TABLE "nurse_profiles" ADD CONSTRAINT "nurse_profiles_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Tenant scope for appointments
ALTER TABLE "appointments" ADD COLUMN "organisationId" TEXT;
UPDATE "appointments" SET "organisationId" = 'org_default';
ALTER TABLE "appointments" ALTER COLUMN "organisationId" SET NOT NULL;
CREATE INDEX "appointments_organisationId_idx" ON "appointments"("organisationId");
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Tenant scope for doctor_leaves
ALTER TABLE "doctor_leaves" ADD COLUMN "organisationId" TEXT;
UPDATE "doctor_leaves" SET "organisationId" = 'org_default';
ALTER TABLE "doctor_leaves" ALTER COLUMN "organisationId" SET NOT NULL;
CREATE INDEX "doctor_leaves_organisationId_idx" ON "doctor_leaves"("organisationId");
ALTER TABLE "doctor_leaves" ADD CONSTRAINT "doctor_leaves_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Tenant scope for waitlist_entries
ALTER TABLE "waitlist_entries" ADD COLUMN "organisationId" TEXT;
UPDATE "waitlist_entries" SET "organisationId" = 'org_default';
ALTER TABLE "waitlist_entries" ALTER COLUMN "organisationId" SET NOT NULL;
CREATE INDEX "waitlist_entries_organisationId_idx" ON "waitlist_entries"("organisationId");
ALTER TABLE "waitlist_entries" ADD CONSTRAINT "waitlist_entries_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Tenant scope for vital_signs
ALTER TABLE "vital_signs" ADD COLUMN "organisationId" TEXT;
UPDATE "vital_signs" SET "organisationId" = 'org_default';
ALTER TABLE "vital_signs" ALTER COLUMN "organisationId" SET NOT NULL;
CREATE INDEX "vital_signs_organisationId_idx" ON "vital_signs"("organisationId");
ALTER TABLE "vital_signs" ADD CONSTRAINT "vital_signs_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Tenant scope for lab_results
ALTER TABLE "lab_results" ADD COLUMN "organisationId" TEXT;
UPDATE "lab_results" SET "organisationId" = 'org_default';
ALTER TABLE "lab_results" ALTER COLUMN "organisationId" SET NOT NULL;
CREATE INDEX "lab_results_organisationId_idx" ON "lab_results"("organisationId");
ALTER TABLE "lab_results" ADD CONSTRAINT "lab_results_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Tenant scope for prescriptions
ALTER TABLE "prescriptions" ADD COLUMN "organisationId" TEXT;
UPDATE "prescriptions" SET "organisationId" = 'org_default';
ALTER TABLE "prescriptions" ALTER COLUMN "organisationId" SET NOT NULL;
CREATE INDEX "prescriptions_organisationId_idx" ON "prescriptions"("organisationId");
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Tenant scope for consultations
ALTER TABLE "consultations" ADD COLUMN "organisationId" TEXT;
UPDATE "consultations" SET "organisationId" = 'org_default';
ALTER TABLE "consultations" ALTER COLUMN "organisationId" SET NOT NULL;
CREATE INDEX "consultations_organisationId_idx" ON "consultations"("organisationId");
ALTER TABLE "consultations" ADD CONSTRAINT "consultations_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Tenant scope for reports
ALTER TABLE "reports" ADD COLUMN "organisationId" TEXT;
UPDATE "reports" SET "organisationId" = 'org_default';
ALTER TABLE "reports" ALTER COLUMN "organisationId" SET NOT NULL;
CREATE INDEX "reports_organisationId_idx" ON "reports"("organisationId");
ALTER TABLE "reports" ADD CONSTRAINT "reports_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Tenant scope for patient_records
ALTER TABLE "patient_records" ADD COLUMN "organisationId" TEXT;
UPDATE "patient_records" SET "organisationId" = 'org_default';
ALTER TABLE "patient_records" ALTER COLUMN "organisationId" SET NOT NULL;
CREATE INDEX "patient_records_organisationId_idx" ON "patient_records"("organisationId");
ALTER TABLE "patient_records" ADD CONSTRAINT "patient_records_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Tenant scope for messages
ALTER TABLE "messages" ADD COLUMN "organisationId" TEXT;
UPDATE "messages" SET "organisationId" = 'org_default';
ALTER TABLE "messages" ALTER COLUMN "organisationId" SET NOT NULL;
CREATE INDEX "messages_organisationId_idx" ON "messages"("organisationId");
ALTER TABLE "messages" ADD CONSTRAINT "messages_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Tenant scope for notifications
ALTER TABLE "notifications" ADD COLUMN "organisationId" TEXT;
UPDATE "notifications" SET "organisationId" = 'org_default';
ALTER TABLE "notifications" ALTER COLUMN "organisationId" SET NOT NULL;
CREATE INDEX "notifications_organisationId_idx" ON "notifications"("organisationId");
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Tenant scope for activity_logs
ALTER TABLE "activity_logs" ADD COLUMN "organisationId" TEXT;
UPDATE "activity_logs" SET "organisationId" = 'org_default';
ALTER TABLE "activity_logs" ALTER COLUMN "organisationId" SET NOT NULL;
CREATE INDEX "activity_logs_organisationId_idx" ON "activity_logs"("organisationId");
ALTER TABLE "activity_logs" ADD CONSTRAINT "activity_logs_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Tenant scope for visits
ALTER TABLE "visits" ADD COLUMN "organisationId" TEXT;
UPDATE "visits" SET "organisationId" = 'org_default';
ALTER TABLE "visits" ALTER COLUMN "organisationId" SET NOT NULL;
CREATE INDEX "visits_organisationId_idx" ON "visits"("organisationId");
ALTER TABLE "visits" ADD CONSTRAINT "visits_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Tenant scope for lab_orders
ALTER TABLE "lab_orders" ADD COLUMN "organisationId" TEXT;
UPDATE "lab_orders" SET "organisationId" = 'org_default';
ALTER TABLE "lab_orders" ALTER COLUMN "organisationId" SET NOT NULL;
CREATE INDEX "lab_orders_organisationId_idx" ON "lab_orders"("organisationId");
ALTER TABLE "lab_orders" ADD CONSTRAINT "lab_orders_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Tenant scope for patient_access_grants
ALTER TABLE "patient_access_grants" ADD COLUMN "organisationId" TEXT;
UPDATE "patient_access_grants" SET "organisationId" = 'org_default';
ALTER TABLE "patient_access_grants" ALTER COLUMN "organisationId" SET NOT NULL;
CREATE INDEX "patient_access_grants_organisationId_idx" ON "patient_access_grants"("organisationId");
ALTER TABLE "patient_access_grants" ADD CONSTRAINT "patient_access_grants_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Tenant scope for invites
ALTER TABLE "invites" ADD COLUMN "organisationId" TEXT;
UPDATE "invites" SET "organisationId" = 'org_default';
ALTER TABLE "invites" ALTER COLUMN "organisationId" SET NOT NULL;
CREATE INDEX "invites_organisationId_idx" ON "invites"("organisationId");
ALTER TABLE "invites" ADD CONSTRAINT "invites_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "organisations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
