import { describe, it, expect, vi } from 'vitest'
import { app } from '@/test/setup'
import { prisma } from '@/lib/prisma'
import { lockOrgCatalog } from '@/lib/catalog-lock'
import { createOSModel, insertOSModel } from './os-models.service'
import type { CreateOSModelBody } from './os-models.schema'
import { createTestOrg, createTestPlan, createTestDepartment, createTestUser, getAuthHeader } from '@/test/helpers'

const input = (departmentId: string, extra: Partial<CreateOSModelBody> = {}): CreateOSModelBody => ({
  name: 'Recálculo DAS', departmentId, priority: 'MEDIUM', visibleToClient: true, requiresCompetence: false,
  autoCompleteOnAllDelivered: false, usableStandalone: true, usableInProcess: false, isActive: true,
  documentRequests: [{ name: 'Extrato' }],
  documentDeliveries: [{ name: 'Guia', requiresPayment: true }],
  ...extra,
})

async function office() {
  const org = await createTestOrg((await createTestPlan()).id)
  const dept = await createTestDepartment(org.id)
  return { org, dept }
}

describe('insertOSModel', () => {
  it('insertOSModel inside a rolled-back transaction leaves nothing', async () => {
    const { org, dept } = await office()
    const rollback = new Error('rollback')
    await expect(prisma.$transaction(async (tx) => {
      await insertOSModel(tx, org.id, input(dept.id))
      throw rollback
    })).rejects.toBe(rollback)
    expect(await prisma.oSModel.count({ where: { organizationId: org.id } })).toBe(0)
  })

  it('insertOSModel validates the department with the transaction client', async () => {
    const { org } = await office()
    const created = await prisma.$transaction(async (tx) => {
      const dept = await tx.department.create({ data: { name: 'Fiscal na transação', organizationId: org.id } })
      return insertOSModel(tx, org.id, input(dept.id))
    })
    expect(created).toMatchObject({ name: 'Recálculo DAS', documentRequests: [{ name: 'Extrato' }] })
  })

  it('createOSModel waits while the office catalog lock is held', async () => {
    const { org, dept } = await office()
    let release!: () => void
    let locked = false
    const held = prisma.$transaction(async (tx) => {
      await lockOrgCatalog(tx, org.id)
      locked = true
      await new Promise<void>((r) => { release = r })
    })
    await vi.waitFor(() => expect(locked).toBe(true))
    let done = false
    const creating = createOSModel(org.id, input(dept.id)).then((m) => { done = true; return m })
    await new Promise((r) => setTimeout(r, 200))
    expect(done).toBe(false)
    release(); await held
    await expect(creating).resolves.toMatchObject({ name: 'Recálculo DAS' })
  })

  it('the screen keeps the same answers', async () => {
    const { org, dept } = await office()
    const other = await office()
    const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const auth = await getAuthHeader(admin.email, 'Test@1234')
    const das = await prisma.obligationType.create({ data: { code: `DAS-${org.id}`, name: 'DAS', organizationId: org.id } })
    const post = async (payload: object) => {
      const res = await app.inject({ method: 'POST', url: '/os-models', headers: { authorization: auth }, payload })
      return [res.statusCode, JSON.parse(res.body).message]
    }

    expect(await post(input(dept.id, { usableStandalone: false, usableInProcess: false }))).toEqual([422, 'Marque onde essa OS é usada'])
    expect(await post(input(dept.id, { documentDeliveries: [{ name: 'Guia', requiresPayment: true, obligationTypeId: das.id }] })))
      .toEqual([422, 'OS com robô precisa pedir competência'])
    expect(await post(input(other.dept.id))).toEqual([404, 'Departamento não encontrado'])
  })
})
