import { describe, it, expect } from 'vitest'
import { prisma } from '@/lib/prisma'
import {
  createTestPlan,
  createTestOrg,
  createTestUser,
  createTestClient,
  createTestBoard,
  createTestColumn,
  createTestTask,
} from '@/test/helpers'

describe('task ↔ column foreign key', () => {
  it('a column that still has tasks cannot be deleted', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const user = await createTestUser(org.id)
    const client = await createTestClient(org.id)
    const board = await createTestBoard(org.id, client.id)
    const column = await createTestColumn(board.id)
    const task = await createTestTask(column.id, user.id)

    await expect(prisma.column.delete({ where: { id: column.id } })).rejects.toThrow()
    expect(await prisma.task.findUnique({ where: { id: task.id } })).not.toBeNull()
  })
})
