import { Lock } from 'lucide-react'
import type { Task } from '@/types'

// A disregarded task only leaves its column through the admin (the API answers 403 to the others)
export function lockedForRole(task: Pick<Task, 'status'>, role: string | undefined): boolean {
  return task.status === 'DISREGARDED' && role !== 'ORG_ADMIN'
}

export function LockedBadge() {
  return (
    <span className="mt-1.5 flex w-fit items-center gap-1 rounded-full bg-neutral-bg px-2 py-0.5 text-xs font-medium text-muted-foreground">
      <Lock size={11} aria-hidden />
      Só o administrador reconsidera
    </span>
  )
}
