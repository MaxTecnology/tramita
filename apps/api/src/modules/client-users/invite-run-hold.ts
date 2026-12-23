import { logger } from '@/lib/logger'
import { redis } from '@/lib/redis'

// So many failures in a row are the provider, not the contacts: the run waits before spending more
// people's attempt of the day. Counted across slices: a provider that hangs only fits one or two in each.
const FAILURES_IN_A_ROW = 3
const HOLD_SECONDS = 30 * 60
const COUNT_TTL_SECONDS = 24 * 60 * 60
const holdKey = (runId: string) => `invite-run-hold:${runId}`
const failuresKey = (runId: string) => `invite-run-failures:${runId}`

// true: the run is now on hold
export async function countFailure(runId: string): Promise<boolean> {
  const res = await redis.multi().set(failuresKey(runId), '0', 'EX', COUNT_TTL_SECONDS, 'NX').incr(failuresKey(runId)).exec()
  if (Number(res?.[1]?.[1] ?? 0) < FAILURES_IN_A_ROW) return false
  await redis.multi().set(holdKey(runId), '1', 'EX', HOLD_SECONDS).del(failuresKey(runId)).exec()
  logger.error({ runId }, 'portal invites failing in a row: run on hold for 30 minutes')
  return true
}

export async function clearFailures(runId: string): Promise<void> {
  await redis.del(failuresKey(runId))
}

export async function onHold(runId: string): Promise<boolean> {
  return (await redis.exists(holdKey(runId))) === 1
}

// For the screen: without Redis it shows no hold instead of failing
export async function heldUntil(runId: string, now: Date): Promise<Date | null> {
  const ms = await redis.pttl(holdKey(runId)).catch(() => 0)
  return ms > 0 ? new Date(now.getTime() + ms) : null
}

// Someone chose to go on: try now
export async function releaseHold(runId: string): Promise<void> {
  await redis.del(holdKey(runId), failuresKey(runId)).catch((err: unknown) => {
    logger.warn({ runId, error: err instanceof Error ? err.name : 'unknown' }, 'invite run hold not released')
  })
}
