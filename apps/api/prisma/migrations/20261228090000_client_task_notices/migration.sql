-- AlterEnum
-- What happens to a task also rings the client's bell (it only went out by e-mail and WhatsApp)
ALTER TYPE "InAppType" ADD VALUE 'TASK_CREATED';
ALTER TYPE "InAppType" ADD VALUE 'TASK_MOVED';
ALTER TYPE "InAppType" ADD VALUE 'TASK_COMPLETED';
ALTER TYPE "InAppType" ADD VALUE 'DOCUMENT_REQUESTED';
