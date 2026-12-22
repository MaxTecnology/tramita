-- CreateEnum
CREATE TYPE "PortalInviteRunStatus" AS ENUM ('RUNNING', 'PAUSED', 'DONE', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PortalInviteRecipientStatus" AS ENUM ('PENDING', 'SENT', 'FAILED', 'SKIPPED');

-- CreateTable
CREATE TABLE "portal_invite_runs" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "createdById" TEXT,
    "importId" TEXT,
    "status" "PortalInviteRunStatus" NOT NULL DEFAULT 'RUNNING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "portal_invite_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "portal_invite_run_recipients" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "clientUserId" TEXT NOT NULL,
    "position" SERIAL NOT NULL,
    "status" "PortalInviteRecipientStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastAttemptAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "portal_invite_run_recipients_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "portal_invite_runs_organizationId_createdAt_idx" ON "portal_invite_runs"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "portal_invite_runs_status_idx" ON "portal_invite_runs"("status");

-- CreateIndex
CREATE INDEX "portal_invite_run_recipients_runId_status_position_idx" ON "portal_invite_run_recipients"("runId", "status", "position");

-- CreateIndex
CREATE INDEX "portal_invite_run_recipients_clientUserId_idx" ON "portal_invite_run_recipients"("clientUserId");

-- CreateIndex
CREATE UNIQUE INDEX "portal_invite_run_recipients_runId_clientUserId_key" ON "portal_invite_run_recipients"("runId", "clientUserId");

-- AddForeignKey
ALTER TABLE "portal_invite_runs" ADD CONSTRAINT "portal_invite_runs_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "portal_invite_runs" ADD CONSTRAINT "portal_invite_runs_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "portal_invite_runs" ADD CONSTRAINT "portal_invite_runs_importId_fkey" FOREIGN KEY ("importId") REFERENCES "client_imports"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "portal_invite_run_recipients" ADD CONSTRAINT "portal_invite_run_recipients_runId_fkey" FOREIGN KEY ("runId") REFERENCES "portal_invite_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "portal_invite_run_recipients" ADD CONSTRAINT "portal_invite_run_recipients_clientUserId_fkey" FOREIGN KEY ("clientUserId") REFERENCES "client_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- One open run per office (two clicks at once could create two). Partial index: Prisma cannot express it
CREATE UNIQUE INDEX "portal_invite_runs_one_open" ON "portal_invite_runs"("organizationId") WHERE "status" IN ('RUNNING', 'PAUSED');
