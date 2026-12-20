import { describe, it, expect, vi, beforeEach, type MockInstance } from 'vitest'
import { app } from '@/test/setup'
import { prisma } from '@/lib/prisma'
import * as queue from '@/lib/queue'
import { updateTask, moveTask, reconsiderTask } from '@/modules/tasks/tasks.service'
import { afterFirstTaskFindFirst } from '@/test/race'
import {
  createTestPlan,
  createTestOrg,
  createTestUser,
  createTestClient,
  createTestBoard,
  createTestColumn,
  createTestTask,
  createTestDepartment,
  serveClientDepartment,
  getAuthHeader,
} from '@/test/helpers'

let enqueue: MockInstance<typeof queue.enqueueNotification>
beforeEach(() => {
  vi.restoreAllMocks()
  enqueue = vi.spyOn(queue, 'enqueueNotification').mockResolvedValue(undefined)
})

const ADMIN_ONLY = 'Só o administrador pode reconsiderar uma tarefa desconsiderada'
const NEED_REASON = 'Informe o motivo para reconsiderar a tarefa'

async function setup() {
  const org = await createTestOrg((await createTestPlan()).id)
  const dept = await createTestDepartment(org.id)
  const admin = await createTestUser(org.id, { role: 'ORG_ADMIN', name: 'Ana Admin' })
  const manager = await createTestUser(org.id, { role: 'ORG_MANAGER', name: 'Gil', departmentIds: [dept.id] })
  const member = await createTestUser(org.id, { role: 'ORG_MEMBER', name: 'Caio', departmentIds: [dept.id] })
  const client = await createTestClient(org.id, { name: 'ACME' })
  await serveClientDepartment(client.id, dept.id, member.id)
  const board = await createTestBoard(org.id, client.id)
  const open = await createTestColumn(board.id, { title: 'A fazer', statusEffect: 'OPEN', position: 0 })
  const doing = await createTestColumn(board.id, { title: 'Fazendo', statusEffect: 'STARTED', position: 1 })
  const parked = await createTestColumn(board.id, { title: 'Estacionadas', statusEffect: 'NONE', position: 2 })
  const dropped = await createTestColumn(board.id, { title: 'Desconsideradas', statusEffect: 'DISREGARDED', position: 3 })
  const task = await createTestTask(doing.id, admin.id, { title: 'DAS 12/2026', departmentId: dept.id })
  await prisma.task.update({ where: { id: task.id }, data: { status: 'STARTED', assigneeId: member.id } })
  const actors = {
    admin: { id: admin.id, type: 'user' as const, role: 'ORG_ADMIN' },
    manager: { id: manager.id, type: 'user' as const, role: 'ORG_MANAGER' },
    member: { id: member.id, type: 'user' as const, role: 'ORG_MEMBER' },
  }
  // Disregarded by dragging it to "Desconsideradas", as people do
  await moveTask(task.id, org.id, { columnId: dropped.id, position: 0, reason: 'cliente encerrou' }, actors.member)
  enqueue.mockClear()
  return {
    org, dept, admin, client, board, open, doing, parked, dropped, task, actors,
    auth: {
      admin: await getAuthHeader(admin.email, 'Test@1234'),
      member: await getAuthHeader(member.email, 'Test@1234'),
    },
  }
}
type Ctx = Awaited<ReturnType<typeof setup>>

const taskOf = (c: Ctx) => prisma.task.findUniqueOrThrow({ where: { id: c.task.id } })
const auditActions = async (taskId: string) => (await prisma.$queryRaw<{ action: string; reason: string | null }[]>`
  SELECT action, reason FROM audit.events WHERE entity_id = ${taskId} ORDER BY seq`).map((e) => [e.action, e.reason])
const reconsider = (c: Ctx, auth: string, payload: Record<string, unknown>) =>
  app.inject({ method: 'POST', url: `/tasks/${c.task.id}/reconsider`, headers: { authorization: auth }, payload })

