-- What the person chose: also create what had been skipped or deleted
ALTER TABLE "recurring_batches" ADD COLUMN "includeSkipped" BOOLEAN NOT NULL DEFAULT false;
-- When the last notice of new recurring tasks of the office leaves, to keep the space between clients
ALTER TABLE "organizations" ADD COLUMN "lastRecurringNoticeAt" TIMESTAMP(3);
