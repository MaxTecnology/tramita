import './load-env'

import { startNotificationWorker } from '@/workers/notification.worker'
import { startSlaDigestCronWorker } from '@/workers/sla-digest.cron'
import { startRecurringTasksCronWorker } from '@/workers/recurring-tasks.cron'
import { startDocumentReaderWorker } from '@/workers/document-reader.worker'
import { startDocumentReaderPurgeCronWorker } from '@/workers/document-reader-purge.cron'
import { startInboxPurgeCronWorker } from '@/workers/inbox-purge.cron'
import { startPasswordLinksPurgeCronWorker } from '@/workers/password-links-purge.cron'
import { startPasswordResetWorker } from '@/modules/password-links/password-reset.queue'

async function main() {
  startNotificationWorker()
  startPasswordResetWorker()
  await startSlaDigestCronWorker()
  await startRecurringTasksCronWorker()
  startDocumentReaderWorker()
  await startDocumentReaderPurgeCronWorker()
  await startInboxPurgeCronWorker()
  await startPasswordLinksPurgeCronWorker()
  console.log('[worker] Notification worker + password reset worker + SLA digest cron + recurring tasks cron + document reader worker + document reader purge cron + inbox purge cron + password links purge cron iniciados')
}

main().catch((err) => {
  console.error('[worker] Fatal:', err)
  process.exit(1)
})
