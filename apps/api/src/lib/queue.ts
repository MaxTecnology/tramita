import { Queue } from 'bullmq'
import { queueRedis } from '@/lib/redis'
import { JOB_RETENTION } from '@/lib/queue-hygiene'
import { logger } from '@/lib/logger'
import type { MessageChannel } from '@prisma/client'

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

export const notificationQueue = new Queue('notification-queue', { connection: queueRedis })

// Called after what triggered the notice was saved: a Redis problem loses the notice (logged), never
// turns a saved action into an error for the person
export async function enqueueNotification(job: NotificationJob): Promise<void> {
  try {
    await notificationQueue.add(job.event, job, {
      attempts: 3,
      backoff: { type: 'exponential', delay: 1000 },
      ...JOB_RETENTION,
    })
  } catch (err) {
    logger.error({ event: job.event, organizationId: job.organizationId, taskId: job.taskId, error: err instanceof Error ? err.name : 'unknown' }, 'notification not queued')
  }
}
