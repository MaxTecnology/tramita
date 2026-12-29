import { describe, it, expect, vi, beforeEach } from 'vitest'
import { app } from '@/test/setup'
import { prisma } from '@/lib/prisma'
import * as queue from '@/lib/queue'
import { deleteTask } from '@/modules/tasks/tasks.service'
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

beforeEach(() => {
  vi.restoreAllMocks()
  vi.spyOn(queue, 'enqueueNotification').mockResolvedValue(undefined)
})

const HAS_HISTORY = 'Essa tarefa já tem histórico e não pode ser excluída. Use Desconsiderar.'

async function setup() {
  const org = await createTestOrg((await createTestPlan()).id)
  const dept = await createTestDepartment(org.id)
  const admin = await createTestUser(org.id, { role: 'ORG_ADMIN', name: 'Ana Admin' })
  const manager = await createTestUser(org.id, { role: 'ORG_MANAGER', name: 'Gil Gerente', departmentIds: [dept.id] })
  const member = await createTestUser(org.id, { role: 'ORG_MEMBER', name: 'Caio', departmentIds: [dept.id] })
  const client = await createTestClient(org.id, { name: 'ACME' })
  await serveClientDepartment(client.id, dept.id, member.id)
  const board = await createTestBoard(org.id, client.id)
  const column = await createTestColumn(board.id, { title: 'A fazer', statusEffect: 'OPEN' })
  const task = await createTestTask(column.id, admin.id, { title: 'DAS 12/2026', departmentId: dept.id })
  await prisma.task.update({ where: { id: task.id }, data: { assigneeId: member.id, competence: new Date('2026-12-01T00:00:00Z'), dueDate: new Date('2027-01-20T12:00:00Z') } })
  return {
    org, dept, admin, manager, member, client, board, column, task,
    adminActor: { id: admin.id, type: 'user' as const, role: 'ORG_ADMIN', ip: '10.0.0.1', userAgent: 'vitest' },
    auth: {
      admin: await getAuthHeader(admin.email, 'Test@1234'),
      manager: await getAuthHeader(manager.email, 'Test@1234'),
      member: await getAuthHeader(member.email, 'Test@1234'),
    },
  }
}
type Ctx = Awaited<ReturnType<typeof setup>>

const auditOf = (taskId: string) => prisma.$queryRaw<{
  organization_id: string; action: string; actor_id: string; actor_name: string; actor_role: string; ip: string
  client_id: string; summary: string; snapshot: Record<string, unknown>
}[]>`SELECT organization_id, action, actor_id, actor_name, actor_role, ip, client_id, summary, snapshot
        FROM audit.events WHERE entity_id = ${taskId} ORDER BY seq`

const addPersonHistory = (c: Ctx) => prisma.taskHistory.create({
  data: { taskId: c.task.id, action: 'status_changed', fromValue: 'OPEN', toValue: 'STARTED', actorType: 'user', actorId: c.member.id, actorName: 'Caio' },
})

const actions = async (c: Ctx, auth: string) => {
  const res = await app.inject({ method: 'GET', url: `/tasks/${c.task.id}/actions`, headers: { authorization: auth } })
  return { status: res.statusCode, body: JSON.parse(res.body) as { canDelete: boolean; canReconsider: boolean } }
}

