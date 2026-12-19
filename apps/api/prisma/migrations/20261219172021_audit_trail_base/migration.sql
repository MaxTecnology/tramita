-- Production has real clients: keep table locks short. If a lock isn't granted in 10s the
-- migration fails cleanly (nothing applied) and the deploy can simply be retried.
SET LOCAL lock_timeout = '10s';

-- Why a task was disregarded or reconsidered.
ALTER TABLE "task_history" ADD COLUMN "reason" TEXT;

-- Task proof checks look up notices by task. Not CONCURRENTLY: Prisma runs the migration in a
-- transaction and notification_logs is still small.
CREATE INDEX "notification_logs_taskId_idx" ON "notification_logs"("taskId");

-- A column can no longer take its tasks with it (CASCADE → RESTRICT). NOT VALID only touches the
-- catalog; the existing rows are checked by the next migration (task_column_fk_validate), which
-- doesn't block writes.
ALTER TABLE "tasks" DROP CONSTRAINT "tasks_columnId_fkey";
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_columnId_fkey" FOREIGN KEY ("columnId") REFERENCES "columns"("id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
