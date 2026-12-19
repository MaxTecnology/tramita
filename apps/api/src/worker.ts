import './load-env'

import { startNotificationWorker } from '@/workers/notification.worker'
import { startSlaDigestCronWorker } from '@/workers/sla-digest.cron'
import { startRecurringTasksCronWorker } from '@/workers/recurring-tasks.cron'
import { startDocumentReaderWorker } from '@/workers/document-reader.worker'
import { startDocumentReaderPurgeCronWorker } from '@/workers/document-reader-purge.cron'
import { startInboxPurgeCronWorker } from '@/workers/inbox-purge.cron'
import { startPasswordLinksPurgeCronWorker } from '@/workers/password-links-purge.cron'
import { startClientImportsPurgeCronWorker } from '@/workers/client-imports-purge.cron'
import { startPasswordResetWorker } from '@/modules/password-links/password-reset.queue'
import { startClientImportWorker } from '@/modules/client-imports/client-import.queue'
import { startPendingInvitesWorker } from '@/modules/client-users/pending-invites.queue'
import { logger } from '@/lib/logger'
import { cleanFinishedJobs } from '@/lib/queue-hygiene'
import { notificationQueue } from '@/lib/queue'
import { documentReaderQueue } from '@/lib/document-reader-queue'

async function main() {
  // Jobs kept before the retention existed (they never expire on their own)
  await cleanFinishedJobs([notificationQueue, documentReaderQueue])
  startNotificationWorker()
  startPasswordResetWorker()
  await startSlaDigestCronWorker()
  await startRecurringTasksCronWorker()
  startDocumentReaderWorker()
  startClientImportWorker()
  startPendingInvitesWorker()
  await startDocumentReaderPurgeCronWorker()
  await startInboxPurgeCronWorker()
  await startPasswordLinksPurgeCronWorker()
  await startClientImportsPurgeCronWorker()
  logger.info({
    workers: ['notification', 'password-reset', 'document-reader', 'client-import', 'client-invites'],
    crons: ['sla-digest', 'recurring-tasks', 'document-reader-purge', 'inbox-purge', 'password-links-purge', 'client-imports-purge'],
  }, 'worker started')
}

main().catch((err) => {
  logger.fatal({ err }, 'worker failed to start')
  // Let pino write the line before leaving
  logger.flush(() => process.exit(1))
})
