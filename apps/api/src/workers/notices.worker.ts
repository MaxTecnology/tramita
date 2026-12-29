import { Worker } from 'bullmq'
import { z } from 'zod'
import { bullmqRedis } from '@/lib/redis'
import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'
import { NOTICE_QUEUE, PUSH_QUEUE, CLIENT_PUSH, COMPLETED_BELL, DOCUMENTS_BELL, DUE_BELL, RECURRING_BELL, pushQueue, queueNotice, type NotificationJob } from '@/lib/queue'
import { UNCONFIRMED } from '@/lib/delivery-error'
import { NotificationEvent, type Prisma } from '@prisma/client'
import { CLIENT_PUSH_TEXT, type ClientEvent } from '@/lib/push-text'
import { deliverPush } from './push-delivery'
import { ringInApp, saveInApp, type NotifyInput } from '@/modules/inbox/inbox.service'
import { blockedNotice, completedNotices, taskNotices } from '@/modules/inbox/inbox-events'
import { dueNotices } from '@/modules/notifications/due-reminders'
import { observeWorker } from '@/lib/queue-hygiene'
import { startTicker } from '@/lib/ticker'
import { NoticeTakenOverError } from './notice-delivery'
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
const clientEvent = z.nativeEnum(NotificationEvent).refine((e): e is ClientEvent => e in CLIENT_PUSH_TEXT)
const payloadSchema: z.ZodType<NotificationJob, z.ZodTypeDef, unknown> = z.object({
  event: z.string(),
  organizationId: z.string(),
  recipientType: z.enum(['CLIENT', 'USER']).optional(),
  clientId: z.string().optional(),
  userId: z.string().optional(),
  taskId: z.string().optional(),
  taskIds: z.array(z.string()).optional(),
  requestId: z.string().optional(),
  metadata: z.record(z.string().optional()),
  channels,
  forceChannels: channels,
  push: z.object({ event: clientEvent, clientUserId: z.string(), notificationId: z.string(), link: z.string() }).optional(),
})

const NOTHING_MISSING = 'Não enviado: não faltava mais documento'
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
  // Every worker that takes the notice counts one more attempt: with another count, it is no longer ours
  const mine = { id, attempts: notice.attempts }
  const expired = now.getTime() - notice.createdAt.getTime() > EXPIRES_AFTER_MS
  const payload = payloadSchema.safeParse(notice.payload)
  if (!payload.success) {
    logger.error({ noticeId: id, organizationId: notice.organizationId, reason: 'unreadable' }, 'notice dropped')
    return finish(mine)
  }

  let again: boolean
  try {
    const job = payload.data
    if (job.event === RECURRING_BELL) return await ringRecurringTasks(mine, job)
    if (job.event === COMPLETED_BELL) return await ringCompletedTasks(mine, job)
    if (job.event === DUE_BELL) return await ringDue(mine, job)
    if (job.metadata.onlyIfMissing && !(await isMissingDocuments(job))) return await finish(mine, NOTHING_MISSING)
    if (job.event === DOCUMENTS_BELL) return await ringDocuments(mine, job)
    const send = job.event === CLIENT_PUSH ? deliverPush : deliverNotification
    again = await send(job, {
      id,
      expired,
      last: notice.attempts >= MAX_ATTEMPTS,
      keepAlive: async () => {
        const kept = await prisma.pendingNotice.updateMany({ where: mine, data: { lockedUntil: new Date(Date.now() + LOCK_MS) } })
        if (kept.count === 0) throw new NoticeTakenOverError()
      },
    })
  } catch (err) {
    if (err instanceof NoticeTakenOverError) {
      logger.warn({ noticeId: id, organizationId: notice.organizationId }, 'notice taken over by another worker')
      return
    }
    // Not the providers (those never throw here): the database or a bug. Kept until it expires
    logger.error({ noticeId: id, organizationId: notice.organizationId, event: payload.data.event, attempts: notice.attempts, error: errorName(err) }, 'notice not processed')
    if (expired) {
      logger.error({ noticeId: id, organizationId: notice.organizationId, event: payload.data.event, reason: 'expired' }, 'notice dropped')
      return finish(mine)
    }
    again = true
  }
  if (!again) return finish(mine)
  const wait = RETRY_WAITS_MS[Math.min(notice.attempts, RETRY_WAITS_MS.length) - 1]
  await prisma.pendingNotice.updateMany({ where: mine, data: { lockedUntil: null, nextAttemptAt: new Date(Date.now() + wait) } })
}

