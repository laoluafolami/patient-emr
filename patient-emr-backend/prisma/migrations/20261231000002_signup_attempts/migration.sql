-- CreateTable
CREATE TABLE "signup_attempts" (
    "id" TEXT NOT NULL,
    "ipAddress" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "signup_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "signup_attempts_ipAddress_createdAt_idx" ON "signup_attempts"("ipAddress", "createdAt");

-- CreateIndex
CREATE INDEX "signup_attempts_expiresAt_idx" ON "signup_attempts"("expiresAt");
