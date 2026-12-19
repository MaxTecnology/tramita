import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import * as queue from '@/lib/queue'
import { recalculateTaskStatus } from '@/modules/task-documents/task-documents.service'
import { createTestPlan, createTestOrg, createTestUser, createTestClient, createTestBoard, createTestColumn, createTestTask } from '@/test/helpers'

beforeEach(() => {
  vi.restoreAllMocks()
  vi.spyOn(queue, 'enqueueNotification').mockResolvedValue(undefined)
})

// Runs `after` right after the recalculation's first read of the task (same idea as the client import
// worker tests: swap the delegate method, put it back after)
function afterFirstTaskRead(after: () => Promise<unknown>): () => void {
  const delegate = prisma.task
  const original = delegate.findUniqueOrThrow
  const real = original.bind(delegate)
  let first = true
  function wrapped<T extends Prisma.TaskFindUniqueOrThrowArgs>(args: Prisma.SelectSubset<T, Prisma.TaskFindUniqueOrThrowArgs>) {
    if (!first) return real(args)
    first = false
    return real(args).then(async (found) => {
      await after()
      return found
    }) as ReturnType<typeof real<T>>
  }
  delegate.findUniqueOrThrow = wrapped
  return () => { delegate.findUniqueOrThrow = original }
}

describe('recalculateTaskStatus × desconsiderar ao mesmo tempo', () => {
  it('a task disregarded between the read and the write stays DISREGARDED, with no system history', async () => {
    const org = await createTestOrg((await createTestPlan()).id)
    const user = await createTestUser(org.id)
    const board = await createTestBoard(org.id, (await createTestClient(org.id)).id)
    const column = await createTestColumn(board.id, { statusEffect: 'OPEN' })
    const task = await createTestTask(column.id, user.id)
    // A pending document: the recalculation wants BLOCKED
    await prisma.taskDocumentRequirement.create({ data: { taskId: task.id, name: 'Extrato', position: 0 } })

    // Someone disregards the task right after the recalculation read it as OPEN
    const restore = afterFirstTaskRead(() =>
      prisma.task.updateMany({ where: { id: task.id }, data: { status: 'DISREGARDED' } }))
    try {
      await recalculateTaskStatus(task.id)
    } finally {
      restore()
    }

    expect((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).status).toBe('DISREGARDED')
    expect(await prisma.taskHistory.count({ where: { taskId: task.id, actorType: 'system' } })).toBe(0)
    expect(queue.enqueueNotification).not.toHaveBeenCalled()
  })
})
