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

// Jobs kept before JOB_RETENTION existed never expire on their own: dropped once, at worker start.
// A Redis problem here is logged, never stops the worker.
export async function cleanFinishedJobs(queues: CleanableQueue[]): Promise<void> {
  for (const queue of queues) {
    try {
      const done = await queue.clean(JOB_RETENTION.removeOnComplete.age * 1000, 10_000, 'completed')
      const failed = await queue.clean(JOB_RETENTION.removeOnFail.age * 1000, 10_000, 'failed')
      if (done.length + failed.length > 0) logger.info({ queue: queue.name, done: done.length, failed: failed.length }, 'old queue jobs removed')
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

// An 'error' event with no listener crashes Node; a job out of attempts would vanish silently
export function observeWorker<W extends WorkerEvents>(worker: W, name: string): W {
  worker.on('error', (err) => {
    logger.error({ worker: name, error: err.name }, 'queue worker error')
  })
  worker.on('failed', (job, err) => {
    if (!job || job.attemptsMade < (job.opts.attempts ?? 1)) return
    logger.error({ worker: name, jobId: job.id, job: job.name, attempts: job.attemptsMade, error: err.name }, 'queue job failed')
  })
  return worker
}
