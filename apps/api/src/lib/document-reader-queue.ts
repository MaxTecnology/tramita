import { Queue } from 'bullmq'
import { queueRedis } from '@/lib/redis'
import { JOB_RETENTION } from '@/lib/queue-hygiene'

export const documentReaderQueue = new Queue('document-reader-queue', { connection: queueRedis })

export async function enqueueDocumentReader(receivedDocumentId: string): Promise<void> {
  await documentReaderQueue.add('processar', { receivedDocumentId }, {
    attempts: 3,
    backoff: { type: 'exponential', delay: 2000 },
    ...JOB_RETENTION,
  })
}