describe('reconsidering a disregarded task', () => {
  it('ORG_MANAGER PATCH status OPEN on a DISREGARDED task → 403 with the exact message', async () => {
    const c = await setup()
    await expect(updateTask(c.task.id, c.org.id, { status: 'OPEN', reason: 'voltou a valer' }, c.actors.manager))
      .rejects.toMatchObject({ statusCode: 403, message: ADMIN_ONLY })
    expect((await taskOf(c)).status).toBe('DISREGARDED')
  })

  it('ORG_MEMBER moving a DISREGARDED task to an OPEN column → 403, and to a NONE column → 403', async () => {
    const c = await setup()
    await expect(moveTask(c.task.id, c.org.id, { columnId: c.open.id, position: 0, reason: 'voltou a valer' }, c.actors.member))
      .rejects.toMatchObject({ statusCode: 403, message: ADMIN_ONLY })
    await expect(moveTask(c.task.id, c.org.id, { columnId: c.parked.id, position: 0 }, c.actors.member))
      .rejects.toMatchObject({ statusCode: 403, message: ADMIN_ONLY })
    expect((await taskOf(c)).columnId).toBe(c.dropped.id)
  })

  it('a role that is unknown fails closed (403)', async () => {
    const c = await setup()
    await expect(updateTask(c.task.id, c.org.id, { status: 'OPEN', reason: 'voltou a valer' }, { id: c.admin.id, type: 'user' }))
      .rejects.toMatchObject({ statusCode: 403 })
  })

  it('ORG_ADMIN without reason → 422 "Informe o motivo para reconsiderar a tarefa"', async () => {
    const c = await setup()
    await expect(updateTask(c.task.id, c.org.id, { status: 'OPEN' }, c.actors.admin))
      .rejects.toMatchObject({ statusCode: 422, message: NEED_REASON })
    await expect(moveTask(c.task.id, c.org.id, { columnId: c.open.id, position: 0, reason: 'oi' }, c.actors.admin))
      .rejects.toMatchObject({ statusCode: 422, message: NEED_REASON })
  })

  it('ORG_ADMIN with reason → status changed, history with reason, audit task.reconsidered', async () => {
    const c = await setup()
    await moveTask(c.task.id, c.org.id, { columnId: c.open.id, position: 0, reason: 'cliente voltou atrás' }, c.actors.admin)

    const task = await taskOf(c)
    expect([task.columnId, task.status]).toEqual([c.open.id, 'OPEN'])
    const last = await prisma.taskHistory.findFirstOrThrow({ where: { taskId: c.task.id, action: 'status_changed' }, orderBy: { createdAt: 'desc' } })
    expect([last.fromValue, last.toValue, last.reason]).toEqual(['DISREGARDED', 'OPEN', 'cliente voltou atrás'])
    expect(await auditActions(c.task.id)).toEqual([['task.disregarded', 'cliente encerrou'], ['task.reconsidered', 'cliente voltou atrás']])
  })

  it('PATCH reconsidering a card that sits in a DISREGARDED column takes it to the column of the new status', async () => {
    const c = await setup()
    await updateTask(c.task.id, c.org.id, { status: 'STARTED', reason: 'cliente voltou atrás' }, c.actors.admin)
    expect([(await taskOf(c)).columnId, (await taskOf(c)).status]).toEqual([c.doing.id, 'STARTED'])
  })

  it('ORG_ADMIN moves a DISREGARDED task to a NONE column without reason (it stays disregarded)', async () => {
    const c = await setup()
    await moveTask(c.task.id, c.org.id, { columnId: c.parked.id, position: 0 }, c.actors.admin)
    expect([(await taskOf(c)).columnId, (await taskOf(c)).status]).toEqual([c.parked.id, 'DISREGARDED'])
  })

  it('POST /tasks/:id/reconsider restores the previous status and column', async () => {
    const c = await setup()
    const res = await reconsider(c, c.auth.admin, { reason: 'cliente voltou atrás' })
    expect(res.statusCode).toBe(200)
    const task = await taskOf(c)
    expect([task.columnId, task.status]).toEqual([c.doing.id, 'STARTED'])
    expect(await auditActions(c.task.id)).toEqual([['task.disregarded', 'cliente encerrou'], ['task.reconsidered', 'cliente voltou atrás']])
  })

  it('POST /tasks/:id/reconsider without reason → 422; by a member → 403', async () => {
    const c = await setup()
    const noReason = await reconsider(c, c.auth.admin, {})
    expect([noReason.statusCode, JSON.parse(noReason.body).message]).toEqual([422, NEED_REASON])
    const byMember = await reconsider(c, c.auth.member, { reason: 'cliente voltou atrás' })
    expect([byMember.statusCode, JSON.parse(byMember.body).message]).toEqual([403, ADMIN_ONLY])
    expect((await taskOf(c)).status).toBe('DISREGARDED')
  })

  it('a task disregarded where it was (PATCH) is reconsidered in the same column', async () => {
    const c = await setup()
    await moveTask(c.task.id, c.org.id, { columnId: c.doing.id, position: 0, reason: 'cliente voltou atrás' }, c.actors.admin)
    await updateTask(c.task.id, c.org.id, { status: 'DISREGARDED', reason: 'de novo cancelada' }, c.actors.admin)

    expect((await reconsider(c, c.auth.admin, { reason: 'agora vale mesmo' })).statusCode).toBe(200)
    const task = await taskOf(c)
    expect([task.columnId, task.status]).toEqual([c.doing.id, 'STARTED'])
  })

  it('when that column was deleted → first OPEN column, else first column', async () => {
    const c = await setup()
    await prisma.column.delete({ where: { id: c.doing.id } })

    expect((await reconsider(c, c.auth.admin, { reason: 'cliente voltou atrás' })).statusCode).toBe(200)
    expect((await taskOf(c)).columnId).toBe(c.open.id)
  })

  it('without a status_changed into DISREGARDED (old data) it goes back to OPEN', async () => {
    const c = await setup()
    // Disregarded where it was, in a column without status of its own, before reasons were kept
    await prisma.task.update({ where: { id: c.task.id }, data: { columnId: c.parked.id } })
    await prisma.taskHistory.deleteMany({ where: { taskId: c.task.id } })

    expect((await reconsider(c, c.auth.admin, { reason: 'cliente voltou atrás' })).statusCode).toBe(200)
    expect([(await taskOf(c)).columnId, (await taskOf(c)).status]).toEqual([c.parked.id, 'OPEN'])
  })

  it('reordering a DISREGARDED task inside its own column needs nothing and works for ORG_MEMBER', async () => {
    const c = await setup()
    const other = await createTestTask(c.dropped.id, c.admin.id, { title: 'Outra', departmentId: c.dept.id, position: 1 })
    await prisma.task.update({ where: { id: other.id }, data: { status: 'DISREGARDED' } })

    await moveTask(c.task.id, c.org.id, { columnId: c.dropped.id, position: 1 }, c.actors.member)

    expect((await taskOf(c)).position).toBe(1)
  })

  it('the client is not notified when a task is reconsidered', async () => {
    const c = await setup()
    // By dragging it out of "Desconsideradas"
    await moveTask(c.task.id, c.org.id, { columnId: c.open.id, position: 0, reason: 'cliente voltou atrás' }, c.actors.admin)
    expect(enqueue).not.toHaveBeenCalled()

    // By the button
    await updateTask(c.task.id, c.org.id, { status: 'DISREGARDED', reason: 'de novo cancelada' }, c.actors.admin)
    enqueue.mockClear()
    expect((await reconsider(c, c.auth.admin, { reason: 'agora vale mesmo' })).statusCode).toBe(200)
    expect(enqueue).not.toHaveBeenCalled()
  })

  it('a task that is not disregarded cannot be reconsidered (422)', async () => {
    const c = await setup()
    await reconsider(c, c.auth.admin, { reason: 'cliente voltou atrás' })
    const again = await reconsider(c, c.auth.admin, { reason: 'cliente voltou atrás' })
    expect([again.statusCode, JSON.parse(again.body).message]).toEqual([422, 'Essa tarefa não está desconsiderada'])
  })

  it('the audit copy carries the title as it is under the lock, not as read before it', async () => {
    const c = await setup()
    const restore = afterFirstTaskFindFirst(() =>
      prisma.task.update({ where: { id: c.task.id }, data: { title: 'DAS 12/2026 (retificado)' } }))
    try {
      await reconsiderTask(c.task.id, c.org.id, 'cliente voltou atrás', c.actors.admin)
    } finally {
      restore()
    }
    const [event] = await prisma.$queryRaw<{ summary: string }[]>`
      SELECT summary FROM audit.events WHERE entity_id = ${c.task.id} AND action = 'task.reconsidered'`
    expect(event.summary).toBe('Ana Admin reconsiderou a tarefa "DAS 12/2026 (retificado)"')
  })

  it('reconsidering a task that was done gives back the original completion date, not now', async () => {
    const c = await setup()
    const done = await createTestColumn(c.board.id, { title: 'Concluídas', statusEffect: 'DONE', position: 4 })
    const t = await createTestTask(c.open.id, c.admin.id, { title: 'DCTF 11/2026', departmentId: c.dept.id })
    await moveTask(t.id, c.org.id, { columnId: done.id, position: 0 }, c.actors.admin)
    // Finished on 30/11 (backdated: the test runs in one instant)
    const finishedAt = new Date('2026-11-30T15:00:00.000Z')
    await prisma.task.update({ where: { id: t.id }, data: { completedAt: finishedAt } })
    await prisma.taskHistory.updateMany({ where: { taskId: t.id, action: 'status_changed', toValue: 'DONE' }, data: { createdAt: finishedAt } })
    await moveTask(t.id, c.org.id, { columnId: c.dropped.id, position: 0, reason: 'lançada em duplicidade' }, c.actors.admin)
    expect((await prisma.task.findUniqueOrThrow({ where: { id: t.id } })).completedAt).toBeNull()

    await reconsiderTask(t.id, c.org.id, 'não era duplicada', c.actors.admin)

    const back = await prisma.task.findUniqueOrThrow({ where: { id: t.id } })
    expect(back.status).toBe('DONE')
    expect(back.completedAt).toEqual(finishedAt)
  })
})

