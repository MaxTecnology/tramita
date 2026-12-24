-- On its own: a new enum value cannot be used in the transaction that adds it.
ALTER TYPE "NotificationEvent" ADD VALUE 'RECURRING_TASKS_CREATED' AFTER 'TASK_CREATED';
