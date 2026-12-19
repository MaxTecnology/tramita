import { logger } from '@/lib/logger'

// On SIGTERM (deploy, restart): close everything at once, but never past `timeoutMs` — Docker kills the
// process after its grace period anyway, and a half-finished close is better logged than silent
export async function closeWithin(closers: Array<() => Promise<unknown>>, timeoutMs: number): Promise<void> {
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
}

// Runs `shutdown` once on SIGTERM/SIGINT, then exits
export function onShutdownSignal(shutdown: () => Promise<void>): void {
  let stopping = false
  const handle = (signal: NodeJS.Signals) => {
    if (stopping) return
    stopping = true
    logger.info({ signal }, 'shutting down')
    shutdown().finally(() => logger.flush(() => process.exit(0)))
  }
  process.once('SIGTERM', handle)
  process.once('SIGINT', handle)
}
