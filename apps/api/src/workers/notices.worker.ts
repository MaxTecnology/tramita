import { Worker } from 'bullmq'
import { z } from 'zod'
import { bullmqRedis } from '@/lib/redis'
import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'
import { NOTICE_QUEUE, queueNotice, type NotificationJob } from '@/lib/queue'
import { UNCONFIRMED } from '@/lib/delivery-error'
import { observeWorker } from '@/lib/queue-hygiene'
import { startTicker } from '@/lib/ticker'
import { deliverNotification } from './notification.worker'

const MINUTE = 60_000
// Waits after each failed attempt; one more attempt than waits
const RETRY_WAITS_MS = [1, 5, 15, 60].map((m) => m * MINUTE)
const MAX_ATTEMPTS = RETRY_WAITS_MS.length + 1
// After a long outage, old news ("task moved" two days ago) is worse than none
const EXPIRES_AFTER_MS = 24 * 60 * MINUTE
// Renewed before each message (15 s at most each): past it, the worker that took the notice is dead
const LOCK_MS = 5 * MINUTE
const TICK_MS = MINUTE
const TICK_BATCH = 500

const channels = z.array(z.enum(['WHATSAPP', 'EMAIL'])).optional()
const payloadSchema: z.ZodType<NotificationJob> = z.object({
  event: z.string(),
  organizationId: z.string(),
  recipientType: z.enum(['CLIENT', 'USER']).optional(),
  clientId: z.string().optional(),
  userId: z.string().optional(),
  taskId: z.string().optional(),
  requestId: z.string().optional(),
  metadata: z.record(z.string().optional()),
  channels,
  forceChannels: channels,
})

const errorName = (err: unknown) => (err instanceof Error ? err.name : 'unknown')
const isFree = (now: Date) => ({ OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }] })

export async function processNotice(id: string): Promise<void> {
  const now = new Date()
  const taken = await prisma.pendingNotice.updateMany({
    where: { id, nextAttemptAt: { lte: now }, ...isFree(now) },
    data: { lockedUntil: new Date(now.getTime() + LOCK_MS), attempts: { increment: 1 } },
  })
  if (taken.count === 0) return
  const notice = await prisma.pendingNotice.findUniqueOrThrow({ where: { id } })
  const expired = now.getTime() - notice.createdAt.getTime() > EXPIRES_AFTER_MS
  const payload = payloadSchema.safeParse(notice.payload)
  if (!payload.success) {
    logger.error({ noticeId: id, organizationId: notice.organizationId, reason: 'unreadable' }, 'notice dropped')
    return finish(id)
  }

  let again: boolean
  try {
    again = await deliverNotification(payload.data, {
      id,
      expired,
      last: notice.attempts >= MAX_ATTEMPTS,
      keepAlive: async () => {
        await prisma.pendingNotice.updateMany({ where: { id }, data: { lockedUntil: new Date(Date.now() + LOCK_MS) } })
      },
    })
  } catch (err) {
    // Not the providers (those never throw here): the database or a bug. Kept until it expires
    logger.error({ noticeId: id, organizationId: notice.organizationId, event: payload.data.event, attempts: notice.attempts, error: errorName(err) }, 'notice not processed')
    if (expired) {
      logger.error({ noticeId: id, organizationId: notice.organizationId, event: payload.data.event, reason: 'expired' }, 'notice dropped')
      return finish(id)
    }
    again = true
  }
  if (!again) return finish(id)
  const wait = RETRY_WAITS_MS[Math.min(notice.attempts, RETRY_WAITS_MS.length) - 1]
  await prisma.pendingNotice.update({ where: { id }, data: { lockedUntil: null, nextAttemptAt: new Date(Date.now() + wait) } })
}

// Whoever was still waiting (a channel turned off or an access removed meanwhile) must not stay pending
async function finish(id: string): Promise<void> {
  await prisma.$transaction([
    // Handed to the provider by a worker that died: it may have arrived, and the history has to say so
    prisma.notificationLog.updateMany({
      where: { noticeId: id, status: 'PENDING', sendingSince: { not: null } },
      data: { status: 'FAILED', error: UNCONFIRMED, sendingSince: null },
    }),
    prisma.notificationLog.updateMany({ where: { noticeId: id, status: 'PENDING' }, data: { status: 'FAILED' } }),
    prisma.pendingNotice.deleteMany({ where: { id } }),
  ])
}

// The database is what counts: this finds what Redis never heard of, lost, or has to be tried again
export async function enqueueDueNotices(): Promise<number> {
  const now = new Date()
  const due = await prisma.pendingNotice.findMany({
    where: { nextAttemptAt: { lte: now }, ...isFree(now) },
    orderBy: { nextAttemptAt: 'asc' },
    take: TICK_BATCH,
    select: { id: true },
  })
  for (const notice of due) await queueNotice(notice.id)
  return due.length
}

export function startNoticesWorker() {
  return observeWorker(new Worker<{ noticeId: string }>(NOTICE_QUEUE, (job) => processNotice(job.data.noticeId), {
    connection: bullmqRedis,
    concurrency: 5,
  }), NOTICE_QUEUE)
}

export const startNoticesTicker = () => startTicker(TICK_MS, enqueueDueNotices, 'pending notices not queued; next try in a minute')
