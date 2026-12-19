import { Queue, Worker } from 'bullmq'
import { bullmqRedis, queueRedis } from '@/lib/redis'
import { logger } from '@/lib/logger'
import { deliverPasswordReset } from './password-links.service'
import { observeWorker } from '@/lib/queue-hygiene'

// "Forgot my password" is answered at once and sent by the worker: the job lives in Redis, so a restart
// in the middle does not lose the e-mail, and a failed send is tried again
export const passwordResetQueue = new Queue('password-reset-queue', { connection: queueRedis })

// 5 attempts, waiting 30s, 1min, 2min and 4min between them: about 7.5 minutes to ride out a mail
// server that is down for a while (the link lives 60 minutes, so a late e-mail still works)
export const PASSWORD_RESET_JOB_OPTIONS = {
  attempts: 5,
  backoff: { type: 'exponential' as const, delay: 30_000 },
  removeOnComplete: true,
  // A failed job keeps the e-mail only long enough to look into it
  removeOnFail: { age: 2 * 24 * 60 * 60 },
}

export async function enqueuePasswordReset(email: string): Promise<void> {
  await passwordResetQueue.add('reset', { email }, PASSWORD_RESET_JOB_OPTIONS)
}

interface PasswordResetJob { email: string; sent?: string[] }

// The job remembers who already got the e-mail, so a retry (after a partial failure) does not send again
export async function processPasswordResetJob(job: { data: PasswordResetJob; updateData: (data: PasswordResetJob) => Promise<void> }) {
  const sent = [...(job.data.sent ?? [])]
  await deliverPasswordReset(job.data.email, {
    alreadySent: sent,
    onSent: async (id) => {
      sent.push(id)
      await job.updateData({ ...job.data, sent })
    },
  })
}

export function startPasswordResetWorker() {
  return observeWorker(new Worker<PasswordResetJob>('password-reset-queue', (job) => processPasswordResetJob(job), { connection: bullmqRedis }), 'password-reset-queue')
    .on('failed', (job, err) => {
      // No e-mail in the log: the job id is enough to find it. Only the last attempt is an error.
      const final = (job?.attemptsMade ?? 0) >= (job?.opts.attempts ?? 1)
      const log = final ? logger.error.bind(logger) : logger.warn.bind(logger)
      log({ jobId: job?.id, attempts: job?.attemptsMade, final, error: err.name }, 'password reset delivery failed')
    })
}
