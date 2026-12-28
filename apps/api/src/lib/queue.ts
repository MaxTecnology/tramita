import { Queue } from 'bullmq'
import { queueRedis } from '@/lib/redis'
import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'
import type { MessageChannel, Prisma } from '@prisma/client'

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
  channels?: MessageChannel[]  // quando presente, restringe os canais além do que a organização já habilita (interseção, nunca força um canal que a org desligou)
  // quando presente, ignora o toggle global do evento (config.taskMoved etc) e envia exatamente
  // nesses canais — usado por Column.notifyClient (Template de OS) pra notificar o cliente numa
  // fase específica mesmo com o aviso genérico de "Tarefa movida" desligado na organização.
  forceChannels?: MessageChannel[]
}

// Says "send this notice": the notice itself is in the database (pending_notices), so losing Redis loses
// nothing.
export const NOTICE_QUEUE = 'notice-queue'
export const noticeQueue = new Queue<{ noticeId: string }>(NOTICE_QUEUE, { connection: queueRedis })

// One job per notice at a time (same id: BullMQ ignores the second). Attempts are counted in the database.
export async function queueNotice(noticeId: string, delay = 0): Promise<void> {
  await noticeQueue.add('notice', { noticeId }, { jobId: `notice-${noticeId}`, removeOnComplete: true, removeOnFail: true, ...(delay > 0 && { delay }) })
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
  await queueNotice(noticeId).catch((err: unknown) => {
    logger.warn({ noticeId, event: job.event, organizationId: job.organizationId, error: errorName(err) }, 'notification not queued now; the worker will find it')
  })
}
