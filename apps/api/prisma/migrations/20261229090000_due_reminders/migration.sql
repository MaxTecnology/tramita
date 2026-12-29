-- Reminder the day before: unpaid guides and documents the client still has to send.
-- The new enum values are only added here, never used: Postgres refuses the use in the same transaction
ALTER TYPE "NotificationEvent" ADD VALUE 'DUE_REMINDER';
ALTER TYPE "InAppType" ADD VALUE 'DUE_REMINDER';

ALTER TABLE "notification_configs" ADD COLUMN "dueReminder" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE "client_due_reminders" (
    "clientId" TEXT NOT NULL,
    "dueDate" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_due_reminders_pkey" PRIMARY KEY ("clientId","dueDate")
);

CREATE INDEX "client_due_reminders_dueDate_idx" ON "client_due_reminders"("dueDate");

ALTER TABLE "client_due_reminders" ADD CONSTRAINT "client_due_reminders_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;
