import { Queue, UnrecoverableError, Worker } from 'bullmq'
import { bullmqRedis, queueRedis } from '@/lib/redis'
import { logger } from '@/lib/logger'
import { failClientImport, runClientImport, type ClientImportJob } from './client-import-runner'
import { observeWorker } from '@/lib/queue-hygiene'

// The confirmed import is written by the worker: up to 2,000 clients do not fit in a request, and the
// job survives a restart (rows already created are skipped on the retry)
export const clientImportQueue = new Queue<ClientImportJob>('client-import-queue', { connection: queueRedis })

export const CLIENT_IMPORT_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential' as const, delay: 5_000 },
  removeOnComplete: true,
  removeOnFail: { age: 7 * 24 * 60 * 60 },
}

// jobId = importId: confirming twice can never queue the same import twice
export async function enqueueClientImport(job: ClientImportJob): Promise<void> {
  await clientImportQueue.add('import', job, { ...CLIENT_IMPORT_JOB_OPTIONS, jobId: job.importId })
}

export const processClientImport = runClientImport
export const markImportFailed = failClientImport

interface AttemptInfo { attemptsMade: number; opts: { attempts?: number } }

// BullMQ will not try again: attempts used up, or an unrecoverable failure (a job that stalled more
// than allowed fails this way, with attempts left)
export function isFinalFailure(job: AttemptInfo | undefined, err: Error): boolean {
  if (!job) return false
  if (err instanceof UnrecoverableError || err.name === 'UnrecoverableError') return true
  return job.attemptsMade >= (job.opts.attempts ?? 1)
}

const isLastAttempt = (job: AttemptInfo) => job.attemptsMade + 1 >= (job.opts.attempts ?? 1)

export function startClientImportWorker() {
  return observeWorker(new Worker<ClientImportJob>('client-import-queue', (job) => processClientImport(job.data, { lastAttempt: isLastAttempt(job) }), { connection: bullmqRedis }), 'client-import-queue')
    .on('failed', (job, err) => {
      const final = isFinalFailure(job, err)
      const importId = job?.data.importId
      if (!final || !importId) {
        logger.warn({ importId, attempts: job?.attemptsMade, error: err.name }, 'client import attempt failed')
        return
      }
      logger.error({ importId, attempts: job?.attemptsMade, error: err.name }, 'client import failed')
      markImportFailed(importId).catch((markErr: unknown) => {
        logger.error({ importId, error: markErr instanceof Error ? markErr.name : 'unknown' }, 'could not mark client import as failed')
      })
    })
}
