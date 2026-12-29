import type { InAppType, Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { AppError } from '@/errors/AppError'
import { logger } from '@/lib/logger'
import type { ClientEvent } from '@/lib/push-text'
import { CLIENT_PUSH, pushQueue, queueNotice, saveNotice } from '@/lib/queue'
import { publishInboxEvent } from '@/lib/sse'
import type { ListNotificationsQuery } from './inbox.schema'

// Whose inbox: an office user or a client user (from the token role)
export type Recipient = { kind: 'user' | 'clientUser'; id: string }

const recipientWhere = (r: Recipient): Prisma.InAppNotificationWhereInput =>
  r.kind === 'user' ? { recipientUserId: r.id } : { recipientClientUserId: r.id }

interface NoticeContent {
  organizationId: string
  type: InAppType
  title: string
  body: string
  link: string
  refs?: { taskId?: string; boardId?: string; requestId?: string; approvalId?: string; protocolId?: string; clientId?: string }
  actorName?: string
  // Told together: the history says which
  taskIds?: string[]
  exclude?: { userId?: string; clientUserId?: string }
}

// To the client it also goes to the phone, with the text of the event
export type NotifyInput = NoticeContent & ({ to: { userIds: string[] } } | { to: { clientUserIds: string[] }; event: ClientEvent })

// One row per recipient, always written (independent of the WhatsApp/e-mail toggles). Whoever caused
// the event is never notified about it.
export async function notifyInApp(input: NotifyInput): Promise<number> {
  // The bell and the push to the phone exist together or not at all
  const saved = await prisma.$transaction((tx) => saveInApp(tx, input))
  await ringInApp(saved)
  return saved.length
}

type SavedNotice = { pushNoticeId?: string; id: string; to: Recipient; title: string; body: string; link: string }

// The rows alone, for who writes them together with something else; ringInApp goes after the commit
export async function saveInApp(db: Prisma.TransactionClient, input: NotifyInput): Promise<SavedNotice[]> {
  const wanted = [...new Set('userIds' in input.to ? input.to.userIds : [])].filter((id) => id && id !== input.exclude?.userId)
  // Former staff (deactivated) never get new notifications
  const userIds = wanted.length === 0 ? [] : (await db.user.findMany({
    where: { id: { in: wanted }, organizationId: input.organizationId, isActive: true },
    select: { id: true },
  })).map((u) => u.id)
  const clientUserIds = [...new Set('clientUserIds' in input.to ? input.to.clientUserIds : [])].filter((id) => id && id !== input.exclude?.clientUserId)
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
  const pushes = 'event' in input ? await savePushes(db, input, input.event, created) : new Map<string, string>()
  return created.map((n) => ({
    pushNoticeId: pushes.get(n.id),
    id: n.id, title: input.title, body: input.body, link: input.link,
    to: n.recipientUserId ? { kind: 'user', id: n.recipientUserId } : { kind: 'clientUser', id: n.recipientClientUserId ?? '' },
  }))
}

// One push per person who has a phone to receive it. Most have none: nothing is queued for them
async function savePushes(db: Prisma.TransactionClient, input: NoticeContent, event: ClientEvent, rows: { id: string; recipientClientUserId: string | null }[]): Promise<Map<string, string>> {
  const people = rows.flatMap((r) => r.recipientClientUserId ?? [])
  const withPhone = new Set((await db.clientDevice.findMany({
    where: { clientUserId: { in: people }, pushToken: { not: null }, endedAt: null }, distinct: ['clientUserId'], select: { clientUserId: true },
  })).map((d) => d.clientUserId))
  const ids = new Map<string, string>()
  for (const { id, recipientClientUserId } of rows) {
    if (!recipientClientUserId || !withPhone.has(recipientClientUserId)) continue
    ids.set(id, await saveNotice(db, {
      event: CLIENT_PUSH, organizationId: input.organizationId, clientId: input.refs?.clientId, taskId: input.refs?.taskId, taskIds: input.taskIds, requestId: input.refs?.requestId,
      metadata: {}, push: { event, clientUserId: recipientClientUserId, notificationId: id, link: input.link },
    }))
  }
  return ids
}

// Bell rings in real time for whoever has the portal open, and the phones are next
export async function ringInApp(saved: SavedNotice[]): Promise<void> {
  await Promise.all(saved.map(async ({ to, pushNoticeId, ...notice }) => {
    await publishInboxEvent(to, notice)
    if (pushNoticeId) {
      await queueNotice(pushNoticeId, 0, pushQueue).catch((err: unknown) => {
        logger.warn({ noticeId: pushNoticeId, error: err instanceof Error ? err.name : 'unknown' }, 'push not queued now; the worker will find it')
      })
    }
  }))
}

// Active client users with access to the company AND the department of the item; none when the company was
// deactivated (nothing goes out to it any more)
export async function clientUsersFor(clientId: string, departmentId: string | null): Promise<string[]> {
  if (!departmentId) return []
  const rows = await prisma.clientUserAccess.findMany({
    where: { clientId, departmentId, client: { isActive: true }, clientUser: { isActive: true } },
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
