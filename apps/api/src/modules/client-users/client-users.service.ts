import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { AppError } from '@/errors/AppError'
import { hashPassword, passwordWrittenNow, refuseCurrentAccess, revokeSessions, sessionsEndNow } from '@/modules/auth/auth.service'
import { normalizarTelefoneBr } from '@/lib/phone'
import { closeOpenLinks, holdInvite, invitePortalUser, unusablePasswordHash } from '@/modules/password-links/password-links.service'
import type { CreateClientUserBody, UpdateClientUserBody } from './client-users.schema'
import { assertAccessesServed, assertClientUserChangeKeepsCoverage, lockClients } from '@/modules/clients/client-coverage'

const SELECT = {
  id: true, name: true, email: true, phone: true, isActive: true, createdAt: true,
  // Null: the person never created a password (the invite is pending)
  passwordSetAt: true,
  // An INVITE link that reached the person (unused invites are never purged): "Convite enviado"
  _count: { select: { passwordLinks: { where: { kind: 'INVITE' as const, deliveredAt: { not: null } } } } },
  // Already in the open batch of invites (waiting its turn)
  inviteRunRecipients: { where: { status: 'PENDING' as const, run: { status: { in: ['RUNNING' as const, 'PAUSED' as const] } } }, select: { id: true }, take: 1 },
  accesses: {
    select: {
      id: true,
      clientId: true,
      departmentId: true,
      client: { select: { id: true, name: true, isActive: true } },
      department: { select: { id: true, name: true } },
    },
  },
}

type ClientUserRow = Prisma.ClientUserGetPayload<{ select: typeof SELECT }>
function present(row: ClientUserRow) {
  const { passwordSetAt, _count, inviteRunRecipients, ...rest } = row
  return { ...rest, invitePending: passwordSetAt === null, inviteSent: _count.passwordLinks > 0, inviteQueued: inviteRunRecipients.length > 0 }
}

// Right after invitePortalUser/holdInvite the row read before them is stale: ask again whether an invite got there
async function inviteDelivered(clientUserId: string): Promise<boolean> {
  return (await prisma.passwordLink.count({ where: { clientUserId, kind: 'INVITE', deliveredAt: { not: null } } })) > 0
}

async function assertAccessesBelongToOrg(accesses: { clientId: string; departmentId: string }[], organizationId: string) {
  const clientIds = [...new Set(accesses.map((a) => a.clientId))]
  const departmentIds = [...new Set(accesses.map((a) => a.departmentId))]

  const [clients, departments] = await Promise.all([
    prisma.client.findMany({ where: { id: { in: clientIds }, organizationId }, select: { id: true } }),
    prisma.department.findMany({ where: { id: { in: departmentIds }, organizationId }, select: { id: true } }),
  ])

  if (clients.length !== clientIds.length) throw new AppError(404, 'Cliente não encontrado')
  if (departments.length !== departmentIds.length) throw new AppError(404, 'Departamento não encontrado')
}

export async function listClientUsers(organizationId: string) {
  const rows = await prisma.clientUser.findMany({
    where: { organizationId },
    select: SELECT,
    orderBy: { name: 'asc' },
  })
  return rows.map(present)
}

export async function getClientUserById(id: string, organizationId: string) {
  const clientUser = await prisma.clientUser.findFirst({ where: { id, organizationId }, select: SELECT })
  if (!clientUser) throw new AppError(404, 'Usuário de cliente não encontrado')
  return present(clientUser)
}

export async function createClientUser(organizationId: string, data: CreateClientUserBody) {
  const existing = await prisma.clientUser.findFirst({ where: { email: data.email, organizationId } })
  if (existing) throw new AppError(409, 'E-mail já cadastrado nesta organização')

  await assertAccessesBelongToOrg(data.accesses, organizationId)
  const passwordHash = data.password ? await hashPassword(data.password) : await unusablePasswordHash()

  const created = await prisma.$transaction(async (tx) => {
    await lockClients(tx, data.accesses.map((a) => a.clientId))
    await assertAccessesServed(tx, data.accesses)
    return tx.clientUser.create({
      data: {
        name: data.name,
        email: data.email,
        passwordHash,
        passwordSetAt: data.password ? new Date() : null,
        phone: data.phone ? normalizarTelefoneBr(data.phone) : null,
        isActive: data.isActive,
        organizationId,
        accesses: { create: data.accesses },
      },
      select: SELECT,
    })
  })
  // No password typed: invite to create one. Someone created deactivated keeps it waiting (pending in
  // the list) and gets it when reactivated.
  if (data.password) return present(created)
  if (!created.isActive) {
    await holdInvite({ clientUserId: created.id })
    return { ...present(created), invitePending: true, inviteSent: await inviteDelivered(created.id) }
  }
  const invite = await invitePortalUser(created.id)
  return { ...present(created), invitePending: true, ...(invite && { invite }), inviteSent: await inviteDelivered(created.id) }
}

