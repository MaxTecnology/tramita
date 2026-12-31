import type { Task } from '@/types'

// An OS waiting for another one has no status of its own until it is released (the panel shows
// "aguardando ..." instead of the status select)
export function waitsForAnotherOS(task: Pick<Task, 'status' | 'osModelId' | 'releasedAt'>): boolean {
  return !!task.osModelId && !task.releasedAt && task.status !== 'DONE' && task.status !== 'DISREGARDED'
}
