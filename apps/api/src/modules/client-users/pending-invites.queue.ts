import { Queue, Worker } from 'bullmq'
import { bullmqRedis, queueRedis } from '@/lib/redis'
import { logger } from '@/lib/logger'
import { prisma } from '@/lib/prisma'
import { observeWorker } from '@/lib/queue-hygiene'
import { processRunSlice } from './invite-runs.processor'
import { startOrExtendRun } from './invite-runs.service'

// The queue only says "go on with this run": the run itself is in the database, so losing Redis loses
// nothing. Its name is new on purpose: during a deploy the previous worker still listens to
// client-invites-queue and would read a job without organizationId as "every office".
export const inviteRunsQueue = new Queue<{ runId: string }>('portal-invite-runs-queue', { connection: queueRedis })

// Offices sending at the same time; each job lasts under a minute
const CONCURRENCY = 10
const TICK_MS = 60_000

// One job per run at a time (same id: BullMQ ignores the second one). No ":" allowed in the id.
export const inviteRunJobId = (runId: string) => `invite-run-${runId}`

export async function enqueueRunSlice(runId: string): Promise<void> {
  await inviteRunsQueue.add('slice', { runId }, { jobId: inviteRunJobId(runId), removeOnComplete: true, removeOnFail: true })
}

// Right after a click, not to wait for the next tick; if it fails, the tick picks the run up
export async function enqueueRunSliceSafely(runId: string): Promise<void> {
  await enqueueRunSlice(runId).catch((err: unknown) => {
    logger.warn({ runId, error: err instanceof Error ? err.name : 'unknown' }, 'invite run not queued now; the next tick will')
  })
}

export async function enqueueOpenRuns(): Promise<number> {
  const runs = await prisma.portalInviteRun.findMany({ where: { status: 'RUNNING' }, select: { id: true } })
  for (const run of runs) await enqueueRunSlice(run.id)
  return runs.length
}

const stopping = new AbortController()
// First step of a shutdown: a slice lasts longer than the time a deploy gives the worker to finish
export const stopInviteRuns = () => stopping.abort()

export function startInviteRunsWorker() {
  return observeWorker(new Worker<{ runId: string }>('portal-invite-runs-queue', async (job) => {
    const sent = await processRunSlice(job.data.runId, { signal: stopping.signal })
    if (sent > 0) logger.info({ runId: job.data.runId, sent }, 'portal invites sent')
    return sent
  }, { connection: bullmqRedis, concurrency: CONCURRENCY }), 'portal-invite-runs-queue')
}

// A plain timer, not a BullMQ repeatable: those live in Redis, and one that restarts empty would stop the
// runs until the next deploy. With two workers up, the job id keeps one slice per run.
export function startInviteRunsTicker(everyMs = TICK_MS): { close: () => Promise<void> } {
  const tick = () => enqueueOpenRuns().catch((err: unknown) => {
    logger.error({ error: err instanceof Error ? err.name : 'unknown' }, 'open invite runs not queued; next try in a minute')
  })
  void tick()
  const timer = setInterval(tick, everyMs)
  return { close: async () => clearInterval(timer) }
}

// TODO: remove after the 2026-12 deploy. A batch asked to the previous version and still queued becomes a run.
export async function adoptLegacyBatch(data: { organizationId?: string; importId?: string }): Promise<void> {
  if (!data.organizationId) return
  await startOrExtendRun(data.organizationId, null, data.importId ? { importId: data.importId } : {})
}

export function startLegacyInvitesWorker() {
  return observeWorker(new Worker<{ organizationId?: string; importId?: string }>('client-invites-queue', (job) => adoptLegacyBatch(job.data), { connection: bullmqRedis }), 'client-invites-queue')
}
