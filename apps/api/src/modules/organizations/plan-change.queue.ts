import { Queue, Worker } from 'bullmq'
import { bullmqRedis, queueRedis } from '@/lib/redis'
import { isFinalFailure, JOB_RETENTION, observeWorker } from '@/lib/queue-hygiene'
import { finishPlanChange, type PlanChange } from './plan-change.service'

// What follows a change of plan (the charges already issued, the e-mail to AutoHubs) is done by the worker:
// a restart in the middle or a billing that does not answer must not leave a wrong charge that nobody knows of
export const planChangeQueue = new Queue('plan-change-queue', { connection: queueRedis })

// 7 attempts, waiting 1, 2, 4, 8, 16 and 32 minutes between them: about an hour to ride out an outage
export const PLAN_CHANGE_JOB_OPTIONS = { attempts: 7, backoff: { type: 'exponential' as const, delay: 60_000 }, ...JOB_RETENTION }

// Called inside the transaction of the change, before the commit: the job waits for its lock, and does
// nothing if the change was not saved in the end
export async function enqueuePlanChange(change: PlanChange): Promise<void> {
  await planChangeQueue.add('finish', change, { jobId: `plan-change-${change.historyId}`, ...PLAN_CHANGE_JOB_OPTIONS })
}

interface PlanChangeJob { data: PlanChange; attemptsMade: number; opts: { attempts?: number } }

export async function processPlanChangeJob(job: PlanChangeJob): Promise<void> {
  // attemptsMade counts the attempts before this one
  const lastAttempt = isFinalFailure({ attemptsMade: job.attemptsMade + 1, opts: job.opts }, new Error())
  await finishPlanChange(job.data, lastAttempt)
}

export function startPlanChangeWorker() {
  return observeWorker(new Worker<PlanChange>('plan-change-queue', (job) => processPlanChangeJob(job), { connection: bullmqRedis }), 'plan-change-queue')
}
