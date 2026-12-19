-- Checks the existing rows against the RESTRICT foreign key added NOT VALID by audit_trail_base.
-- VALIDATE takes SHARE UPDATE EXCLUSIVE: reads and writes on tasks keep going meanwhile.
ALTER TABLE "tasks" VALIDATE CONSTRAINT "tasks_columnId_fkey";
