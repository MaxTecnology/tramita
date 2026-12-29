import { Queue } from 'bullmq'
import { queueRedis } from '@/lib/redis'
import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'
import type { Prisma } from '@prisma/client'
import type { TextChannel } from '@/lib/default-templates'
import type { ClientEvent } from '@/lib/push-text'

export interface NotificationJob {
  event: string
  organizationId: string
  recipientType?: 'CLIENT' | 'USER'
  clientId?: string
  userId?: string
  taskId?: string
  // One message about several tasks (RECURRING_TASKS_CREATED); what each person sees is decided when sending
  taskIds?: string[]
  requestId?: string
  metadata: Record<string, string | undefined>
  channels?: TextChannel[]  // quando presente, restringe os canais além do que a organização já habilita (interseção, nunca força um canal que a org desligou)
  // quando presente, ignora o toggle global do evento (config.taskMoved etc) e envia exatamente
  // nesses canais — usado por Column.notifyClient (Template de OS) pra notificar o cliente numa
  // fase específica mesmo com o aviso genérico de "Tarefa movida" desligado na organização.
  forceChannels?: TextChannel[]
  // CLIENT_PUSH only: the notice of the bell that goes to the phones of this person
  push?: { event: ClientEvent; clientUserId: string; notificationId: string; link: string }
}

// The bell on the phone. A notice of its own: the e-mail about the same thing neither waits for it nor is held by it
export const CLIENT_PUSH = 'CLIENT_PUSH'

// Says "send this notice": the notice itself is in the database (pending_notices), so losing Redis loses
// nothing.
export const NOTICE_QUEUE = 'notice-queue'
export const noticeQueue = new Queue<{ noticeId: string }>(NOTICE_QUEUE, { connection: queueRedis })

// A line of its own: with Expo slow, the e-mails do not wait for the phones
export const PUSH_QUEUE = 'push-queue'
export const pushQueue = new Queue<{ noticeId: string }>(PUSH_QUEUE, { connection: queueRedis })

// One job per notice at a time (same id: BullMQ ignores the second). Attempts are counted in the database.
export async function queueNotice(noticeId: string, delay = 0, queue = noticeQueue): Promise<void> {
  await queue.add('notice', { noticeId }, { jobId: `notice-${noticeId}`, removeOnComplete: true, removeOnFail: true, ...(delay > 0 && { delay }) })
}

const errorName = (err: unknown) => (err instanceof Error ? err.name : 'unknown')

// The notice itself, for who writes it together with what triggered it; queueNotice goes after the commit.
// sendAfter: the worker's search finds it when the time comes
export async function saveNotice(db: Prisma.TransactionClient, job: NotificationJob, sendAfter?: Date): Promise<string> {
  // Through JSON: absent fields are left out, as the queue did
  const payload = JSON.parse(JSON.stringify(job)) as Prisma.InputJsonObject
  const now = new Date()
  const { id } = await db.pendingNotice.create({
    data: { organizationId: job.organizationId, payload, createdAt: now, nextAttemptAt: sendAfter && sendAfter > now ? sendAfter : now },
    select: { id: true },
  })
  return id
}

// The client's bell for the recurring tasks told together. A notice of its own, with the hour of the message:
// neither waits for the other, and a message tried again does not ring twice
export const RECURRING_BELL = 'RECURRING_TASKS_BELL'

export async function saveRecurringNotice(
  db: Prisma.TransactionClient, job: { event: 'RECURRING_TASKS_CREATED' | 'RECURRING_TASKS_ADJUSTED'; organizationId: string; clientId: string; taskIds: string[] }, sendAfter?: Date,
): Promise<string[]> {
  return [
    await saveNotice(db, { ...job, metadata: {} }, sendAfter),
    await saveNotice(db, { ...job, event: RECURRING_BELL, metadata: { adjusted: job.event === 'RECURRING_TASKS_ADJUSTED' ? 'true' : undefined } }, sendAfter),
  ]
}

// One more document asked for in a task that already waited for the client. Several asked for in a row are told
// together: the notice waits a little, and what is still missing is read when it goes out. Message and bell apart,
// like the recurring tasks
export const DOCUMENTS_BELL = 'TASK_DOCUMENTS_BELL'
const TOGETHER_MS = 5 * 60_000

const moreDocumentsWaiting = ({ organizationId, taskId }: { organizationId: string; taskId: string }, event: string): Prisma.PendingNoticeWhereInput => ({
  organizationId, attempts: 0, nextAttemptAt: { gt: new Date() },
  AND: [
    { payload: { path: ['event'], equals: event } }, { payload: { path: ['taskId'], equals: taskId } },
    { payload: { path: ['metadata', 'onlyIfMissing'], equals: 'true' } },
  ],
})

