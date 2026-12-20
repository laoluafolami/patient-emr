-- CreateTable
CREATE TABLE "patient_access_grants" (
    "id" TEXT NOT NULL,
    "patientUserId" TEXT NOT NULL,
    "grantedToUserId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "patient_access_grants_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "patient_access_grants_grantedToUserId_patientUserId_idx" ON "patient_access_grants"("grantedToUserId", "patientUserId");

-- CreateIndex
CREATE INDEX "patient_access_grants_patientUserId_idx" ON "patient_access_grants"("patientUserId");

-- AddForeignKey
ALTER TABLE "patient_access_grants" ADD CONSTRAINT "patient_access_grants_patientUserId_fkey" FOREIGN KEY ("patientUserId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_access_grants" ADD CONSTRAINT "patient_access_grants_grantedToUserId_fkey" FOREIGN KEY ("grantedToUserId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

