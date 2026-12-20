import { describe, it, expect, vi, beforeEach } from 'vitest'
import { app } from '@/test/setup'
import { prisma } from '@/lib/prisma'
import * as queue from '@/lib/queue'
import * as pristine from '@/modules/tasks/task-pristine'
import * as osDeadline from '@/modules/os/os-deadline.service'
import { updateTask, moveTask } from '@/modules/tasks/tasks.service'
import { approveRequest, cancelApprovedRequest } from '@/modules/requests/requests.service'
import {
  createTestPlan,
  createTestOrg,
  createTestUser,
  createTestClient,
  createTestBoard,
  createTestColumn,
  createTestTask,
  createTestDepartment,
  createTestRequest,
  serveClientDepartment,
  getAuthHeader,
} from '@/test/helpers'

beforeEach(() => {
  vi.restoreAllMocks()
  vi.spyOn(queue, 'enqueueNotification').mockResolvedValue(undefined)
})

const NEED_REASON = 'Informe o motivo para desconsiderar a tarefa'

async function setup() {
  const org = await createTestOrg((await createTestPlan()).id)
  const dept = await createTestDepartment(org.id)
  const admin = await createTestUser(org.id, { role: 'ORG_ADMIN', name: 'Ana Admin' })
  const member = await createTestUser(org.id, { role: 'ORG_MEMBER', name: 'Caio', departmentIds: [dept.id] })
  const client = await createTestClient(org.id, { name: 'ACME' })
  await serveClientDepartment(client.id, dept.id, member.id)
  const board = await createTestBoard(org.id, client.id)
  const open = await createTestColumn(board.id, { title: 'A fazer', statusEffect: 'OPEN', position: 0 })
  const doing = await createTestColumn(board.id, { title: 'Fazendo', statusEffect: 'STARTED', position: 1 })
  const dropped = await createTestColumn(board.id, { title: 'Desconsideradas', statusEffect: 'DISREGARDED', position: 2 })
  const task = await createTestTask(open.id, admin.id, { title: 'DAS 12/2026', departmentId: dept.id })
  await prisma.task.update({ where: { id: task.id }, data: { assigneeId: member.id } })
  return {
    org, dept, admin, member, client, board, open, doing, dropped, task,
    actor: { id: admin.id, type: 'user' as const, role: 'ORG_ADMIN' },
    memberAuth: await getAuthHeader(member.email, 'Test@1234'),
  }
}
type Ctx = Awaited<ReturnType<typeof setup>>

const auditOf = (taskId: string) => prisma.$queryRaw<{ action: string; actor_id: string; reason: string | null; changes: unknown; summary: string }[]>`
  SELECT action, actor_id, reason, changes, summary FROM audit.events WHERE entity_id = ${taskId} ORDER BY seq`
const historyOf = (taskId: string) => prisma.taskHistory.findMany({ where: { taskId }, orderBy: { createdAt: 'asc' } })
const statusOf = async (taskId: string) => (await prisma.task.findUniqueOrThrow({ where: { id: taskId } })).status

// Runs `meanwhile` right before the task lock is taken: what another request would do between our
// first read and the lock.
function beforeLock(meanwhile: () => Promise<unknown>) {
  const original = pristine.lockTask
  vi.spyOn(pristine, 'lockTask').mockImplementation(async (tx, taskId) => {
    await meanwhile()
    return original(tx, taskId)
  })
}

