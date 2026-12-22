import { describe, it, expect, vi } from 'vitest'
import { app } from '@/test/setup'
import { prisma } from '@/lib/prisma'
import { lockOrgCatalog, type AssertCache } from '@/lib/catalog-lock'
import { assertDepartmentBelongsToOrg } from '@/modules/departments/departments.service'
import { createTemplate, insertTemplate, assertDeliveryObligations, type NewTemplate } from './recurring-templates.service'
import { createTestOrg, createTestPlan, createTestDepartment, createTestUser, getAuthHeader } from '@/test/helpers'

const input = (departmentId: string, extra: Partial<NewTemplate> = {}): NewTemplate => ({
  departmentId,
  title: 'Folha de pagamento',
  periodicity: 'MONTHLY', priority: 'MEDIUM',
  competenceMonthOffset: 1,
  dueDayOfPeriod: 15, dueMonthAnchor: 1,
  dueBusinessDayRoll: 'NONE',
  targetOffsetDays: 0,
  targetBusinessDayRoll: 'NONE',
  generationMonthOffset: 1,
  generationDayOfPeriod: 20,
  autoCompleteOnAllActivitiesDone: false,
  notifyViaWhatsapp: true,
  notifyViaEmail: false,
  visibleToClient: true,
  isActive: true,
  documentRequests: [{ name: 'Ponto' }],
  documentDeliveries: [{ name: 'Resumo', requiresPayment: false }],
  ...extra,
})

async function office() {
  const org = await createTestOrg((await createTestPlan()).id)
  const dept = await createTestDepartment(org.id)
  return { org, dept }
}

const emptyCache = (): AssertCache => ({ departments: new Set(), obligations: new Set() })

describe('insertTemplate', () => {
  it('insertTemplate inside a rolled-back transaction leaves nothing', async () => {
    const { org, dept } = await office()
    const rollback = new Error('rollback')
    await expect(prisma.$transaction(async (tx) => {
      await insertTemplate(tx, org.id, input(dept.id))
      throw rollback
    })).rejects.toBe(rollback)
    expect(await prisma.recurringTaskTemplate.count({ where: { organizationId: org.id } })).toBe(0)
  })

  it('insertTemplate validates the department with the transaction client', async () => {
    const { org } = await office()
    const created = await prisma.$transaction(async (tx) => {
      const dept = await tx.department.create({ data: { name: 'Fiscal na transação', organizationId: org.id } })
      return insertTemplate(tx, org.id, input(dept.id))
    })
    expect(created).toMatchObject({ title: 'Folha de pagamento', documentRequests: [{ name: 'Ponto' }] })
  })

  it('createTemplate waits while the office catalog lock is held', async () => {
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
    const creating = createTemplate(org.id, input(dept.id)).then((t) => { done = true; return t })
    await new Promise((r) => setTimeout(r, 200))
    expect(done).toBe(false)
    release(); await held
    await expect(creating).resolves.toMatchObject({ title: 'Folha de pagamento' })
  })

  it('the screen keeps the same answers', async () => {
    const { org, dept } = await office()
    const other = await office()
    const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const auth = await getAuthHeader(admin.email, 'Test@1234')
    const foreign = await prisma.obligationType.create({ data: { code: `PRIV-${other.org.id}`, name: 'Privada', organizationId: other.org.id } })
    const post = async (payload: object) => {
      const res = await app.inject({ method: 'POST', url: '/recurring-templates', headers: { authorization: auth }, payload })
      return [res.statusCode, JSON.parse(res.body).message]
    }

    expect(await post(input(dept.id, { periodicity: 'WEEKLY', dueDayOfPeriod: 8 })))
      .toEqual([400, 'Periodicidade semanal: dia do vencimento deve ser de 1 (segunda) a 7 (domingo)'])
    expect(await post(input(other.dept.id))).toEqual([404, 'Departamento não encontrado'])
    expect(await post(input(dept.id, { documentDeliveries: [{ name: 'Guia', requiresPayment: true, obligationTypeId: foreign.id }] })))
      .toEqual([404, 'Obrigação não encontrada'])
  })

  it('with a cache, the same department is read once per transaction', async () => {
    const { org } = await office()
    const dept = await createTestDepartment(org.id)
    const cache = emptyCache()
    await assertDepartmentBelongsToOrg(dept.id, org.id, prisma, cache)
    expect(cache.departments.has(dept.id)).toBe(true)
    // Gone now: a second lookup would fail, so passing proves it was not read again
    await prisma.department.delete({ where: { id: dept.id } })
    await expect(assertDepartmentBelongsToOrg(dept.id, org.id, prisma, cache)).resolves.toBeUndefined()
    await expect(assertDepartmentBelongsToOrg(dept.id, org.id, prisma)).rejects.toMatchObject({ statusCode: 404 })
  })

  it('with a cache, the same robot type is read once per transaction', async () => {
    const { org } = await office()
    const das = await prisma.obligationType.create({ data: { code: `DAS-${org.id}`, name: 'DAS', organizationId: org.id } })
    const cache = emptyCache()
    await assertDeliveryObligations([{ obligationTypeId: das.id }], org.id, prisma, cache)
    await prisma.obligationType.update({ where: { id: das.id }, data: { isActive: false } })
    await expect(assertDeliveryObligations([{ obligationTypeId: das.id }], org.id, prisma, cache)).resolves.toBeUndefined()
    await expect(assertDeliveryObligations([{ obligationTypeId: das.id }], org.id, prisma)).rejects.toMatchObject({ statusCode: 404 })
  })
})
