import { logger } from '@/lib/logger'

// On SIGTERM (deploy, restart): close everything at once, but never past `timeoutMs` — Docker kills the
// process after its grace period anyway, and a half-finished close is better logged than silent
export type CloseOutcome = 'done' | 'expired'

export async function closeWithin(closers: Array<() => Promise<unknown>>, timeoutMs: number): Promise<CloseOutcome> {
  const all = Promise.allSettled(closers.map((close) => close())).then((results) => {
    for (const r of results) {
      if (r.status === 'rejected') logger.error({ error: r.reason instanceof Error ? r.reason.name : 'unknown' }, 'shutdown step failed')
    }
  })
  let timer: NodeJS.Timeout | undefined
  const expired = new Promise<'expired'>((resolve) => {
    timer = setTimeout(() => resolve('expired'), timeoutMs)
  })
  const outcome = await Promise.race([all.then(() => 'done' as const), expired])
  clearTimeout(timer)
  if (outcome === 'expired') logger.warn({ timeoutMs }, 'shutdown did not finish in time')
  return outcome
}

// Runs `shutdown` once on SIGTERM/SIGINT, then exits: 0 when everything closed, 1 when it ran out of
// time or threw. The handlers stay registered so a second signal (Ctrl+C twice, Docker resending)
// is ignored instead of killing the drain halfway.
export function onShutdownSignal(shutdown: () => Promise<CloseOutcome>): void {
  let stopping = false
  const handle = (signal: NodeJS.Signals) => {
    if (stopping) {
      logger.info({ signal }, 'already shutting down')
      return
    }
    stopping = true
    logger.info({ signal }, 'shutting down')
    shutdown()
      .then((outcome) => (outcome === 'done' ? 0 : 1), (err: unknown) => {
        logger.error({ error: err instanceof Error ? err.name : 'unknown' }, 'shutdown failed')
        return 1
      })
      .then((code) => logger.flush(() => process.exit(code)))
  }
  process.on('SIGTERM', handle)
  process.on('SIGINT', handle)
}

// Both phases must close in time for a clean exit
export const bothDone = (a: CloseOutcome, b: CloseOutcome): CloseOutcome => (a === 'done' && b === 'done' ? 'done' : 'expired')
