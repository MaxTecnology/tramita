import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { getClientAccessScope } from '@/modules/client-users/client-access'
import { clientRequestLink, clientTaskLink } from '@/modules/inbox/inbox-events'
import { unreadByTask } from './portal-overview.service'

// Most recent conversations shown; the older ones stay reachable from their task or request
const MAX_CONVERSATIONS = 100

const SHOWN_MESSAGE = { deletedAt: null } as const
// Office-only notes never reach the client
const SHOWN_TASK_MESSAGE = { ...SHOWN_MESSAGE, isInternal: false } as const

const authorSelect = {
  content: true, createdAt: true, authorType: true,
  user: { select: { name: true } },
  client: { select: { name: true } },
} as const

interface MessageRow {
  content: string
  createdAt: Date
  authorType: 'USER' | 'CLIENT'
  user: { name: string } | null
  client: { name: string } | null
}

function presentMessage(m: MessageRow | undefined) {
  if (!m) return null
  const fromClient = m.authorType === 'CLIENT'
  return {
    content: m.content,
    authorName: (fromClient ? m.client?.name : m.user?.name) ?? (fromClient ? 'Cliente' : 'Escritório'),
    fromClient,
    createdAt: m.createdAt.toISOString(),
  }
}

const toCompetence = (d: Date | null) => d?.toISOString().slice(0, 7) ?? null

async function unreadByRequest(clientUserId: string, requestIds: string[]): Promise<Map<string, number>> {
  if (requestIds.length === 0) return new Map()
  const rows = await prisma.inAppNotification.groupBy({
    by: ['requestId'],
    where: { recipientClientUserId: clientUserId, type: 'REQUEST_COMMENT', readAt: null, requestId: { in: requestIds } },
    _count: { _all: true },
  })
  return new Map(rows.map((r) => [r.requestId ?? '', r._count._all]))
}

// Every conversation of the company this person may see, newest message first. `include` brings one
// conversation even without messages yet: the client is about to write the first one.
export async function listConversations(
  organizationId: string,
  clientId: string,
  clientUserId: string,
  include: { taskId?: string; requestId?: string } = {},
) {
  const scope = await getClientAccessScope(clientUserId)
  const departmentIds = [...(scope.departmentIdsByClient.get(clientId) ?? [])]
  if (departmentIds.length === 0) return { items: [], hasMore: false }

  const taskAccess: Prisma.TaskWhereInput = {
    visibleToClient: true, departmentId: { in: departmentIds }, column: { board: { organizationId, clientId } },
  }
  const requestAccess: Prisma.RequestWhereInput = { organizationId, clientId, departmentId: { in: departmentIds } }

  const [taskRows, requestRows] = await Promise.all([
    prisma.comment.groupBy({
      by: ['taskId'],
      where: {
        ...SHOWN_TASK_MESSAGE,
        task: {
          ...taskAccess,
          column: { board: { organizationId, clientId, isActive: true } },
          // Same rule as "Enviar documentos": a disregarded month is not shown to the client
          NOT: { status: 'DISREGARDED', column: { board: { type: { not: 'PROCESS' } } } },
        },
      },
      _max: { createdAt: true },
      orderBy: { _max: { createdAt: 'desc' } },
      take: MAX_CONVERSATIONS + 1,
    }),
    prisma.requestComment.groupBy({
      by: ['requestId'],
      where: { ...SHOWN_MESSAGE, request: requestAccess },
      _max: { createdAt: true },
      orderBy: { _max: { createdAt: 'desc' } },
      take: MAX_CONVERSATIONS + 1,
    }),
  ])

  const recent = [
    ...taskRows.map((r) => ({ taskId: r.taskId, requestId: null, at: r._max.createdAt?.getTime() ?? 0 })),
    ...requestRows.map((r) => ({ taskId: null, requestId: r.requestId, at: r._max.createdAt?.getTime() ?? 0 })),
  ].sort((a, b) => b.at - a.at)
  const shown = recent.slice(0, MAX_CONVERSATIONS)
  const taskIds = new Set(shown.flatMap((r) => r.taskId ?? []))
  const requestIds = new Set(shown.flatMap((r) => r.requestId ?? []))
  if (include.taskId) taskIds.add(include.taskId)
  if (include.requestId) requestIds.add(include.requestId)

  const [tasks, requests, taskUnread, requestUnread] = await Promise.all([
    prisma.task.findMany({
      where: { ...taskAccess, id: { in: [...taskIds] } },
      select: {
        id: true, title: true, competence: true,
        department: { select: { name: true } },
        column: { select: { board: { select: { id: true, title: true, type: true } } } },
        comments: { where: SHOWN_TASK_MESSAGE, orderBy: { createdAt: 'desc' }, take: 1, select: authorSelect },
      },
    }),
    prisma.request.findMany({
      where: { ...requestAccess, id: { in: [...requestIds] } },
      select: {
        id: true, title: true, competence: true,
        department: { select: { name: true } },
        comments: { where: SHOWN_MESSAGE, orderBy: { createdAt: 'desc' }, take: 1, select: authorSelect },
      },
    }),
    unreadByTask(clientUserId, [...taskIds]),
    unreadByRequest(clientUserId, [...requestIds]),
  ])

  const items = [
    ...tasks.map((t) => {
      const board = t.column.board
      return {
        kind: 'task' as const, id: t.id, title: t.title, departmentName: t.department.name,
        competence: toCompetence(t.competence),
        process: board.type === 'PROCESS' ? board.title : null,
        unread: taskUnread.get(t.id) ?? 0,
        link: clientTaskLink({ id: t.id, competence: t.competence, boardId: board.id, boardType: board.type }),
        lastMessage: presentMessage(t.comments[0]),
      }
    }),
    ...requests.map((r) => ({
      kind: 'request' as const, id: r.id, title: r.title, departmentName: r.department.name,
      competence: toCompetence(r.competence),
      process: null,
      unread: requestUnread.get(r.id) ?? 0,
      link: clientRequestLink(r.id),
      lastMessage: presentMessage(r.comments[0]),
    })),
  ]
  // An empty conversation was just asked for: it comes first
  const at = (i: (typeof items)[number]) => i.lastMessage?.createdAt ?? '9999'
  items.sort((a, b) => at(b).localeCompare(at(a)))
  return { items, hasMore: recent.length > MAX_CONVERSATIONS }
}
