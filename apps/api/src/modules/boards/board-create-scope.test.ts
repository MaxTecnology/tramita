import { describe, it, expect } from 'vitest'
import { createBoard } from '@/modules/boards/boards.service'
import {
  createTestPlan, createTestOrg, createTestUser, createTestDepartment, createTestClient, serveClientDepartment,
} from '@/test/helpers'

// A member opens a process only by approving a request: the address is closed to them, so the scope
// is checked where the approval calls it
async function setup() {
  const org = await createTestOrg((await createTestPlan()).id)
  const fiscal = await createTestDepartment(org.id, { name: 'Fiscal' })
  const folha = await createTestDepartment(org.id, { name: 'Folha' })
  const carlos = await createTestUser(org.id, { role: 'ORG_MEMBER' })
  const dani = await createTestUser(org.id, { role: 'ORG_MEMBER' })
  const bruna = await createTestUser(org.id, { role: 'ORG_MEMBER', departmentIds: [fiscal.id] })
  const brunaSem = await createTestUser(org.id, { role: 'ORG_MEMBER', departmentIds: [fiscal.id], seesDepartmentWork: false })
  const manager = await createTestUser(org.id, { role: 'ORG_MANAGER', departmentIds: [fiscal.id] })
  const a = await createTestClient(org.id)
  const b = await createTestClient(org.id)
  await serveClientDepartment(a.id, fiscal.id, carlos.id)
  await serveClientDepartment(b.id, folha.id, dani.id)
  const create = (user: { id: string; role: string }, clientId: string) => createBoard(org.id, user.id, user.role, { title: 'Processo', clientId })
  return { a, b, bruna, brunaSem, manager, create }
}
const REFUSED = { statusCode: 404, message: 'Cliente não encontrado' }

describe('criar processo no escopo', () => {
  it('a member creates a process for a client of their department, and becomes responsible; not of another', async () => {
    const c = await setup()
    expect((await c.create(c.bruna, c.a.id)).responsibleUserId).toBe(c.bruna.id)
    await expect(c.create(c.bruna, c.b.id)).rejects.toMatchObject(REFUSED)
  })

  it('a manager, only for a client of their departments', async () => {
    const c = await setup()
    expect((await c.create(c.manager, c.a.id)).responsibleUserId).toBeNull()
    await expect(c.create(c.manager, c.b.id)).rejects.toMatchObject(REFUSED)
  })

  it('without "see colleagues", only clients of their own portfolio', async () => {
    const c = await setup()
    await expect(c.create(c.brunaSem, c.a.id)).rejects.toMatchObject(REFUSED)
  })
})
