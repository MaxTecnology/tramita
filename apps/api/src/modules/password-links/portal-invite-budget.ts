import { prisma } from '@/lib/prisma'
import { redis } from '@/lib/redis'
import { logger } from '@/lib/logger'
import { brtMidnightInstant, todayInBRT } from '@/lib/date-only'

const COUNTER_TTL_SECONDS = 2 * 24 * 60 * 60

// Most portal invites the batch lets an office reach in one Brasília day, so a big import does not flood
// its WhatsApp number or e-mail reputation. Env INVITE_DAILY_LIMIT; anything but a positive integer → 500
export function inviteDailyLimit(): number {
  const value = Number(process.env.INVITE_DAILY_LIMIT)
  return Number.isInteger(value) && value > 0 ? value : 500
}

const counterKey = (organizationId: string, now: Date) =>
  `portal-invites-sent:${organizationId}:${new Date(todayInBRT(now)).toISOString().slice(0, 10)}`

// One more portal invite went out today. The links alone cannot tell: a resend deletes the earlier one
export async function countPortalInvite(organizationId: string, now = new Date()): Promise<void> {
  const key = counterKey(organizationId, now)
  await redis.multi().set(key, '0', 'EX', COUNTER_TTL_SECONDS, 'NX').incr(key).exec()
}

// Portal invites the batch can still send today. Individual (re)sends count but are never blocked.
// The links delivered today are the floor, in case Redis lost the counter or is down
export async function invitesLeftToday(organizationId: string, now = new Date()): Promise<number> {
  const [counted, links] = await Promise.all([
    redis.get(counterKey(organizationId, now)).catch((err: unknown) => {
      logger.warn({ organizationId, error: err instanceof Error ? err.name : 'unknown' }, 'daily invite counter unavailable: using the links')
      return null
    }),
    prisma.passwordLink.count({
      where: { kind: 'INVITE', deliveredAt: { gte: brtMidnightInstant(now) }, clientUser: { organizationId } },
    }),
  ])
  return Math.max(0, inviteDailyLimit() - Math.max(Number(counted ?? 0), links))
}