// The client was just told of everything still missing: what was waiting would only repeat it. Message and bell each
// drop their own, after they went: one never cancels the other
export async function dropMoreDocumentsNotice(event: 'TASK_BLOCKED' | typeof DOCUMENTS_BELL, job: { organizationId: string; taskId: string }): Promise<void> {
  try {
    await prisma.pendingNotice.deleteMany({ where: moreDocumentsWaiting(job, event) })
  } catch (err) {
    logger.warn({ organizationId: job.organizationId, taskId: job.taskId, error: errorName(err) }, 'notice of more documents not dropped; it may repeat')
  }
}

export async function saveMoreDocumentsNotice(job: { organizationId: string; clientId: string; taskId: string }): Promise<void> {
  try {
    await prisma.$transaction(async (tx) => {
      // Two documents asked for at the same instant
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('more-documents'), hashtext(${job.taskId}))`
      for (const event of ['TASK_BLOCKED', DOCUMENTS_BELL]) {
        // Not yet taken by a worker: it will tell this one too
        const waiting = await tx.pendingNotice.count({ where: moreDocumentsWaiting(job, event) })
        if (waiting === 0) await saveNotice(tx, { ...job, event, metadata: { onlyIfMissing: 'true' } }, new Date(Date.now() + TOGETHER_MS))
      }
    })
  } catch (err) {
    logger.error({ organizationId: job.organizationId, taskId: job.taskId, error: errorName(err) }, 'notice of more documents not saved')
  }
}

// The recurring tasks of a client, finished one after the other: told together, a few minutes after the last one, but
// never later than half an hour after the first. What is still finished is read when it goes out
export const COMPLETED_BELL = 'RECURRING_COMPLETED_BELL'
const TOGETHER_MAX_MS = 30 * 60_000

export async function saveRecurringCompletedNotice({ organizationId, clientId, taskId }: { organizationId: string; clientId: string; taskId: string }): Promise<void> {
  try {
    await prisma.$transaction(async (tx) => {
      // Two tasks of the client finished at the same instant
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('recurring-completed'), hashtext(${clientId}))`
      for (const event of ['RECURRING_TASKS_COMPLETED', COMPLETED_BELL]) {
        const now = Date.now()
        // Not yet taken by a worker, which is asked again when writing: it may be taken right now
        const open: Prisma.PendingNoticeWhereInput = {
          organizationId, attempts: 0, nextAttemptAt: { gt: new Date(now) },
          AND: [{ payload: { path: ['event'], equals: event } }, { payload: { path: ['clientId'], equals: clientId } }],
        }
        const waiting = await tx.pendingNotice.findFirst({ where: open, select: { id: true, payload: true, createdAt: true } })
        const { taskIds = [] } = (waiting?.payload ?? {}) as { taskIds?: string[] }
        const job: NotificationJob = { event, organizationId, clientId, taskIds: [...new Set([...taskIds, taskId])], metadata: {} }
        const joined = waiting && (await tx.pendingNotice.updateMany({
          where: { ...open, id: waiting.id },
          data: {
            payload: JSON.parse(JSON.stringify(job)) as Prisma.InputJsonObject,
            nextAttemptAt: new Date(Math.min(now + TOGETHER_MS, waiting.createdAt.getTime() + TOGETHER_MAX_MS)),
          },
        })).count > 0
        if (!joined) await saveNotice(tx, { ...job, taskIds: [taskId] }, new Date(now + TOGETHER_MS))
      }
    })
  } catch (err) {
    logger.error({ organizationId, clientId, taskId, error: errorName(err) }, 'notice of finished recurring tasks not saved')
  }
}

// The bell of the reminder of the day before (DUE_REMINDER is its e-mail): neither waits for the other
export const DUE_BELL = 'DUE_REMINDER_BELL'

// Called after what triggered the notice was saved: a problem here is logged, never turns a saved action into
// an error for the person. With Redis down the notice waits in the database for the worker's next search.
export async function enqueueNotification(job: NotificationJob): Promise<void> {
  let noticeId: string
  try {
    noticeId = await saveNotice(prisma, job)
  } catch (err) {
    logger.error({ event: job.event, organizationId: job.organizationId, taskId: job.taskId, error: errorName(err) }, 'notification not saved')
    return
  }
  await queueSaved(noticeId, job)
}

// After the commit of who wrote the notice together with something else
export async function queueSaved(noticeId: string, { event, organizationId }: Pick<NotificationJob, 'event' | 'organizationId'>): Promise<void> {
  await queueNotice(noticeId).catch((err: unknown) => {
    logger.warn({ noticeId, event, organizationId, error: errorName(err) }, 'notification not queued now; the worker will find it')
  })
}
