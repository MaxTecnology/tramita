import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { phoneToSave } from '@/lib/phone'
import { AppError } from '@/errors/AppError'
import { hashPassword, generateRandomPassword, passwordWrittenNow, refuseCurrentAccess, revokeSessions, sessionsEndNow } from '@/modules/auth/auth.service'
import { closeOpenLinks, sendInvite, unusablePasswordHash } from '@/modules/password-links/password-links.service'
import type { CreateUserBody, UpdateUserBody, UpdateMyProfileBody } from './users.schema'

const SELECT = {
  id: true, name: true, email: true, role: true, phone: true, isActive: true, createdAt: true,
  seesDepartmentWork: true,
  // Null: the person never created a password (the invite is pending)
  passwordSetAt: true,
  departments: { select: { department: { select: { id: true, name: true } } }, orderBy: { department: { name: 'asc' } } },
} satisfies Prisma.UserSelect

type UserRow = Prisma.UserGetPayload<{ select: typeof SELECT }>

// API shape: departments as a flat { id, name } list
function present(user: UserRow) {
  const { departments, passwordSetAt, ...rest } = user
  return { ...rest, invitePending: passwordSetAt === null, departments: departments.map((d) => d.department) }
}

async function assertDepartmentsOfOrg(db: Prisma.TransactionClient | typeof prisma, organizationId: string, departmentIds: string[]) {
  const unique = [...new Set(departmentIds)]
  const found = await db.department.count({ where: { id: { in: unique }, organizationId } })
  if (found !== unique.length) throw new AppError(400, 'Departamento inválido')
  return unique
}

export async function listUsers(organizationId: string, status: 'active' | 'inactive' = 'active') {
  const users = await prisma.user.findMany({
    where: { organizationId, isActive: status === 'active' },
    select: SELECT,
    orderBy: { createdAt: 'asc' },
  })
  return users.map(present)
}

export async function listUserOptions(
  organizationId: string,
  departmentId?: string,
): Promise<{ id: string; name: string; role: string; departmentIds: string[] }[]> {
  const users = await prisma.user.findMany({
    where: {
      organizationId,
      isActive: true,
      // Responsible pickers: only who belongs to the department (admins are exempt)
      ...(departmentId ? { OR: [{ role: 'ORG_ADMIN' }, { departments: { some: { departmentId } } }] } : {}),
    },
    select: { id: true, name: true, role: true, departments: { select: { departmentId: true } } },
    orderBy: { name: 'asc' },
  })
  return users.map(({ departments, ...u }) => ({ ...u, departmentIds: departments.map((d) => d.departmentId) }))
}

// The e-mail is unique: a check before writing still races with another request, so the unique
// index has the last word and its error becomes the same 409
function rethrowEmailTaken(err: unknown): never {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new AppError(409, 'E-mail já cadastrado')
  throw err
}

export async function createUser(organizationId: string, data: CreateUserBody) {
  const existing = await prisma.user.findUnique({ where: { email: data.email } })
  if (existing) throw new AppError(409, 'E-mail já cadastrado')
  if (!data.departmentIds?.length) throw new AppError(400, 'Selecione pelo menos um departamento')
  const departmentIds = await assertDepartmentsOfOrg(prisma, organizationId, data.departmentIds)

  // Temporary password: shown once in the answer, never stored in clear nor listed again
  const temporaryPassword = data.access === 'password' ? generateRandomPassword() : null
  const created = present(await prisma.user.create({
    data: {
      name: data.name,
      email: data.email,
      passwordHash: temporaryPassword ? await hashPassword(temporaryPassword) : await unusablePasswordHash(),
      passwordSetAt: temporaryPassword ? new Date() : null,
      role: data.role,
      phone: phoneToSave(data.phone, null),
      seesDepartmentWork: data.seesDepartmentWork ?? true,
      organizationId,
      departments: { create: departmentIds.map((departmentId) => ({ departmentId })) },
    },
    select: SELECT,
  }).catch(rethrowEmailTaken))
  if (temporaryPassword) return { ...created, temporaryPassword }
  const invite = await sendInvite({ userId: created.id }) // never throws: a failure comes back as not sent
  return { ...created, invitePending: true, invite }
}

// Brings back a deactivated team member, with the departments they had
export async function reactivateUser(id: string, organizationId: string) {
  const user = await prisma.user.findFirst({ where: { id, organizationId, role: { in: ['ORG_MANAGER', 'ORG_MEMBER'] } } })
  if (!user) throw new AppError(404, 'Usuário não encontrado')
  if (user.isActive) throw new AppError(409, 'Usuário já está ativo')
  return present(await prisma.user.update({ where: { id }, data: { isActive: true }, select: SELECT }))
}

