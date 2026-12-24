import { Queue, Worker } from 'bullmq'
import { bullmqRedis, queueRedis } from '@/lib/redis'
import { logger } from '@/lib/logger'
import { prisma } from '@/lib/prisma'
import { observeWorker } from '@/lib/queue-hygiene'
import { startTicker } from '@/lib/ticker'
import { processOfficeSlice } from './batches.processor'
import { noticeAbandoned } from './recurring-notices'

// The queue only says "go on with this office": the batches are in the database, so losing Redis loses nothing
const QUEUE = 'recurring-batches-queue'
export const recurringBatchesQueue = new Queue<{ organizationId: string }>(QUEUE, { connection: queueRedis })

// Offices creating at the same time
const CONCURRENCY = 3
const TICK_MS = 60_000

// One job per office at a time (same id: BullMQ ignores the second one). No ":" allowed in the id
export async function enqueueOffice(organizationId: string): Promise<void> {
  await recurringBatchesQueue.add('slice', { organizationId }, { jobId: `recurring-batches-${organizationId}`, removeOnComplete: true, removeOnFail: true })
}

// Not to wait for the next tick; if it fails, the tick picks the office up
export async function enqueueOfficeSafely(organizationId: string): Promise<void> {
  await enqueueOffice(organizationId).catch((err: unknown) => {
    logger.warn({ organizationId, error: err instanceof Error ? err.name : 'unknown' }, 'recurring batch not queued now; the next tick will')
  })
}

export async function enqueueOpenBatches(): Promise<number> {
  const offices = await prisma.recurringBatch.findMany({ where: { status: 'RUNNING' }, distinct: ['organizationId'], select: { organizationId: true } })
  for (const { organizationId } of offices) await enqueueOffice(organizationId)
  return offices.length
}

const stopping = new AbortController()
// First step of a shutdown: a slice lasts longer than the time a deploy gives the worker to finish
export const stopRecurringBatches = () => stopping.abort()

export function startRecurringBatchesWorker() {
  const worker = new Worker<{ organizationId: string }, boolean>(QUEUE, (job) => processOfficeSlice(job.data.organizationId, { signal: stopping.signal }), {
    connection: bullmqRedis, concurrency: CONCURRENCY,
  })
  // Goes on right away, behind the other offices already waiting
  worker.on('completed', (job, more) => {
    if (more && !stopping.signal.aborted) void enqueueOfficeSafely(job.data.organizationId)
  })
  return observeWorker(worker, QUEUE)
}

export const startRecurringBatchesTicker = () => startTicker(TICK_MS, async () => {
  await enqueueOpenBatches()
  await noticeAbandoned()
}, 'open recurring batches not checked; next try in a minute')
