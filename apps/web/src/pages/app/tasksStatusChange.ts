import { api } from '@/lib/api'
import { withDelayReason } from '@/components/shared/task-documents/delayReason'
import { withStatusReason } from '@/components/shared/task-proof/taskReason'
import type { Task } from '@/types'

// Status change from the Kanban, with the same rules as the task panel: disregarding and reconsidering
// ask the reason; finishing an OS after its internal deadline asks the delay reason (the API answers 422
// until it comes). false = the person gave up.
export async function changeTaskStatus(taskId: string, from: Task['status'], to: Task['status']): Promise<boolean> {
  const result = await withStatusReason(from, to, (reasonExtra) => to === 'DONE'
    ? withDelayReason((extra) => api.patch(`/tasks/${taskId}`, { status: to, ...reasonExtra, ...extra }).then((r) => r.data))
    : api.patch(`/tasks/${taskId}`, { status: to, ...reasonExtra }).then((r) => r.data))
  return result !== null
}
