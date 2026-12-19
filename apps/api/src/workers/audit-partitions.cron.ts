import { Queue, Worker } from 'bullmq'
import { bullmqRedis } from '@/lib/redis'
import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'
import { JOB_RETENTION, observeWorker } from '@/lib/queue-hygiene'

// The audit trail is partitioned by month. Keep this month and the next 3 created, so an event never lands
// in audit.events_default (a month with rows there can no longer get its own partition).
const MONTHS_AHEAD = 3

export async function ensureAuditPartitions(): Promise<number> {
  const rows = await prisma.$queryRaw<{ created: number }[]>`SELECT audit.ensure_partitions(${MONTHS_AHEAD}::int) AS created`
  return rows[0].created
}

export async function startAuditPartitionsCronWorker() {
  // Also on start: a worker that was down on the 1st doesn't leave the month without a partition.
  try {
    logger.info({ created: await ensureAuditPartitions() }, 'audit partitions ensured')
  } catch (error) {
    logger.error({ error }, 'audit partitions not ensured')
  }

  const cronQueue = new Queue('audit-partitions-cron', { connection: bullmqRedis })
  await cronQueue.add('ensure', {}, {
    repeat: { pattern: '0 4 1 * *', tz: 'America/Sao_Paulo' }, // 4h BRT on the 1st of each month
    ...JOB_RETENTION,
    jobId: 'audit-partitions',
  })
  return observeWorker(new Worker('audit-partitions-cron', async () => {
    logger.info({ created: await ensureAuditPartitions() }, 'audit partitions ensured')
  }, { connection: bullmqRedis }), 'audit-partitions-cron')
}
