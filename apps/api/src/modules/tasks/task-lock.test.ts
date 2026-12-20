import { describe, it, expect, vi } from 'vitest'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { lockTask, lockTaskForPristineCheck } from '@/modules/tasks/task-pristine'
import { moveTask } from '@/modules/tasks/tasks.service'
import { logger } from '@/lib/logger'
import {
  createTestBoard, createTestClient, createTestColumn, createTestOrg, createTestPlan, createTestTask, createTestUser,
} from '@/test/helpers'

type Lock = (tx: Prisma.TransactionClient, taskId: string) => Promise<void>

// Holds `lock` on the task inside an open transaction until release() is called.
async function holdLock(lock: Lock, taskId: string) {
  let release!: () => void
  const released = new Promise<void>((resolve) => { release = resolve })
  let locked!: () => void
  const isLocked = new Promise<void>((resolve) => { locked = resolve })
  const done = prisma.$transaction(async (tx) => {
    await lock(tx, taskId)
    locked()
    await released
  }, { timeout: 15_000 })
  await isLocked
  return { release, done }
}

async function setup() {
  const org = await createTestOrg((await createTestPlan()).id)
  const user = await createTestUser(org.id)
  const board = await createTestBoard(org.id, (await createTestClient(org.id)).id)
  const column = await createTestColumn(board.id, { statusEffect: 'OPEN' })
  const task = await createTestTask(column.id, user.id)
  return { user, task }
}

const within = <T>(p: Promise<T>, ms: number) =>
  Promise.race([p.then(() => 'done' as const), new Promise<'waiting'>((r) => setTimeout(() => r('waiting'), ms))])

describe('task locks', () => {
  it('lockTask (move, edit, reconsider) lets a new comment in while the task is locked', async () => {
    const { user, task } = await setup()
    const held = await holdLock(lockTask, task.id)
    try {
      const comment = prisma.comment.create({ data: { content: 'oi', taskId: task.id, authorType: 'USER', userId: user.id } })
      expect(await within(comment, 2000)).toBe('done')
    } finally {
      held.release()
      await held.done
    }
  })

  it('lockTaskForPristineCheck (delete, regenerate, cancel) holds a new comment until the transaction ends', async () => {
    const { user, task } = await setup()
    const held = await holdLock(lockTaskForPristineCheck, task.id)
    const comment = prisma.comment.create({ data: { content: 'oi', taskId: task.id, authorType: 'USER', userId: user.id } })
    try {
      expect(await within(comment, 1000)).toBe('waiting')
    } finally {
      held.release()
      await held.done
    }
    await comment
    expect(await prisma.comment.count({ where: { taskId: task.id } })).toBe(1)
  })

  // Each move locks its own card, then renumbers the whole column — the other card included. Two at once
  // used to deadlock: Postgres aborted one and the person got a 500.
  it('two cards of the same column dragged at the same time both land (deadlock retried)', async () => {
    const org = await createTestOrg((await createTestPlan()).id)
    const user = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const board = await createTestBoard(org.id, (await createTestClient(org.id)).id)
    const column = await createTestColumn(board.id, { statusEffect: 'OPEN' })
    const actor = { id: user.id, type: 'user' as const, role: 'ORG_ADMIN' }
    const warn = vi.spyOn(logger, 'warn')
    for (let round = 0; round < 5; round++) {
      const a = await createTestTask(column.id, user.id, { title: `A${round}` })
      const b = await createTestTask(column.id, user.id, { title: `B${round}` })
      const results = await Promise.allSettled([
        moveTask(a.id, org.id, { columnId: column.id, position: 0 }, actor),
        moveTask(b.id, org.id, { columnId: column.id, position: 0 }, actor),
      ])
      expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled'])
    }
    const positions = (await prisma.task.findMany({ where: { columnId: column.id }, select: { position: true } })).map((t) => t.position)
    expect(positions.sort((x, y) => x - y)).toEqual([...positions.keys()])
    // The collision really happened and was retried (not just a lucky timing)
    expect(warn).toHaveBeenCalledWith({ attempt: 1 }, 'transaction retried after deadlock')
    warn.mockRestore()
  }, 30_000)
})

