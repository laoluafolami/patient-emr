-- Daily logical backup heartbeat written by the scheduled backup workflow.
CREATE TABLE "backup_runs" (
    "id" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "finishedAt" TIMESTAMP(3) NOT NULL,
    "fileName" TEXT,
    "sizeBytes" INTEGER,
    "checksumSha256" TEXT,
    "storageUrl" TEXT,
    "errorMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "backup_runs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "backup_runs_status_finishedAt_idx" ON "backup_runs"("status", "finishedAt");
