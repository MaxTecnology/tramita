// apps/api/src/modules/dashboard/dashboard.routes.test.ts
import { describe, it, expect } from 'vitest'
import { app } from '@/test/setup'
import { prisma } from '@/lib/prisma'
import {
  createTestPlan, createTestOrg, createTestUser, getAuthHeader,
  createTestClient, createTestBoard, createTestColumn, createTestTask, createTestDepartment,
} from '@/test/helpers'

describe('GET /dashboard/productivity', () => {
  it('ORG_MEMBER não consegue ver produtividade de outro usuário mesmo passando o userId dele', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const me = await createTestUser(org.id, { role: 'ORG_MEMBER' })
    const colleague = await createTestUser(org.id, { role: 'ORG_MEMBER' })
    const auth = await getAuthHeader(me.email, 'Test@1234')
    const client = await createTestClient(org.id)
    const board = await createTestBoard(org.id, client.id)
    const column = await createTestColumn(board.id)
    const task = await createTestTask(column.id, colleague.id)
    await prisma.task.update({ where: { id: task.id }, data: { status: 'DONE', completedAt: new Date(), assigneeId: colleague.id } })

    const res = await app.inject({
      method: 'GET',
      url: `/dashboard/productivity?from=2020-01-01T00:00:00.000Z&to=2030-01-01T00:00:00.000Z&userId=${colleague.id}`,
      headers: { authorization: auth },
    })

    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body)
    expect(body.byPerson.find((p: { userId: string }) => p.userId === colleague.id)).toBeUndefined()
  })

  it('ORG_ADMIN consegue filtrar por outro usuário normalmente', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const member = await createTestUser(org.id, { role: 'ORG_MEMBER' })
    const auth = await getAuthHeader(admin.email, 'Test@1234')
    const client = await createTestClient(org.id)
    const board = await createTestBoard(org.id, client.id)
    const column = await createTestColumn(board.id)
    const task = await createTestTask(column.id, member.id)
    await prisma.task.update({ where: { id: task.id }, data: { status: 'DONE', completedAt: new Date(), assigneeId: member.id } })

    const res = await app.inject({
      method: 'GET',
      url: `/dashboard/productivity?from=2020-01-01T00:00:00.000Z&to=2030-01-01T00:00:00.000Z&userId=${member.id}`,
      headers: { authorization: auth },
    })

    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body)
    expect(body.byPerson.find((p: { userId: string }) => p.userId === member.id)).toBeDefined()
  })

  it('rejeita from depois de to', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const user = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const auth = await getAuthHeader(user.email, 'Test@1234')

    const res = await app.inject({
      method: 'GET',
      url: '/dashboard/productivity?from=2030-01-01T00:00:00.000Z&to=2020-01-01T00:00:00.000Z',
      headers: { authorization: auth },
    })

    expect(res.statusCode).toBe(400)
  })
})

describe('a manager sees the productivity of their own departments', () => {
  const PERIOD = 'from=2020-01-01T00:00:00.000Z&to=2030-01-01T00:00:00.000Z'
  async function setup(managerDepartments: 'fiscal' | 'none' = 'fiscal') {
    const org = await createTestOrg((await createTestPlan()).id)
    const fiscal = await createTestDepartment(org.id, { name: 'Fiscal' })
    const folha = await createTestDepartment(org.id, { name: 'Folha' })
    const manager = await createTestUser(org.id, { role: 'ORG_MANAGER', departmentIds: managerDepartments === 'fiscal' ? [fiscal.id] : [] })
    const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const ana = await createTestUser(org.id, { role: 'ORG_MEMBER', departmentIds: [fiscal.id] })
    const bruno = await createTestUser(org.id, { role: 'ORG_MEMBER', departmentIds: [folha.id] })
    const column = await createTestColumn((await createTestBoard(org.id, (await createTestClient(org.id)).id)).id)
    for (const [user, department] of [[ana, fiscal], [bruno, folha]] as const) {
      const task = await createTestTask(column.id, user.id)
      await prisma.task.update({ where: { id: task.id }, data: { status: 'DONE', completedAt: new Date(), assigneeId: user.id, departmentId: department.id } })
    }
    const get = async (user: { email: string }, url: string) =>
      JSON.parse((await app.inject({ method: 'GET', url, headers: { authorization: await getAuthHeader(user.email, 'Test@1234') } })).body)
    return { fiscal, folha, manager, admin, ana, bruno, get }
  }
  type Metrics = { byPerson: { userId: string }[]; byDepartment: { departmentId: string }[] }
  const seen = (m: Metrics) => ({ people: m.byPerson.map((p) => p.userId), departments: m.byDepartment.map((d) => d.departmentId) })

  it('numbers and names of another department stay out, also when asked for by id', async () => {
    const c = await setup()
    const url = `/dashboard/productivity?${PERIOD}`
    expect(seen(await c.get(c.manager, url))).toEqual({ people: [c.ana.id], departments: [c.fiscal.id] })
    expect(seen(await c.get(c.manager, `${url}&departmentId=${c.folha.id}`))).toEqual({ people: [], departments: [] })
    expect(seen(await c.get(c.manager, `${url}&userId=${c.bruno.id}`))).toEqual({ people: [], departments: [] })
    expect(seen(await c.get(c.admin, url)).departments.sort()).toEqual([c.fiscal.id, c.folha.id].sort())
  })

  it('the people to filter by are those of their departments; the admin sees everyone', async () => {
    const c = await setup()
    const ids = async (user: { email: string }) => ((await c.get(user, '/dashboard/team-members')) as { id: string }[]).map((m) => m.id).sort()
    expect(await ids(c.manager)).toEqual([c.manager.id, c.ana.id].sort())
    expect(await ids(c.admin)).toEqual([c.manager.id, c.admin.id, c.ana.id, c.bruno.id].sort())
  })

  it('who holds work of their departments can be filtered too, even without belonging to them', async () => {
    const c = await setup()
    await prisma.task.updateMany({ where: { departmentId: c.fiscal.id }, data: { assigneeId: c.admin.id } })
    const people = (await c.get(c.manager, '/dashboard/team-members')) as { id: string }[]
    expect(people.map((m) => m.id).sort()).toEqual([c.manager.id, c.admin.id, c.ana.id].sort())
  })

  it('a manager without a department sees no numbers of anyone', async () => {
    const c = await setup('none')
    expect(seen(await c.get(c.manager, `/dashboard/productivity?${PERIOD}`))).toEqual({ people: [], departments: [] })
    expect(await c.get(c.manager, '/dashboard/team-members')).toEqual([{ id: c.manager.id, name: c.manager.name }])
  })
})