// Read when it goes out, like the message. After a long outage it still rings: only what is open now is in it
async function ringRecurringTasks(mine: { id: string; attempts: number }, { organizationId, clientId, taskIds, metadata }: NotificationJob): Promise<void> {
  if (!clientId || !taskIds) return finish(mine)
  const notices = await taskNotices(
    { id: { in: taskIds }, column: { board: { organizationId, clientId, client: { isActive: true } } } },
    { actorName: 'Sistema', adjusted: metadata.adjusted === 'true' },
  )
  await ring(mine, notices)
}

async function ringCompletedTasks(mine: { id: string; attempts: number }, { organizationId, clientId, taskIds }: NotificationJob): Promise<void> {
  await ring(mine, clientId && taskIds ? await completedNotices({ organizationId, clientId, taskIds }) : [])
}

async function ringDue(mine: { id: string; attempts: number }, { organizationId, clientId, metadata }: NotificationJob): Promise<void> {
  await ring(mine, clientId && metadata.dueDate ? await dueNotices({ organizationId, clientId, day: metadata.dueDate }) : [])
}

// Asked again when it goes out: the client may have sent everything, or the office closed the task
async function isMissingDocuments({ organizationId, clientId, taskId }: NotificationJob): Promise<boolean> {
  if (!clientId || !taskId) return false
  return (await prisma.task.count({
    where: {
      id: taskId, status: { notIn: ['DONE', 'DISREGARDED'] }, visibleToClient: true, column: { board: { organizationId, clientId, client: { isActive: true } } },
      documentRequirements: { some: { status: { in: ['PENDING', 'REJECTED'] } } },
    },
  })) > 0
}

async function ringDocuments(mine: { id: string; attempts: number }, { taskId }: NotificationJob): Promise<void> {
  const notice = taskId ? await blockedNotice(taskId) : null
  await ring(mine, notice ? [notice] : [])
}

// The rows are written as the notice goes away: never lost, never twice
async function ring(mine: { id: string; attempts: number }, notices: NotifyInput[]): Promise<void> {
  const saved = await prisma.$transaction(async (tx) => {
    if ((await tx.pendingNotice.deleteMany({ where: mine })).count === 0) throw new NoticeTakenOverError()
    const rows = []
    for (const notice of notices) rows.push(...await saveInApp(tx, notice))
    return rows
  })
  await ringInApp(saved)
}

// Whoever was still waiting (a channel turned off or an access removed meanwhile) must not stay pending
async function finish(mine: { id: string; attempts: number }, reason?: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    if ((await tx.pendingNotice.deleteMany({ where: mine })).count === 0) return
    const waiting = { noticeId: mine.id, status: 'PENDING' as const }
    // Handed to the provider by a worker that died: it may have arrived, and the history has to say so
    await tx.notificationLog.updateMany({
      where: { ...waiting, sendingSince: { not: null } },
      data: { status: 'FAILED', error: UNCONFIRMED, sendingSince: null },
    })
    await tx.notificationLog.updateMany({ where: waiting, data: { status: 'FAILED', ...(reason && { error: reason }) } })
  })
}

// The database is what counts: this finds what Redis never heard of, lost, or has to be tried again
export async function enqueueDueNotices(): Promise<number> {
  const now = new Date()
  const push: Prisma.PendingNoticeWhereInput = { payload: { path: ['event'], equals: CLIENT_PUSH } }
  // Apart: hundreds of pushes waiting for Expo do not take the turn of the e-mails
  const find = (which: Prisma.PendingNoticeWhereInput) => prisma.pendingNotice.findMany({
    where: { nextAttemptAt: { lte: now }, ...isFree(now), AND: which },
    orderBy: { nextAttemptAt: 'asc' },
    take: TICK_BATCH,
    select: { id: true },
  })
  const [messages, pushes] = [await find({ NOT: push }), await find(push)]
  for (const { id } of messages) await queueNotice(id)
  for (const { id } of pushes) await queueNotice(id, 0, pushQueue)
  return messages.length + pushes.length
}

const startWorker = (queue: string) => observeWorker(new Worker<{ noticeId: string }>(queue, (job) => processNotice(job.data.noticeId), {
  connection: bullmqRedis,
  concurrency: 5,
}), queue)
export const startNoticesWorker = () => startWorker(NOTICE_QUEUE)
export const startPushWorker = () => startWorker(PUSH_QUEUE)

export const startNoticesTicker = () => startTicker(TICK_MS, enqueueDueNotices, 'pending notices not queued; next try in a minute')
