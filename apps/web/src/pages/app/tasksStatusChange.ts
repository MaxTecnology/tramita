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

// An OS waiting for another one has no status of its own until it is released (the panel shows
// "aguardando ..." instead of the status select)
export function waitsForAnotherOS(task: Pick<Task, 'status' | 'osModelId' | 'releasedAt'>): boolean {
  return !!task.osModelId && !task.releasedAt && task.status !== 'DONE' && task.status !== 'DISREGARDED'
}
