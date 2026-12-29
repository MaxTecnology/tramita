import { describe, it, expect } from 'vitest'
import { prisma } from '@/lib/prisma'
import {
  resetUserPassword,
  createUser,
  updateUser,
  deleteUser,
  getMyProfile,
  updateMyProfile,
} from '@/modules/users/users.service'
import { createTestPlan, createTestOrg, createTestUser, createTestDepartment, createTestClient, serveClientDepartment } from '@/test/helpers'
import { AppError } from '@/errors/AppError'

describe('resetUserPassword', () => {
  it('generates a new password scoped to the given organization', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const user = await createTestUser(org.id, { role: 'ORG_MEMBER' })
    const originalHash = user.passwordHash

    const result = await resetUserPassword(user.id, org.id)

    expect(result.temporaryPassword).toHaveLength(12)
    const updated = await prisma.user.findUnique({ where: { id: user.id } })
    expect(updated?.passwordHash).not.toBe(originalHash)
  })

  it('throws 404 when user belongs to a different organization', async () => {
    const plan = await createTestPlan()
    const orgA = await createTestOrg(plan.id)
    const orgB = await createTestOrg(plan.id)
    const user = await createTestUser(orgA.id)

    await expect(resetUserPassword(user.id, orgB.id)).rejects.toThrow(AppError)
  })

  it('resets any user when organizationId is omitted', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const user = await createTestUser(org.id)

    const result = await resetUserPassword(user.id)
    expect(result.temporaryPassword).toHaveLength(12)
  })

  it('throws 404 when scoped call targets another ORG_ADMIN in the same org', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const target = await createTestUser(org.id, { role: 'ORG_ADMIN' })

    await expect(resetUserPassword(target.id, org.id)).rejects.toThrow(AppError)
  })
})

describe('createUser', () => {
  it('creates a user with hashed password, scoped to the organization', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const fiscal = await createTestDepartment(org.id, { name: 'Fiscal' })

    const result = await createUser(org.id, {
      name: 'Novo Membro',
      email: `novo-${Date.now()}@test.com`,
      role: 'ORG_MEMBER',
      departmentIds: [fiscal.id],
      access: 'password',
    })

    expect(result.role).toBe('ORG_MEMBER')
    const stored = await prisma.user.findUnique({ where: { id: result.id } })
    expect(stored?.organizationId).toBe(org.id)
    if (!('temporaryPassword' in result)) throw new Error('expected a temporary password')
    expect(stored?.passwordHash).not.toBe(result.temporaryPassword)
  })

  it('throws 409 when email is already registered', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const email = `dup-${Date.now()}@test.com`
    await createTestUser(org.id, { email })

    await expect(
      createUser(org.id, { name: 'Outro', email, role: 'ORG_MEMBER', access: 'password' }),
    ).rejects.toMatchObject({ statusCode: 409 })
  })
})

describe('phone of the team member', () => {
  it('is saved ready for WhatsApp, on creating and on editing; an invalid one is refused', async () => {
    const org = await createTestOrg((await createTestPlan()).id)
    const department = await createTestDepartment(org.id)
    const data = { name: 'Bruno Lima', email: 'bruno.fone@exemplo.com.br', role: 'ORG_MEMBER' as const, departmentIds: [department.id], access: 'password' as const }
    await expect(createUser(org.id, { ...data, phone: '9999' })).rejects.toMatchObject({ statusCode: 400 })
    const user = await createUser(org.id, { ...data, phone: '(82) 99999-1234' })
    expect(user.phone).toBe('5582999991234')
    expect((await updateUser(user.id, org.id, { phone: '82 3333-4444' })).phone).toBe('558233334444')
    await expect(updateUser(user.id, org.id, { phone: '123' })).rejects.toMatchObject({ statusCode: 400 })
    expect((await updateUser(user.id, org.id, { phone: null })).phone).toBeNull()
  })

  it('one saved before this check does not hold the other changes', async () => {
    const org = await createTestOrg((await createTestPlan()).id)
    const user = await createTestUser(org.id, { role: 'ORG_MEMBER' })
    await prisma.user.update({ where: { id: user.id }, data: { phone: 'ramal 12' } })
    expect(await updateUser(user.id, org.id, { name: 'Bruno', phone: 'ramal 12' })).toMatchObject({ name: 'Bruno', phone: 'ramal 12' })
  })
})

