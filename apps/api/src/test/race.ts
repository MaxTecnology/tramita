import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'

// Runs `after` right after the first prisma.task.findFirst returns: simulates someone else changing the
// task between a service's unlocked read and its lock. Returns the restore function (call it in finally).
export function afterFirstTaskFindFirst(after: () => Promise<unknown>): () => void {
  const delegate = prisma.task
  const original = delegate.findFirst
  const real = original.bind(delegate)
  let first = true
  function wrapped<T extends Prisma.TaskFindFirstArgs>(args?: Prisma.SelectSubset<T, Prisma.TaskFindFirstArgs>) {
    if (!first) return real(args)
    first = false
    return real(args).then(async (found) => {
      await after()
      return found
    }) as ReturnType<typeof real<T>>
  }
  delegate.findFirst = wrapped
  return () => { delegate.findFirst = original }
}
