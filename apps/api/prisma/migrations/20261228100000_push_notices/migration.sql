-- AlterEnum
ALTER TYPE "MessageChannel" ADD VALUE 'PUSH';

-- AlterTable
ALTER TABLE "client_devices" ADD COLUMN     "pushTokenAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "notification_logs" ADD COLUMN     "deviceId" TEXT,
ADD COLUMN     "pushTicketId" TEXT,
ADD COLUMN     "receiptDueAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "client_devices_pushToken_idx" ON "client_devices"("pushToken");

-- CreateIndex
CREATE INDEX "notification_logs_receiptDueAt_idx" ON "notification_logs"("receiptDueAt");
