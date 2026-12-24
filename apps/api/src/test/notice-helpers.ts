import { randomUUID } from 'node:crypto'
import type { NotificationJob } from '@/lib/queue'
import { deliverNotification } from '@/workers/notification.worker'

// Delivers a notice as its last attempt, without saving it first: for tests about who receives what.
// Attempts, waits and takeover are in notices.test.ts
export async function deliverNow(data: NotificationJob): Promise<void> {
  await deliverNotification(data, { id: randomUUID(), expired: false, last: true, keepAlive: async () => {} })
}
