import { Queue, Worker } from 'bullmq'
import { bullmqRedis, queueRedis } from '@/lib/redis'
import { logger } from '@/lib/logger'
import { AppError } from '@/errors/AppError'
import { inviteDailyLimit, invitesLeftToday } from '@/modules/password-links/portal-invite-budget'
import { countNeverInvited, processPendingInvites, type PendingInvitesJob } from './pending-invites'
import { observeWorker } from '@/lib/queue-hygiene'

export const pendingInvitesQueue = new Queue<PendingInvitesJob>('client-invites-queue', { connection: queueRedis })

export const PENDING_INVITES_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'fixed' as const, delay: 30_000 },
  removeOnComplete: true,
  removeOnFail: { age: 7 * 24 * 60 * 60 },
}

// One batch per office at a time (BullMQ ids cannot contain ":")
export function pendingInvitesJobId(organizationId: string): string {
  return `send-pending-${organizationId}`
}

const RUNNING_STATES = new Set(['active', 'waiting', 'delayed', 'prioritized', 'waiting-children'])

// queued: go out now; waiting: beyond today's limit, sent by a new request tomorrow
export interface PendingInvitesAnswer { queued: number; waiting: number; dailyLimit: number }

export async function requestPendingInvites(organizationId: string, importId?: string): Promise<PendingInvitesAnswer> {
  const total = await countNeverInvited(organizationId, importId)
  const dailyLimit = inviteDailyLimit()
  const queued = total === 0 ? 0 : Math.min(total, await invitesLeftToday(organizationId))
  const answer = { queued, waiting: total - queued, dailyLimit }
  if (queued === 0) return answer

  const jobId = pendingInvitesJobId(organizationId)
  const previous = await pendingInvitesQueue.getJob(jobId)
  if (previous) {
    if (RUNNING_STATES.has(await previous.getState())) throw new AppError(409, 'Os convites já estão sendo enviados. Aguarde terminar.')
    // A finished batch kept by BullMQ (failed ones are) would make add() a silent no-op with the same id
    await previous.remove()
  }
  const job: PendingInvitesJob = importId ? { organizationId, importId } : { organizationId }
  await pendingInvitesQueue.add('send-pending', job, { ...PENDING_INVITES_JOB_OPTIONS, jobId })
  return answer
}

export function startPendingInvitesWorker() {
  return observeWorker(new Worker<PendingInvitesJob>('client-invites-queue', (job) => processPendingInvites(job.data), { connection: bullmqRedis }), 'client-invites-queue')
    .on('completed', (job, sent: number) => {
      logger.info({ organizationId: job.data.organizationId, sent }, 'pending invites sent')
    })
    .on('failed', (job, err) => {
      const final = (job?.attemptsMade ?? 0) >= (job?.opts.attempts ?? 1)
      const log = final ? logger.error.bind(logger) : logger.warn.bind(logger)
      log({ organizationId: job?.data.organizationId, attempts: job?.attemptsMade, final, error: err.name }, 'pending invites batch failed')
    })
}
