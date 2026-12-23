import { logger } from '@/lib/logger'

// Runs now and every `everyMs`. A plain timer, not a BullMQ repeatable: those live in Redis, and one that
// restarts empty would stop the work until the next deploy. A failure is logged; the next turn tries again.
export function startTicker(everyMs: number, run: () => Promise<unknown>, failureMessage: string): { close: () => Promise<void> } {
  const tick = () => run().catch((err: unknown) => {
    logger.error({ error: err instanceof Error ? err.name : 'unknown' }, failureMessage)
  })
  void tick()
  const timer = setInterval(tick, everyMs)
  return { close: async () => clearInterval(timer) }
}
