import { Prisma } from '@prisma/client'
import { logger } from '@/lib/logger'

// Postgres deadlock_detected (40P01); Postgres already rolled the transaction back. Inside an interactive
// transaction Prisma 6 surfaces it as an *unknown* request error whose message carries the Postgres code
// (seen in tests); P2034 (its own write-conflict code) and P2010 with meta.code are the documented forms.
export function isDeadlock(err: unknown): boolean {
  if (err instanceof Prisma.PrismaClientUnknownRequestError) return err.message.includes('40P01')
  if (!(err instanceof Prisma.PrismaClientKnownRequestError)) return false
  if (err.code === 'P2034') return true
  return err.code === 'P2010' && err.meta?.code === '40P01'
}

// Runs an interactive transaction again when Postgres aborted it as a deadlock victim (e.g. two cards of
// the same column dragged at once: each locks its own card, then renumbers the other). Only for
// transactions with no side effects outside the database — the rolled-back attempt left nothing behind.
export async function retryOnDeadlock<T>(run: () => Promise<T>, attempts = 3): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run()
    } catch (err) {
      if (attempt >= attempts || !isDeadlock(err)) throw err
      logger.warn({ attempt }, 'transaction retried after deadlock')
      // A few ms apart, so three or more colliding at once don't meet again on the retry
      await new Promise((resolve) => setTimeout(resolve, 10 + Math.floor(Math.random() * 40)))
    }
  }
}