describe('disregarding a task needs a reason', () => {
  it('PATCH status DISREGARDED without reason → 422, nothing changed, no history, no audit', async () => {
    const c = await setup()
    await expect(updateTask(c.task.id, c.org.id, { status: 'DISREGARDED' }, c.actor))
      .rejects.toMatchObject({ statusCode: 422, message: NEED_REASON })
    expect(await statusOf(c.task.id)).toBe('OPEN')
    expect(await historyOf(c.task.id)).toEqual([])
    expect(await auditOf(c.task.id)).toEqual([])
  })

  it('reason "     " → 422', async () => {
    const c = await setup()
    const res = await app.inject({ method: 'PATCH', url: `/tasks/${c.task.id}`, headers: { authorization: c.memberAuth }, payload: { status: 'DISREGARDED', reason: '     ' } })
    expect(res.statusCode).toBe(422)
    expect(JSON.parse(res.body).message).toBe(NEED_REASON)
    expect(await statusOf(c.task.id)).toBe('OPEN')
    expect(await auditOf(c.task.id)).toEqual([])
  })

  it('PATCH status DISREGARDED with reason → history status_changed with reason; audit task.disregarded', async () => {
    const c = await setup()
    await updateTask(c.task.id, c.org.id, { status: 'DISREGARDED', reason: '  gerada em duplicidade  ' }, c.actor)

    expect(await statusOf(c.task.id)).toBe('DISREGARDED')
    expect(await historyOf(c.task.id)).toMatchObject([{ action: 'status_changed', fromValue: 'OPEN', toValue: 'DISREGARDED', reason: 'gerada em duplicidade' }])
    expect(await auditOf(c.task.id)).toEqual([{
      action: 'task.disregarded',
      actor_id: c.admin.id,
      reason: 'gerada em duplicidade',
      changes: { status: ['OPEN', 'DISREGARDED'] },
      summary: 'Ana Admin desconsiderou a tarefa "DAS 12/2026"',
    }])
  })

  it('move to a DISREGARDED column without reason → 422; with reason → moved, history and audit', async () => {
    const c = await setup()
    await expect(moveTask(c.task.id, c.org.id, { columnId: c.dropped.id, position: 0 }, c.actor))
      .rejects.toMatchObject({ statusCode: 422, message: NEED_REASON })
    expect((await prisma.task.findUniqueOrThrow({ where: { id: c.task.id } })).columnId).toBe(c.open.id)

    await moveTask(c.task.id, c.org.id, { columnId: c.dropped.id, position: 0, reason: 'cliente encerrou' }, c.actor)

    const moved = await prisma.task.findUniqueOrThrow({ where: { id: c.task.id } })
    expect([moved.columnId, moved.status]).toEqual([c.dropped.id, 'DISREGARDED'])
    expect(await historyOf(c.task.id)).toMatchObject([
      { action: 'moved_to', fromColumnId: c.open.id, toColumnId: c.dropped.id },
      { action: 'status_changed', fromValue: 'OPEN', toValue: 'DISREGARDED', reason: 'cliente encerrou' },
    ])
    expect((await auditOf(c.task.id)).map((e) => [e.action, e.reason])).toEqual([['task.disregarded', 'cliente encerrou']])
  })

  it('ORG_MEMBER in scope can disregard', async () => {
    const c = await setup()
    const res = await app.inject({ method: 'PATCH', url: `/tasks/${c.task.id}`, headers: { authorization: c.memberAuth }, payload: { status: 'DISREGARDED', reason: 'gerada em duplicidade' } })
    expect(res.statusCode).toBe(200)
    expect((await auditOf(c.task.id)).map((e) => e.actor_id)).toEqual([c.member.id])
  })

  it('other changes need no reason and record nothing in the audit trail', async () => {
    const c = await setup()
    await updateTask(c.task.id, c.org.id, { status: 'STARTED', priority: 'HIGH' }, c.actor)
    expect(await statusOf(c.task.id)).toBe('STARTED')
    expect(await auditOf(c.task.id)).toEqual([])
  })
})

describe('the task state is read again under the lock', () => {
  it('a status changed between the first read and the lock is seen: history fromValue is the locked status', async () => {
    const c = await setup()
    beforeLock(() => prisma.task.update({ where: { id: c.task.id }, data: { status: 'DONE' } }))

    await updateTask(c.task.id, c.org.id, { status: 'DISREGARDED', reason: 'gerada em duplicidade' }, c.actor)

    expect(await historyOf(c.task.id)).toMatchObject([{ action: 'status_changed', fromValue: 'DONE', toValue: 'DISREGARDED' }])
    expect((await auditOf(c.task.id))[0].changes).toEqual({ status: ['DONE', 'DISREGARDED'] })
  })

  it('moveTask sees a move made between the first read and the lock: moved_to starts from the column it is really in', async () => {
    const c = await setup()
    beforeLock(() => prisma.task.update({ where: { id: c.task.id }, data: { columnId: c.doing.id, status: 'STARTED' } }))

    await moveTask(c.task.id, c.org.id, { columnId: c.dropped.id, position: 0, reason: 'cliente encerrou' }, c.actor)

    expect(await historyOf(c.task.id)).toMatchObject([
      { action: 'moved_to', fromColumnId: c.doing.id, toColumnId: c.dropped.id },
      { action: 'status_changed', fromValue: 'STARTED', toValue: 'DISREGARDED' },
    ])
  })

  it('moveTask to the column the task was just moved to only reorders (decided by the locked read)', async () => {
    const c = await setup()
    beforeLock(() => prisma.task.update({ where: { id: c.task.id }, data: { columnId: c.doing.id, status: 'STARTED' } }))

    await moveTask(c.task.id, c.org.id, { columnId: c.doing.id, position: 0 }, c.actor)

    expect(await historyOf(c.task.id)).toEqual([])
  })

  it('post-commit effects get the locked previous status', async () => {
    const c = await setup()
    const after = vi.spyOn(osDeadline, 'afterStatusChange')
    beforeLock(() => prisma.task.update({ where: { id: c.task.id }, data: { status: 'DONE' } }))

    await updateTask(c.task.id, c.org.id, { status: 'DISREGARDED', reason: 'gerada em duplicidade' }, c.actor)

    expect(after).toHaveBeenCalledWith(c.task.id, 'DONE', 'DISREGARDED', expect.anything())
  })
})

