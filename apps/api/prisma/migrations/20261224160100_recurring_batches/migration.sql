-- CreateEnum
CREATE TYPE "RecurringBatchStatus" AS ENUM ('RUNNING', 'DONE');

-- CreateEnum
CREATE TYPE "RecurringBatchItemStatus" AS ENUM ('PENDING', 'CREATED', 'EXISTS', 'FAILED');

-- CreateTable
CREATE TABLE "recurring_batches" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "createdById" TEXT,
    "status" "RecurringBatchStatus" NOT NULL DEFAULT 'RUNNING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "recurring_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recurring_batch_items" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "duePeriod" TEXT NOT NULL,
    "status" "RecurringBatchItemStatus" NOT NULL DEFAULT 'PENDING',
    "taskId" TEXT,
    "errorMessage" TEXT,

    CONSTRAINT "recurring_batch_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_log_tasks" (
    "logId" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,

    CONSTRAINT "notification_log_tasks_pkey" PRIMARY KEY ("logId","taskId")
);

-- CreateIndex
CREATE INDEX "recurring_batches_organizationId_createdAt_idx" ON "recurring_batches"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "recurring_batches_status_idx" ON "recurring_batches"("status");

-- CreateIndex
CREATE INDEX "recurring_batch_items_batchId_status_clientId_idx" ON "recurring_batch_items"("batchId", "status", "clientId");

-- CreateIndex
CREATE INDEX "recurring_batch_items_clientId_status_idx" ON "recurring_batch_items"("clientId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "recurring_batch_items_batchId_templateId_clientId_duePeriod_key" ON "recurring_batch_items"("batchId", "templateId", "clientId", "duePeriod");

-- CreateIndex
CREATE INDEX "notification_log_tasks_taskId_idx" ON "notification_log_tasks"("taskId");

-- AddForeignKey
ALTER TABLE "recurring_batches" ADD CONSTRAINT "recurring_batches_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurring_batches" ADD CONSTRAINT "recurring_batches_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurring_batch_items" ADD CONSTRAINT "recurring_batch_items_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "recurring_batches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurring_batch_items" ADD CONSTRAINT "recurring_batch_items_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "recurring_task_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurring_batch_items" ADD CONSTRAINT "recurring_batch_items_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_log_tasks" ADD CONSTRAINT "notification_log_tasks_logId_fkey" FOREIGN KEY ("logId") REFERENCES "notification_logs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
