import { UnrecoverableError } from 'bullmq'
import { logger } from '@/lib/logger'

const DAY_SECONDS = 24 * 60 * 60

// Done jobs leave Redis after a day, failed ones after a week (time to look at them). Without this,
// BullMQ keeps every job — with names and comment texts in the payload — and Redis only grows; the
// same Redis answers every authenticated request.
export const JOB_RETENTION = {
  removeOnComplete: { age: DAY_SECONDS },
  removeOnFail: { age: 7 * DAY_SECONDS },
}

interface CleanableQueue {
  name: string
  clean(grace: number, limit: number, type: 'completed' | 'failed'): Promise<string[]>
}

// Batches of CLEAN_BATCH (each one a Lua script on the Redis that also serves logins), until a batch comes
// back short: an old backlog past one batch would otherwise stay forever
const CLEAN_BATCH = 10_000

async function cleanAll(queue: CleanableQueue, grace: number, type: 'completed' | 'failed'): Promise<number> {
  let total = 0
  for (;;) {
    const removed = await queue.clean(grace, CLEAN_BATCH, type)
    total += removed.length
    if (removed.length < CLEAN_BATCH) return total
  }
}

// Jobs kept before JOB_RETENTION existed never expire on their own: dropped once, at worker start.
// A Redis problem here is logged, never stops the worker.
export async function cleanFinishedJobs(queues: CleanableQueue[]): Promise<void> {
  for (const queue of queues) {
    try {
      const done = await cleanAll(queue, JOB_RETENTION.removeOnComplete.age * 1000, 'completed')
      const failed = await cleanAll(queue, JOB_RETENTION.removeOnFail.age * 1000, 'failed')
      if (done + failed > 0) logger.info({ queue: queue.name, done, failed }, 'old queue jobs removed')
    } catch (err) {
      logger.warn({ queue: queue.name, error: err instanceof Error ? err.name : 'unknown' }, 'could not clean old queue jobs')
    }
  }
}

interface FailedJobInfo { id?: string; name: string; attemptsMade: number; opts: { attempts?: number } }

interface WorkerEvents {
  on(event: 'error', listener: (err: Error) => void): unknown
  on(event: 'failed', listener: (job: FailedJobInfo | undefined, err: Error) => void): unknown
}

interface AttemptInfo { attemptsMade: number; opts: { attempts?: number } }

// BullMQ will not try again: attempts used up, or an unrecoverable failure (a job that stalled more
// than allowed fails this way, with attempts left)
export function isFinalFailure(job: AttemptInfo | undefined, err: Error): boolean {
  if (!job) return false
  if (err instanceof UnrecoverableError || err.name === 'UnrecoverableError') return true
  return job.attemptsMade >= (job.opts.attempts ?? 1)
}

// An 'error' event with no listener crashes Node; a job out of attempts would vanish silently
export function observeWorker<W extends WorkerEvents>(worker: W, name: string): W {
  worker.on('error', (err) => {
    logger.error({ worker: name, error: err.name }, 'queue worker error')
  })
  worker.on('failed', (job, err) => {
    if (!job || !isFinalFailure(job, err)) return
    logger.error({ worker: name, jobId: job.id, job: job.name, attempts: job.attemptsMade, error: err.name }, 'queue job failed')
  })
  return worker
}