describe('cancelling an approved request', () => {
  async function approved(c: Ctx) {
    const request = await createTestRequest(c.org.id, c.client.id, { title: 'Abrir filial', departmentId: c.dept.id })
    const result = await approveRequest(request.id, c.org.id, c.admin.id, 'ORG_ADMIN', { mode: 'NEW_BOARD' })
    return { requestId: request.id, taskId: result.taskId as string }
  }

  it('disregards its task with the request reason, in the history and in the audit trail', async () => {
    const c = await setup()
    const { requestId, taskId } = await approved(c)

    await cancelApprovedRequest(requestId, c.org.id, c.admin.id, 'Cliente desistiu')

    expect((await historyOf(taskId)).filter((h) => h.action === 'status_changed')).toMatchObject([{ toValue: 'DISREGARDED', reason: 'Cliente desistiu' }])
    expect((await auditOf(taskId)).map((e) => [e.action, e.actor_id, e.reason])).toEqual([['task.disregarded', c.admin.id, 'Cliente desistiu']])
  })

  it('checks pristine inside the transaction with the task locked (ignoreRequestId = the request)', async () => {
    const c = await setup()
    const { requestId, taskId } = await approved(c)
    const lock = vi.spyOn(pristine, 'lockTaskForPristineCheck')
    const check = vi.spyOn(pristine, 'isTaskPristine')

    await cancelApprovedRequest(requestId, c.org.id, c.admin.id, 'Cliente desistiu')

    expect(lock).toHaveBeenCalledWith(expect.anything(), taskId)
    expect(check).toHaveBeenCalledWith(expect.anything(), taskId, { ignoreRequestId: requestId, countSentNotices: false })
    expect(lock.mock.invocationCallOrder[0]).toBeLessThan(check.mock.invocationCallOrder[0])
  })

  // Notices block deleting and regenerating only. Cancelling never looked at them: the approval notice of
  // this very request (on by default) would otherwise block it seconds after approving.
  it('notices already sent to the client (approval, task created) do not block it (rule kept from today)', async () => {
    const c = await setup()
    const { requestId, taskId } = await approved(c)
    const sent = { organizationId: c.org.id, clientId: c.client.id, channel: 'WHATSAPP' as const, taskId,
      recipient: '5511999999999', message: 'x', status: 'SENT' as const, sentAt: new Date() }
    await prisma.notificationLog.createMany({ data: [
      { ...sent, event: 'REQUEST_APPROVED', requestId },
      { ...sent, event: 'TASK_CREATED' },
    ] })

    await cancelApprovedRequest(requestId, c.org.id, c.admin.id, 'Cliente desistiu')

    expect(await statusOf(taskId)).toBe('DISREGARDED')
    expect((await prisma.request.findUniqueOrThrow({ where: { id: requestId } })).status).not.toBe('APPROVED')
  })

  it('still refuses a task with a configured, unused document request or deliverable (rule kept from today)', async () => {
    const c = await setup()
    const { requestId, taskId } = await approved(c)
    await prisma.taskDocumentRequirement.create({ data: { taskId, name: 'Contrato social', position: 0 } })

    await expect(cancelApprovedRequest(requestId, c.org.id, c.admin.id, 'Cliente desistiu')).rejects.toMatchObject({
      statusCode: 409,
      message: 'Essa tarefa já teve movimentação — não pode ser cancelada por este caminho',
    })
    expect(await statusOf(taskId)).not.toBe('DISREGARDED')
  })

  it('a request whose task was already disregarded → 409 "Essa tarefa já foi desconsiderada"', async () => {
    const c = await setup()
    const { requestId, taskId } = await approved(c)
    await prisma.task.update({ where: { id: taskId }, data: { status: 'DISREGARDED' } })

    await expect(cancelApprovedRequest(requestId, c.org.id, c.admin.id, 'Cliente desistiu'))
      .rejects.toMatchObject({ statusCode: 409, message: 'Essa tarefa já foi desconsiderada' })
    expect((await prisma.request.findUniqueOrThrow({ where: { id: requestId } })).status).toBe('APPROVED')
  })
})