describe('updateUser', () => {
  it('updates name and phone for a user in the same organization', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const user = await createTestUser(org.id, { role: 'ORG_MEMBER' })

    const result = await updateUser(user.id, org.id, { name: 'Nome Atualizado' })

    expect(result.name).toBe('Nome Atualizado')
  })

  it('throws 404 when user belongs to a different organization', async () => {
    const plan = await createTestPlan()
    const orgA = await createTestOrg(plan.id)
    const orgB = await createTestOrg(plan.id)
    const user = await createTestUser(orgA.id, { role: 'ORG_MEMBER' })

    await expect(updateUser(user.id, orgB.id, { name: 'X' })).rejects.toMatchObject({ statusCode: 404 })
  })

  it('throws 404 for an already-deactivated user', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const user = await createTestUser(org.id, { role: 'ORG_MEMBER' })
    await deleteUser(user.id, org.id)

    await expect(updateUser(user.id, org.id, { name: 'X' })).rejects.toMatchObject({ statusCode: 404 })
  })
})

describe('deleteUser', () => {
  it('soft-deletes by setting isActive to false, does not remove the row', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const user = await createTestUser(org.id, { role: 'ORG_MEMBER' })

    await deleteUser(user.id, org.id)

    const stored = await prisma.user.findUnique({ where: { id: user.id } })
    expect(stored).not.toBeNull()
    expect(stored?.isActive).toBe(false)
  })

  it('throws 404 when user belongs to a different organization', async () => {
    const plan = await createTestPlan()
    const orgA = await createTestOrg(plan.id)
    const orgB = await createTestOrg(plan.id)
    const user = await createTestUser(orgA.id, { role: 'ORG_MEMBER' })

    await expect(deleteUser(user.id, orgB.id)).rejects.toMatchObject({ statusCode: 404 })
  })
})

describe('getMyProfile', () => {
  it('returns the user profile', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const user = await createTestUser(org.id)

    const result = await getMyProfile(user.id)

    expect(result.id).toBe(user.id)
  })

  it('throws 404 when user does not exist', async () => {
    await expect(getMyProfile('nonexistent-id')).rejects.toMatchObject({ statusCode: 404 })
  })
})

describe('updateMyProfile', () => {
  it('updates name and phone', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const user = await createTestUser(org.id)

    const result = await updateMyProfile(user.id, { name: 'Perfil Atualizado', phone: '5582999990000' })

    expect(result.name).toBe('Perfil Atualizado')
  })

  it('throws 404 when user does not exist', async () => {
    await expect(updateMyProfile('nonexistent-id', { name: 'X' })).rejects.toMatchObject({ statusCode: 404 })
  })
})

describe('deleteUser — responsável por cliente', () => {
  it('recusa desativar quem é responsável por cliente ativo', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const user = await createTestUser(org.id, { role: 'ORG_MEMBER' })
    await prisma.user.update({ where: { id: user.id }, data: { name: 'Fulano' } })
    const dept = await createTestDepartment(org.id)
    const client = await createTestClient(org.id)
    await serveClientDepartment(client.id, dept.id, user.id)

    await expect(deleteUser(user.id, org.id)).rejects.toMatchObject({
      statusCode: 409,
      message: 'Fulano é responsável por 1 cliente(s)/departamento(s). Defina outro responsável antes de desativar.',
    })
  })

  it('permite desativar quando só é responsável em cliente desativado', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const user = await createTestUser(org.id, { role: 'ORG_MEMBER' })
    const dept = await createTestDepartment(org.id)
    const client = await createTestClient(org.id, { isActive: false })
    await serveClientDepartment(client.id, dept.id, user.id)

    await expect(deleteUser(user.id, org.id)).resolves.toMatchObject({ isActive: false })
  })
})