export async function updateUser(id: string, organizationId: string, data: UpdateUserBody) {
  if (!(await prisma.user.count({ where: { id, organizationId, isActive: true } }))) throw new AppError(404, 'Usuário não encontrado')
  const { departmentIds, phone, ...fields } = data

  const { updated, endsSessions, invitePending } = await prisma.$transaction(async (tx) => {
    const next = departmentIds && await assertDepartmentsOfOrg(tx, organizationId, departmentIds)
    // Nobody makes them responsible (lockUsersForShare) in a department being removed, and nobody deactivates them.
    // What changes is measured under the lock: another edit at the same time was already saved, or waits.
    // NO KEY: records that only point to the person, such as an invite being written, go on (until a new e-mail
    // is saved: a unique column raises the lock)
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${id} FOR NO KEY UPDATE`
    const user = await tx.user.findFirst({ where: { id, organizationId, isActive: true } })
    if (!user) throw new AppError(404, 'Usuário não encontrado')
    const emailChanged = data.email !== undefined && data.email !== user.email
    const endsSessions = (fields.role !== undefined && fields.role !== user.role) || emailChanged

    if (next) {
      const removed = await tx.userDepartment.findMany({
        where: { userId: id, departmentId: { notIn: next } },
        select: { departmentId: true, department: { select: { name: true } } },
      })
      for (const r of removed) {
        const responsible = await tx.clientAssignment.count({ where: { userId: id, departmentId: r.departmentId, client: { isActive: true } } })
        if (responsible > 0) {
          throw new AppError(409, `Transfira as responsabilidades antes de tirar ${user.name} do departamento ${r.department.name}`)
        }
      }
      await tx.userDepartment.deleteMany({ where: { userId: id, departmentId: { notIn: next } } })
      await tx.userDepartment.createMany({ data: next.map((departmentId) => ({ userId: id, departmentId })), skipDuplicates: true })
    }
    // A link sent to the old address must not set the password of the account now at the new one
    if (emailChanged) await closeOpenLinks({ userId: id }, tx)
    if (endsSessions) await refuseCurrentAccess(id)
    const saved = await tx.user.update({ where: { id }, data: { ...fields, phone: phoneToSave(phone, user.phone), ...(endsSessions && sessionsEndNow) }, select: SELECT })
    return { updated: present(saved), endsSessions, invitePending: emailChanged && user.passwordSetAt === null }
  }).catch(rethrowEmailTaken)
  // A new role or e-mail takes effect now: the sessions issued before end
  if (endsSessions) await revokeSessions(id)
  // The invite still waiting goes again, to the new address
  if (invitePending) {
    const invite = await sendInvite({ userId: id })
    return { ...updated, invitePending: true, invite }
  }
  return updated
}

export async function deleteUser(id: string, organizationId: string) {
  const user = await prisma.user.findFirst({ where: { id, organizationId, isActive: true } })
  if (!user) throw new AppError(404, 'Usuário não encontrado')

  await refuseCurrentAccess(id)
  const deactivated = await prisma.$transaction(async (tx) => {
    // Exclusive lock on this user: a client form or transfer making them responsible right now
    // (lockUsersForShare) finishes first and is counted below, or waits and sees them inactive.
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${id} FOR UPDATE`
    // I2: todo departamento que atende um cliente ativo precisa ter responsável ativo.
    const responsibilities = await tx.clientAssignment.count({ where: { userId: id, client: { isActive: true } } })
    if (responsibilities > 0) {
      throw new AppError(
        409,
        `${user.name} é responsável por ${responsibilities} cliente(s)/departamento(s). Defina outro responsável antes de desativar.`,
      )
    }
    return present(await tx.user.update({ where: { id }, data: { isActive: false, ...sessionsEndNow }, select: SELECT }))
  })
  await revokeSessions(id)
  return deactivated
}

export async function getMyProfile(id: string) {
  const user = await prisma.user.findUnique({ where: { id }, select: SELECT })
  if (!user) throw new AppError(404, 'Usuário não encontrado')
  return present(user)
}

export async function updateMyProfile(id: string, data: UpdateMyProfileBody) {
  const user = await prisma.user.findUnique({ where: { id } })
  if (!user) throw new AppError(404, 'Usuário não encontrado')
  return present(await prisma.user.update({ where: { id }, data: { ...data, phone: phoneToSave(data.phone, user.phone) }, select: SELECT }))
}

export async function resetUserPassword(id: string, organizationId?: string) {
  const user = await prisma.user.findFirst({
    where: {
      id,
      isActive: true,
      ...(organizationId
        ? { organizationId, role: { in: ['ORG_MANAGER', 'ORG_MEMBER'] } }
        : {}),
    },
  })
  if (!user) throw new AppError(404, 'Usuário não encontrado')

  const temporaryPassword = generateRandomPassword()
  const passwordHash = await hashPassword(temporaryPassword)
  await refuseCurrentAccess(id)
  // Together: a link used at this same moment cannot overwrite the password the admin is about to pass on
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id }, data: { passwordHash, ...passwordWrittenNow() } })
    await closeOpenLinks({ userId: id }, tx)
  })
  await revokeSessions(id)
  return { id: user.id, name: user.name, email: user.email, temporaryPassword }
}
