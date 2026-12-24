-- Taking a change of the template to tasks already created. Only additions; no row is changed.
CREATE TYPE "RecurringBatchKind" AS ENUM ('GENERATE', 'UPDATE');
CREATE TYPE "RecurringBatchAction" AS ENUM ('REGENERATE', 'ADJUST', 'REPLACE');

ALTER TABLE "tasks" ADD COLUMN "modelSnapshot" JSONB, ADD COLUMN "replacesTaskId" TEXT;
CREATE UNIQUE INDEX "tasks_replacesTaskId_key" ON "tasks"("replacesTaskId");
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_replacesTaskId_fkey" FOREIGN KEY ("replacesTaskId") REFERENCES "tasks"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "recurring_batches" ADD COLUMN "kind" "RecurringBatchKind" NOT NULL DEFAULT 'GENERATE', ADD COLUMN "options" JSONB;
ALTER TABLE "recurring_batch_items" ADD COLUMN "action" "RecurringBatchAction", ADD COLUMN "sourceTaskId" TEXT, ADD COLUMN "noticeDueAt" TIMESTAMP(3);
CREATE INDEX "recurring_batch_items_noticeDueAt_idx" ON "recurring_batch_items"("noticeDueAt");
