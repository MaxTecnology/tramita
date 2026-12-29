-- Alone in its migration: Postgres does not let a new enum value be used in the transaction that adds it.
-- One message for the recurring tasks of a client finished in a row (each was a message of its own)
ALTER TYPE "NotificationEvent" ADD VALUE 'RECURRING_TASKS_COMPLETED';
