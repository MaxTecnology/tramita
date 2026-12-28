import type { InAppType, Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { AppError } from '@/errors/AppError'
import { publishInboxEvent } from '@/lib/sse'
import type { ListNotificationsQuery } from './inbox.schema'

// Whose inbox: an office user or a client user (from the token role)
export type Recipient = { kind: 'user' | 'clientUser'; id: string }

const recipientWhere = (r: Recipient): Prisma.InAppNotificationWhereInput =>
  r.kind === 'user' ? { recipientUserId: r.id } : { recipientClientUserId: r.id }

export interface NotifyInput {
  organizationId: string
  type: InAppType
  title: string
  body: string
  link: string
  refs?: { taskId?: string; boardId?: string; requestId?: string; approvalId?: string; protocolId?: string; clientId?: string }
  actorName?: string
  to: { userIds?: string[]; clientUserIds?: string[] }
  exclude?: { userId?: string; clientUserId?: string }
}

// One row per recipient, always written (independent of the WhatsApp/e-mail toggles). Whoever caused
// the event is never notified about it.
export async function notifyInApp(input: NotifyInput): Promise<number> {
  const saved = await saveInApp(prisma, input)
  await ringInApp(saved)
  return saved.length
}

type SavedNotice = { id: string; to: Recipient; title: string; body: string; link: string }

// The rows alone, for who writes them together with something else; ringInApp goes after the commit
export async function saveInApp(db: Prisma.TransactionClient, input: NotifyInput): Promise<SavedNotice[]> {
  const wanted = [...new Set(input.to.userIds ?? [])].filter((id) => id && id !== input.exclude?.userId)
  // Former staff (deactivated) never get new notifications
  const userIds = wanted.length === 0 ? [] : (await db.user.findMany({
    where: { id: { in: wanted }, organizationId: input.organizationId, isActive: true },
    select: { id: true },
  })).map((u) => u.id)
  const clientUserIds = [...new Set(input.to.clientUserIds ?? [])].filter((id) => id && id !== input.exclude?.clientUserId)
  const common = {
    organizationId: input.organizationId, type: input.type, title: input.title, body: input.body, link: input.link,
    actorName: input.actorName ?? null, ...input.refs,
  }
  const data = [
    ...userIds.map((recipientUserId) => ({ ...common, recipientUserId })),
    ...clientUserIds.map((recipientClientUserId) => ({ ...common, recipientClientUserId })),
  ]
  if (data.length === 0) return []
  const created = await db.inAppNotification.createManyAndReturn({
    data,
    select: { id: true, recipientUserId: true, recipientClientUserId: true },
  })
  return created.map((n) => ({
    id: n.id, title: input.title, body: input.body, link: input.link,
    to: n.recipientUserId ? { kind: 'user', id: n.recipientUserId } : { kind: 'clientUser', id: n.recipientClientUserId ?? '' },
  }))
}

// Bell rings in real time for whoever has the app open
export async function ringInApp(saved: SavedNotice[]): Promise<void> {
  await Promise.all(saved.map(({ to, ...notice }) => publishInboxEvent(to, notice)))
}

// Active client users with access to the company AND the department of the item
export async function clientUsersFor(clientId: string, departmentId: string | null): Promise<string[]> {
  if (!departmentId) return []
  const rows = await prisma.clientUserAccess.findMany({
    where: { clientId, departmentId, clientUser: { isActive: true } },
    select: { clientUserId: true },
  })
  return [...new Set(rows.map((r) => r.clientUserId))]
}

export async function listNotifications(recipient: Recipient, query: ListNotificationsQuery) {
  const limit = query.limit ?? 20
  const q = query.q?.trim()
  const rows = await prisma.inAppNotification.findMany({
    where: {
      ...recipientWhere(recipient),
      ...(query.status === 'read' ? { readAt: { not: null } } : query.status === 'unread' ? { readAt: null } : {}),
      ...(query.type ? { type: query.type } : {}),
      ...(query.clientId ? { clientId: query.clientId } : {}),
      ...(query.from || query.to
        ? { createdAt: { ...(query.from ? { gte: new Date(`${query.from}T00:00:00.000Z`) } : {}), ...(query.to ? { lte: new Date(`${query.to}T23:59:59.999Z`) } : {}) } }
        : {}),
      ...(q ? { OR: [{ title: { contains: q, mode: 'insensitive' } }, { body: { contains: q, mode: 'insensitive' } }] } : {}),
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  })
  const hasMore = rows.length > limit
  const items = hasMore ? rows.slice(0, limit) : rows
  return { items, nextCursor: hasMore ? items[items.length - 1].id : null }
}

export async function countUnread(recipient: Recipient): Promise<number> {
  return prisma.inAppNotification.count({ where: { ...recipientWhere(recipient), readAt: null } })
}

export async function setRead(recipient: Recipient, id: string, read: boolean) {
  const { count } = await prisma.inAppNotification.updateMany({
    where: { id, ...recipientWhere(recipient) },
    data: { readAt: read ? new Date() : null },
  })
  if (count === 0) throw new AppError(404, 'Notificação não encontrada')
  await publishInboxEvent(recipient) // other open tabs of the same person
}

export async function readAll(recipient: Recipient): Promise<number> {
  const { count } = await prisma.inAppNotification.updateMany({ where: { ...recipientWhere(recipient), readAt: null }, data: { readAt: new Date() } })
  await publishInboxEvent(recipient)
  return count
}

export async function readByTask(recipient: Recipient, taskId: string): Promise<number> {
  // Opening a conversation reads its messages — not the approval/document notices of that task
  const { count } = await prisma.inAppNotification.updateMany({
    where: { ...recipientWhere(recipient), taskId, type: 'TASK_COMMENT', readAt: null },
    data: { readAt: new Date() },
  })
  if (count > 0) await publishInboxEvent(recipient)
  return count
}

export async function readByRequest(recipient: Recipient, requestId: string): Promise<number> {
  // Same rule as readByTask: only the messages, not the status notices of the request
  const { count } = await prisma.inAppNotification.updateMany({
    where: { ...recipientWhere(recipient), requestId, type: 'REQUEST_COMMENT', readAt: null },
    data: { readAt: new Date() },
  })
  if (count > 0) await publishInboxEvent(recipient)
  return count
}