export async function updateClientUser(id: string, organizationId: string, data: UpdateClientUserBody) {
  if (!(await prisma.clientUser.count({ where: { id, organizationId } }))) throw new AppError(404, 'Usuário de cliente não encontrado')

  if (data.email) {
    const existing = await prisma.clientUser.findFirst({ where: { email: data.email, organizationId, id: { not: id } } })
    if (existing) throw new AppError(409, 'E-mail já cadastrado nesta organização')
  }

  if (data.accesses) await assertAccessesBelongToOrg(data.accesses, organizationId)

  const { updated, endsSessions, invitePending } = await prisma.$transaction(async (tx) => {
    await lockClients(tx, await clientsTouchedBy(tx, id, data.accesses))
    // What changes is measured under the lock: another edit at the same time was already saved, or waits.
    // NO KEY: records that only point to the person, such as an invite being written, go on (until a new e-mail
    // is saved: a unique column raises the lock)
    await tx.$queryRaw`SELECT id FROM client_users WHERE id = ${id} FOR NO KEY UPDATE`
    const clientUser = await tx.clientUser.findFirst({ where: { id, organizationId } })
    if (!clientUser) throw new AppError(404, 'Usuário de cliente não encontrado')
    const emailChanged = !!data.email && data.email !== clientUser.email
    const reactivated = data.isActive === true && !clientUser.isActive
    // A new password or e-mail, or a deactivation, ends the sessions open in the portal
    const endsSessions = !!data.password || data.isActive === false || emailChanged
    if (data.accesses) await assertAccessesServed(tx, data.accesses)
    const currentAccesses = data.accesses
      ?? (await tx.clientUserAccess.findMany({ where: { clientUserId: id }, select: { clientId: true, departmentId: true } }))
    await assertClientUserChangeKeepsCoverage(tx, id, {
      accesses: currentAccesses,
      isActive: data.isActive ?? clientUser.isActive,
    })

    if (endsSessions) await refuseCurrentAccess(id)
    await tx.clientUser.update({
      where: { id },
      data: {
        name: data.name,
        email: data.email,
        phone: data.phone === undefined ? undefined : data.phone ? normalizarTelefoneBr(data.phone) : null,
        isActive: data.isActive,
        ...(data.password ? { passwordHash: await hashPassword(data.password), ...passwordWrittenNow() } : {}),
        ...(endsSessions && sessionsEndNow),
      },
    })

    if (data.accesses) {
      await tx.clientUserAccess.deleteMany({ where: { clientUserId: id } })
      await tx.clientUserAccess.createMany({ data: data.accesses.map((a) => ({ clientUserId: id, ...a })) })
    }

    // A password set by the office closes the invite still open; a link sent to the old address must
    // not set the password of the account now at the new one
    if (data.password || emailChanged) await closeOpenLinks({ clientUserId: id }, tx)
    const saved = await tx.clientUser.findUniqueOrThrow({ where: { id }, select: SELECT })
    return { updated: saved, endsSessions, invitePending: (emailChanged || reactivated) && clientUser.passwordSetAt === null }
  })
  if (endsSessions) await revokeSessions(id)
  // The invite still waiting goes (again) to the new address or to someone just reactivated, unless a
  // password was just set
  if (invitePending && !data.password && updated.isActive) {
    const invite = await invitePortalUser(id)
    return { ...present(updated), invitePending: true, ...(invite && { invite }), inviteSent: await inviteDelivered(id) }
  }
  return present(updated)
}

// Companies whose coverage a change of this client user can affect: the ones they access today plus
// the ones in the new access list.
async function clientsTouchedBy(
  tx: Prisma.TransactionClient,
  clientUserId: string,
  nextAccesses: { clientId: string }[] = [],
): Promise<string[]> {
  const current = await tx.clientUserAccess.findMany({ where: { clientUserId }, select: { clientId: true } })
  return [...current, ...nextAccesses].map((a) => a.clientId)
}

export async function deleteClientUser(id: string, organizationId: string) {
  const clientUser = await prisma.clientUser.findFirst({ where: { id, organizationId } })
  if (!clientUser) throw new AppError(404, 'Usuário de cliente não encontrado')

  await refuseCurrentAccess(id)
  const deactivated = await prisma.$transaction(async (tx) => {
    await lockClients(tx, await clientsTouchedBy(tx, id))
    await assertClientUserChangeKeepsCoverage(tx, id, { accesses: [], isActive: false })
    return tx.clientUser.update({ where: { id }, data: { isActive: false, ...sessionsEndNow }, select: SELECT })
  })
  await revokeSessions(id)
  return deactivated
}
