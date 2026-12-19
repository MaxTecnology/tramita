import { Queue, Worker } from 'bullmq'
import { bullmqRedis } from '@/lib/redis'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'
import { JOB_RETENTION, observeWorker } from '@/lib/queue-hygiene'

// The audit trail is partitioned by month. Keep this month and the next 3 created, so an event never lands
// in audit.events_default (a month with rows there can no longer get its own partition).
const MONTHS_AHEAD = 3

// stranded: events that fell into audit.events_default (a month that had no partition when they were
// written). They are safe and still chained, but that month can never get its partition: see docs/OPERACAO.md.
export async function ensureAuditPartitions(
  db: Prisma.TransactionClient = prisma,
): Promise<{ created: number; stranded: number }> {
  const [{ created }] = await db.$queryRaw<{ created: number }[]>`SELECT audit.ensure_partitions(${MONTHS_AHEAD}::int) AS created`
  const [{ stranded }] = await db.$queryRaw<{ stranded: number }[]>`SELECT count(*)::int AS stranded FROM audit.events_default`
  return { created, stranded }
}

export async function runAuditPartitions(db: Prisma.TransactionClient = prisma): Promise<void> {
  const { created, stranded } = await ensureAuditPartitions(db)
  logger.info({ created }, 'audit partitions ensured')
  if (stranded > 0) logger.error({ stranded }, 'audit events stranded in events_default')
}

export async function startAuditPartitionsCronWorker() {
  // Also on start: a worker that was down on the 1st doesn't leave the month without a partition.
  try {
    await runAuditPartitions()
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
    await runAuditPartitions()
  }, { connection: bullmqRedis }), 'audit-partitions-cron')
}
