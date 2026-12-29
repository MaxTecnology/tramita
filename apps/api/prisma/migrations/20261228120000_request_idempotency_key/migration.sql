-- AlterTable
ALTER TABLE "requests" ADD COLUMN     "idempotencyKey" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "requests_clientId_idempotencyKey_key" ON "requests"("clientId", "idempotencyKey");