describe('deleting a task', () => {
  it('deleting a pristine task removes it and records task.deleted with snapshot and the actor', async () => {
    const c = await setup()
    expect(await deleteTask(c.task.id, c.org.id, c.adminActor)).toEqual({ ok: true })

    expect(await prisma.task.findUnique({ where: { id: c.task.id } })).toBeNull()
    expect(await auditOf(c.task.id)).toEqual([{
      organization_id: c.org.id,
      action: 'task.deleted',
      actor_id: c.admin.id,
      actor_name: 'Ana Admin',
      actor_role: 'ORG_ADMIN',
      ip: '10.0.0.1',
      client_id: c.client.id,
      summary: 'Ana Admin excluiu a tarefa "DAS 12/2026"',
      snapshot: {
        title: 'DAS 12/2026',
        clientId: c.client.id,
        boardId: c.board.id,
        columnTitle: 'A fazer',
        dueDate: '2027-01-20T12:00:00.000Z',
        assigneeId: c.member.id,
        competence: '2026-12-01T00:00:00.000Z',
        recurringTemplateId: null,
      },
    }])
  })

  it('deleting a task with history → 409 with the exact message, nothing recorded', async () => {
    const c = await setup()
    await addPersonHistory(c)
    await expect(deleteTask(c.task.id, c.org.id, c.adminActor)).rejects.toMatchObject({ statusCode: 409, message: HAS_HISTORY })
    expect(await prisma.task.findUnique({ where: { id: c.task.id } })).not.toBeNull()
    expect(await auditOf(c.task.id)).toEqual([])
  })

  it('a task with a protocol keeps the same 409 (protocols are history)', async () => {
    const c = await setup()
    await prisma.protocol.create({
      data: { organizationId: c.org.id, number: '2026-000001', clientId: c.client.id, taskId: c.task.id, title: 'Guia DARF', createdById: c.admin.id },
    })
    await expect(deleteTask(c.task.id, c.org.id, c.adminActor)).rejects.toMatchObject({ statusCode: 409, message: HAS_HISTORY })
  })

  it('a comment created while the delete waits for the task lock is not lost', async () => {
    const c = await setup()
    // The comment's foreign key check locks the task row: the delete has to wait for it, then sees it.
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => { release = resolve })
    let inserted: () => void = () => {}
    const isInserted = new Promise<void>((resolve) => { inserted = resolve })
    const commenting = prisma.$transaction(async (tx) => {
      await tx.comment.create({ data: { taskId: c.task.id, content: 'Já enviei o extrato', authorType: 'USER', userId: c.member.id } })
      inserted()
      await held
    }, { timeout: 15_000 })
    await isInserted

    const deleting = deleteTask(c.task.id, c.org.id, c.adminActor)
    await new Promise((resolve) => setTimeout(resolve, 200))
    release()
    await commenting

    await expect(deleting).rejects.toMatchObject({ statusCode: 409, message: HAS_HISTORY })
    expect(await prisma.comment.count({ where: { taskId: c.task.id } })).toBe(1)
    expect(await prisma.task.findUnique({ where: { id: c.task.id } })).not.toBeNull()
  })

  it('ORG_MEMBER → 403 on DELETE', async () => {
    const c = await setup()
    const res = await app.inject({ method: 'DELETE', url: `/tasks/${c.task.id}`, headers: { authorization: c.auth.member } })
    expect(res.statusCode).toBe(403)
  })

  it('DELETE through the route records the actor with role and IP', async () => {
    const c = await setup()
    const res = await app.inject({ method: 'DELETE', url: `/tasks/${c.task.id}`, headers: { authorization: c.auth.manager } })
    expect(res.statusCode).toBe(204)
    expect(await auditOf(c.task.id)).toMatchObject([{ action: 'task.deleted', actor_id: c.manager.id, actor_role: 'ORG_MANAGER', ip: '127.0.0.1' }])
  })
})

describe('GET /tasks/:id/actions', () => {
  it('canDelete for admin and manager on a pristine task, never for a member', async () => {
    const c = await setup()
    expect(await actions(c, c.auth.admin)).toEqual({ status: 200, body: { canDelete: true, canReconsider: false, replaces: null, replacedBy: null, clientDeactivated: false } })
    expect(await actions(c, c.auth.manager)).toEqual({ status: 200, body: { canDelete: true, canReconsider: false, replaces: null, replacedBy: null, clientDeactivated: false } })
    expect(await actions(c, c.auth.member)).toEqual({ status: 200, body: { canDelete: false, canReconsider: false, replaces: null, replacedBy: null, clientDeactivated: false } })
  })

  it('canDelete is false once the task has history', async () => {
    const c = await setup()
    await addPersonHistory(c)
    expect((await actions(c, c.auth.admin)).body.canDelete).toBe(false)
  })

  it('canReconsider only for the admin on a disregarded task', async () => {
    const c = await setup()
    await prisma.task.update({ where: { id: c.task.id }, data: { status: 'DISREGARDED' } })
    expect((await actions(c, c.auth.admin)).body.canReconsider).toBe(true)
    expect((await actions(c, c.auth.manager)).body.canReconsider).toBe(false)
    expect((await actions(c, c.auth.member)).body.canReconsider).toBe(false)
  })

  it('a manager of another department does not see the task actions (404)', async () => {
    const c = await setup()
    const other = await createTestDepartment(c.org.id, { name: 'Outro' })
    const outsider = await createTestUser(c.org.id, { role: 'ORG_MANAGER', departmentIds: [other.id] })
    const res = await actions(c, await getAuthHeader(outsider.email, 'Test@1234'))
    expect(res.status).toBe(404)
  })
})
