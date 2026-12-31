import './load-env'

import { sealSavedTokens } from '@/workers/seal-tokens'
import { startNoticesTicker, startNoticesWorker, startPushWorker } from '@/workers/notices.worker'
import { startPushReceiptsTicker } from '@/workers/push-delivery'
import { startSlaDigestCronWorker } from '@/workers/sla-digest.cron'
import { startDueRemindersCronWorker } from '@/workers/due-reminders.cron'
import { startRecurringTasksCronWorker } from '@/workers/recurring-tasks.cron'
import { startDocumentReaderWorker } from '@/workers/document-reader.worker'
import { startDocumentReaderPurgeCronWorker } from '@/workers/document-reader-purge.cron'
import { startInboxPurgeCronWorker } from '@/workers/inbox-purge.cron'
import { startPasswordLinksPurgeCronWorker } from '@/workers/password-links-purge.cron'
import { startClientImportsPurgeCronWorker } from '@/workers/client-imports-purge.cron'
import { startAuditPartitionsCronWorker } from '@/workers/audit-partitions.cron'
import { startPasswordResetWorker } from '@/modules/password-links/password-reset.queue'
import { startPlanChangeWorker } from '@/modules/organizations/plan-change.queue'
import { startClientImportWorker } from '@/modules/client-imports/client-import.queue'
import { startInviteRunsTicker, startInviteRunsWorker, stopInviteRuns } from '@/modules/client-users/pending-invites.queue'
import { startRecurringBatchesTicker, startRecurringBatchesWorker, stopRecurringBatches } from '@/modules/recurring-templates/batches.queue'
import { startInviteRenewalWorker } from '@/modules/password-links/invite-renewal.queue'
import { logger } from '@/lib/logger'
import { cleanFinishedJobs } from '@/lib/queue-hygiene'
import { recordWorkerHeartbeat } from '@/lib/readiness'
import { bothDone, closeWithin, onShutdownSignal } from '@/lib/shutdown'
import { bullmqRedis, queueRedis, redis } from '@/lib/redis'
import { prisma } from '@/lib/prisma'
import { assertEnv } from '@/lib/env-check'
import { documentReaderQueue } from '@/lib/document-reader-queue'

const HEARTBEAT_INTERVAL_MS = 30_000

async function main() {
  assertEnv('worker')
  // Jobs kept before the retention existed (they never expire on their own)
  await cleanFinishedJobs([documentReaderQueue])
  await sealSavedTokens()
  const workers = [
    startNoticesWorker(),
    startPushWorker(),
    startNoticesTicker(),
    startPushReceiptsTicker(),
    startPasswordResetWorker(),
    startPlanChangeWorker(),
    await startSlaDigestCronWorker(),
    await startRecurringTasksCronWorker(),
    await startDueRemindersCronWorker(),
    startDocumentReaderWorker(),
    startClientImportWorker(),
    startInviteRunsWorker(),
    startInviteRenewalWorker(),
    startInviteRunsTicker(),
    startRecurringBatchesWorker(),
    startRecurringBatchesTicker(),
    await startDocumentReaderPurgeCronWorker(),
    await startInboxPurgeCronWorker(),
    await startPasswordLinksPurgeCronWorker(),
    await startClientImportsPurgeCronWorker(),
    await startAuditPartitionsCronWorker(),
  ]

  const beat = () => recordWorkerHeartbeat(redis).catch((err: unknown) => {
    logger.warn({ error: err instanceof Error ? err.name : 'unknown' }, 'worker heartbeat not recorded')
  })
  await beat()
  const heartbeat = setInterval(beat, HEARTBEAT_INTERVAL_MS)

  // Deploy/restart: stop taking jobs and let the running ones finish (compose gives 30 s)
  onShutdownSignal(async () => {
    clearInterval(heartbeat)
    stopInviteRuns()
    stopRecurringBatches()
    const jobs = await closeWithin(workers.map((w) => () => w.close()), 25_000)
    const connections = await closeWithin([() => queueRedis.quit(), () => bullmqRedis.quit(), () => redis.quit(), () => prisma.$disconnect()], 3_000)
    return bothDone(jobs, connections)
  })

  logger.info({
    workers: ['notices', 'push', 'password-reset', 'plan-change', 'document-reader', 'client-import', 'portal-invite-runs', 'recurring-batches', 'invite-renewal'],
    crons: ['sla-digest', 'recurring-tasks', 'due-reminders', 'document-reader-purge', 'inbox-purge', 'password-links-purge', 'client-imports-purge', 'audit-partitions', 'portal-invite-runs', 'pending-notices', 'push-receipts', 'recurring-batches'],
  }, 'worker started')
}

main().catch((err) => {
  logger.fatal({ err }, 'worker failed to start')
  // Let pino write the line before leaving
  logger.flush(() => process.exit(1))
})
