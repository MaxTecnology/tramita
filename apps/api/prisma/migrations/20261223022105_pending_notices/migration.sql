-- AlterTable
ALTER TABLE "notification_logs" ADD COLUMN     "noticeId" TEXT,
ADD COLUMN     "sendingSince" TIMESTAMP(3),
ADD COLUMN     "subject" TEXT;

-- CreateTable
CREATE TABLE "pending_notices" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pending_notices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pending_notices_nextAttemptAt_idx" ON "pending_notices"("nextAttemptAt");

-- CreateIndex
CREATE UNIQUE INDEX "notification_logs_noticeId_channel_recipient_key" ON "notification_logs"("noticeId", "channel", "recipient");

-- AddForeignKey
ALTER TABLE "pending_notices" ADD CONSTRAINT "pending_notices_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

