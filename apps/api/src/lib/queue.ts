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
export async function queueNotice(noticeId: string): Promise<void> {
  await noticeQueue.add('notice', { noticeId }, { jobId: `notice-${noticeId}`, removeOnComplete: true, removeOnFail: true })
}

const errorName = (err: unknown) => (err instanceof Error ? err.name : 'unknown')

// Called after what triggered the notice was saved: a problem here is logged, never turns a saved action into
// an error for the person. With Redis down the notice waits in the database for the worker's next search.
export async function enqueueNotification(job: NotificationJob): Promise<void> {
  let noticeId: string
  try {
    // Through JSON: absent fields are left out, as the queue did
    const payload = JSON.parse(JSON.stringify(job)) as Prisma.InputJsonObject
    const now = new Date()
    noticeId = (await prisma.pendingNotice.create({
      data: { organizationId: job.organizationId, payload, createdAt: now, nextAttemptAt: now },
      select: { id: true },
    })).id
  } catch (err) {
    logger.error({ event: job.event, organizationId: job.organizationId, taskId: job.taskId, error: errorName(err) }, 'notification not saved')
    return
  }
  await queueNotice(noticeId).catch((err: unknown) => {
    logger.warn({ noticeId, event: job.event, organizationId: job.organizationId, error: errorName(err) }, 'notification not queued now; the worker will find it')
  })
}

// Notices went through this queue until 2026-12-23. Its finished jobs carry names and comment texts, and the
// retention only runs when another job of the same queue ends: without this they would stay in Redis for good.
// TODO: remove once it ran in production (worker.ts calls it)
export async function dropLegacyNotificationQueue(): Promise<void> {
  try {
    const legacy = new Queue('notification-queue', { connection: queueRedis })
    const { waiting, active, delayed, paused, prioritized } = await legacy.getJobCounts('waiting', 'active', 'delayed', 'paused', 'prioritized')
    const left = waiting + active + delayed + paused + prioritized
    if (left > 0) logger.warn({ left }, 'old notification queue kept: it still has jobs')
    else await legacy.obliterate()
  } catch (err) {
    logger.warn({ error: errorName(err) }, 'could not remove the old notification queue')
  }
}
