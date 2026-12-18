import { Queue, Worker } from 'bullmq'
import { bullmqRedis } from '@/lib/redis'
import { logger } from '@/lib/logger'
import { deliverPasswordReset } from './password-links.service'

// "Forgot my password" is answered at once and sent by the worker: the job lives in Redis, so a restart
// in the middle does not lose the e-mail, and a failed send is tried again
export const passwordResetQueue = new Queue('password-reset-queue', { connection: bullmqRedis })

export async function enqueuePasswordReset(email: string): Promise<void> {
  await passwordResetQueue.add('reset', { email }, {
    attempts: 5,
    backoff: { type: 'exponential', delay: 5000 },
    removeOnComplete: true,
    // A failed job keeps no e-mail around for long
    removeOnFail: { age: 7 * 24 * 60 * 60 },
  })
}

export function startPasswordResetWorker() {
  return new Worker<{ email: string }>('password-reset-queue', async (job) => {
    await deliverPasswordReset(job.data.email)
  }, { connection: bullmqRedis })
    .on('failed', (job, err) => {
      // No e-mail in the log: the job id is enough to find it
      logger.error({ jobId: job?.id, attempts: job?.attemptsMade, error: err.name }, 'password reset delivery failed')
    })
}
