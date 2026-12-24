-- Alone in its migration: Postgres does not let a new enum value be used in the transaction that adds it.
ALTER TYPE "RecurringBatchItemStatus" ADD VALUE 'UPDATED';
ALTER TYPE "RecurringBatchItemStatus" ADD VALUE 'MOVED';
ALTER TYPE "NotificationEvent" ADD VALUE 'RECURRING_TASKS_ADJUSTED';
