import { getSignedDownloadUrl } from '@/lib/b2'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { utcDayLabel, todayInBRT } from '@/lib/date-only'
import { getClientReadScope } from '@/modules/client-users/client-access'
import { approvalInclude, listApprovalsForClient, presentApprovalForClient } from '@/modules/approvals/approvals.service'
import { clientTaskLink } from '@/modules/inbox/inbox-events'
import { DOCUMENT_TO_SEND, HAS_SOMETHING_FOR_CLIENT, TASK_ASKING_CLIENT, UNPAID_GUIDE } from '@/modules/portal/portal-month-tasks'
import { clientCanChangeFile, listTaskDocuments } from '@/modules/task-documents/task-documents.service'

const DAY_MS = 24 * 60 * 60 * 1000

// closed: the office deactivated the company. Its history is shown and nothing is asked any more
async function companyInScope(clientId: string, clientUserId: string): Promise<{ departmentIds: string[]; closed: boolean }> {
  const scope = await getClientReadScope(clientUserId)
  return { departmentIds: [...(scope.departmentIdsByClient.get(clientId) ?? [])], closed: scope.closedClientIds.has(clientId) }
}

function unpaidGuidesWhere(organizationId: string, clientId: string, departmentIds: string[]): Prisma.ProtocolWhereInput {
  return {
    ...UNPAID_GUIDE, organizationId, clientId,
    task: { departmentId: { in: departmentIds } },
  }
}

function openRequestsWhere(
  organizationId: string,
  clientId: string,
  departmentIds: string[],
): Prisma.TaskDocumentRequirementWhereInput {
  return {
    ...DOCUMENT_TO_SEND,
    task: {
      ...TASK_ASKING_CLIENT,
      departmentId: { in: departmentIds },
      column: { board: { organizationId, clientId, isActive: true } },
    },
  }
}

const toLabel = (d: Date) => utcDayLabel(d)

const MAX_NEW_DOCUMENTS = 5

const homeTaskSelect = {
  id: true, title: true, dueDate: true, competence: true,
  column: { select: { board: { select: { id: true, type: true } } } },
} satisfies Prisma.TaskSelect

const homeTaskLink = (t: Prisma.TaskGetPayload<{ select: typeof homeTaskSelect }>) =>
  clientTaskLink({ id: t.id, competence: t.competence, boardId: t.column.board.id, boardType: t.column.board.type }, true)

export async function getPortalHome(organizationId: string, clientId: string, clientUserId: string, now: Date = new Date()) {
  const { departmentIds, closed } = await companyInScope(clientId, clientUserId)
  if (departmentIds.length === 0) {
    return {
      unpaidGuides: { count: 0, overdueCount: 0 }, documentsToSend: 0, documentsToSendInProcesses: 0, processesInProgress: 0, dueThisWeek: [],
      unreadMessages: { count: 0, link: null }, pendingApprovals: 0, pendingApprovalLink: null, todo: [], newDocuments: [],
    }
  }
  const today = todayInBRT(now)
  const weekEnd = new Date(today + 7 * DAY_MS)

  const [guides, openRequests, processesInProgress, unreadComments, pendingApprovals, newDocuments] = await Promise.all([
    closed ? [] : prisma.protocol.findMany({
      where: unpaidGuidesWhere(organizationId, clientId, departmentIds),
      select: { id: true, title: true, dueDate: true, amount: true, task: { select: { title: true, visibleToClient: true } } },
      orderBy: { dueDate: 'asc' },
    }),
    closed ? [] : prisma.taskDocumentRequirement.findMany({
      where: openRequestsWhere(organizationId, clientId, departmentIds),
      select: { id: true, name: true, rejectionReason: true, status: true, task: { select: homeTaskSelect } },
      orderBy: [{ task: { dueDate: 'asc' } }, { position: 'asc' }, { id: 'asc' }],
    }),
    closed ? 0 : prisma.board.count({
      where: {
        organizationId, clientId, isActive: true, type: 'PROCESS',
        columns: { some: { tasks: { some: { visibleToClient: true, departmentId: { in: departmentIds }, status: { notIn: ['DONE', 'DISREGARDED'] } } } } },
      },
    }),
    // Office messages not read yet: one entry per conversation (task), oldest first
    prisma.inAppNotification.findMany({
      where: {
        recipientClientUserId: clientUserId, clientId, type: 'TASK_COMMENT', readAt: null,
        // The task may have been hidden or moved to a department this user no longer accesses
        task: { visibleToClient: true, departmentId: { in: departmentIds } },
      },
      select: { taskId: true, link: true },
      orderBy: { createdAt: 'asc' },
    }),
    closed ? [] : prisma.taskApproval.findMany({
      where: {
        status: 'PENDING',
        task: {
          visibleToClient: true, departmentId: { in: departmentIds }, status: { notIn: ['DONE', 'DISREGARDED'] },
          column: { board: { organizationId, clientId, isActive: true } },
        },
      },
      select: { id: true, title: true, task: { select: homeTaskSelect } },
      orderBy: { requestedAt: 'asc' },
    }),
    // Received and never opened. An unpaid guide is already in the list of what to do (a closed company has no list).
    prisma.protocol.findMany({
      where: {
        organizationId, clientId, cancelledAt: null, status: { in: ['SENT', 'EXPIRED'] },
        task: { departmentId: { in: departmentIds } },
        ...(closed ? {} : { NOT: { requiresPayment: true, paidAt: null } }),
      },
      select: { id: true, title: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
      take: MAX_NEW_DOCUMENTS,
    }),
  ])
  // Requests of a process (OS) are answered inside the process, not in "Enviar documentos"
  const documentsToSendInProcesses = openRequests.filter((r) => r.task.column.board.type === 'PROCESS').length
  const requestsDue = openRequests.filter((r) => r.task.dueDate && r.task.dueDate <= weekEnd)
  const oldestApproval = pendingApprovals[0]?.task
  const conversations = new Map<string, string>()
  for (const n of unreadComments) if (n.taskId && !conversations.has(n.taskId)) conversations.set(n.taskId, n.link)

  const overdueCount = guides.filter((g) => g.dueDate && toLabel(g.dueDate) < today).length
  const dueThisWeek = [
    ...guides
      .filter((g) => g.dueDate && toLabel(g.dueDate) <= toLabel(weekEnd))
      .map((g) => ({ kind: 'guide' as const, id: g.id, title: g.title, dueDate: g.dueDate!.toISOString(), amount: g.amount?.toString() })),
    ...requestsDue.map((r) => ({ kind: 'request' as const, id: r.id, title: r.name, dueDate: r.task.dueDate!.toISOString() })),
  ].sort((a, b) => a.dueDate.localeCompare(b.dueDate))

  // One list of everything that waits for the client, by due date; what has no date comes last
  const todo = [
    ...guides.map((g) => ({
      kind: 'guide' as const, id: g.id, title: g.title,
      // The guide stays when its task is hidden; the title of a hidden task is internal
      taskTitle: g.task.visibleToClient ? g.task.title : null, dueDate: g.dueDate?.toISOString() ?? null,
      amount: g.amount?.toString() ?? null, rejectionReason: null, link: `/portal/documents/${g.id}`,
    })),
    ...openRequests.map((r) => ({
      kind: 'document' as const, id: r.id, title: r.name, taskTitle: r.task.title, dueDate: r.task.dueDate?.toISOString() ?? null,
      amount: null, rejectionReason: r.status === 'REJECTED' ? r.rejectionReason : null, link: homeTaskLink(r.task),
    })),
    ...pendingApprovals.map((a) => ({
      kind: 'approval' as const, id: a.id, title: a.title, taskTitle: a.task.title, dueDate: a.task.dueDate?.toISOString() ?? null,
      amount: null, rejectionReason: null, link: homeTaskLink(a.task),
    })),
  ].sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999'))

  return {
    unpaidGuides: { count: guides.length, overdueCount },
    documentsToSend: openRequests.length,
    documentsToSendInProcesses,
    processesInProgress,
    dueThisWeek,
    unreadMessages: { count: conversations.size, link: conversations.values().next().value ?? null },
    pendingApprovals: pendingApprovals.length,
    // Card "Aguardando sua aprovação" opens the oldest one
    pendingApprovalLink: oldestApproval ? homeTaskLink(oldestApproval) : null,
    todo,
    newDocuments: newDocuments.map((d) => ({ ...d, createdAt: d.createdAt.toISOString() })),
  }
}

// Month view of "Enviar documentos": one group per recurring task visible to the client that has
// something for them — a document request, a conversation or an approval. Nothing → not shown.
function monthTasksWhere(
  organizationId: string,
  clientId: string,
  departmentIds: string[],
  competence: Prisma.DateTimeNullableFilter = { not: null },
): Prisma.TaskWhereInput {
  return {
    visibleToClient: true,
    // Disregarded: nothing was to be done that month, so nothing is shown. Done: stays, as history.
    status: { not: 'DISREGARDED' },
    departmentId: { in: departmentIds },
    competence,
    // Recurring tasks and standalone OS live in system boards: their documents are asked here by month
    column: { board: { organizationId, clientId, isActive: true, type: { in: ['RECURRING_SYSTEM', 'SERVICE_SYSTEM'] } } },
    OR: HAS_SOMETHING_FOR_CLIENT.OR,
  }
}

// Unread office comments per task for this client user (the bell is the source of "unread")
export async function unreadByTask(clientUserId: string, taskIds: string[]): Promise<Map<string, number>> {
  if (taskIds.length === 0) return new Map()
  const rows = await prisma.inAppNotification.groupBy({
    by: ['taskId'],
    where: { recipientClientUserId: clientUserId, type: 'TASK_COMMENT', readAt: null, taskId: { in: taskIds } },
    _count: { _all: true },
  })
  return new Map(rows.map((r) => [r.taskId ?? '', r._count._all]))
}

export async function listDocumentRequestsByMonth(organizationId: string, clientId: string, clientUserId: string, competence: string) {
  const { departmentIds, closed } = await companyInScope(clientId, clientUserId)
  const tasks = departmentIds.length === 0 ? [] : await prisma.task.findMany({
    where: monthTasksWhere(organizationId, clientId, departmentIds, competenceRange(competence)),
    select: {
      id: true, title: true, status: true,
      department: { select: { name: true } },
      documentRequirements: {
        select: { id: true, name: true, status: true, rejectionReason: true, attachment: { select: { filename: true, storageKey: true, size: true, createdAt: true, uploadedByClientUserId: true } } },
        orderBy: { position: 'asc' },
      },
      approvals: { include: approvalInclude, orderBy: { requestedAt: 'desc' } },
      // Taken over by someone ("assumir"): the client can no longer change files under review
      history: { where: { action: 'assumed' }, select: { id: true }, take: 1 },
    },
    orderBy: [{ title: 'asc' }, { id: 'asc' }],
  })
  const unread = await unreadByTask(clientUserId, tasks.map((t) => t.id))
  return {
    competence,
    tasks: await Promise.all(tasks.map(async (t) => ({
      taskId: t.id,
      title: t.title,
      departmentName: t.department.name,
      // Concluded by the office: what is still pending is no longer asked (the screen shows no actions)
      closed: t.status === 'DONE',
      // The client sees the file they sent (also when refused — what they can point to); a new
      // upload replaces it. Older versions stay with the office (task attachments).
      requests: await Promise.all(t.documentRequirements.map(async ({ attachment, ...r }) => ({
        ...r, taskId: t.id, taskTitle: t.title, departmentName: t.department.name,
        fileName: attachment?.filename ?? null,
        fileUrl: attachment ? await getSignedDownloadUrl(attachment.storageKey) : null,
        fileSize: attachment?.size ?? null,
        uploadedAt: attachment?.createdAt.toISOString() ?? null,
        clientCanChange: !closed && clientCanChangeFile(r.status, t.status, t.history.length > 0, !!attachment?.uploadedByClientUserId),
      }))),
      approvals: await Promise.all(t.approvals.map(presentApprovalForClient)),
      unreadMessages: unread.get(t.id) ?? 0,
    }))),
  }
}

// Documents of one task (an OS of a process), with the approvals that wait for the client in it
export async function getPortalTaskDocuments(taskId: string, organizationId: string, clientUserId: string) {
  const documents = await listTaskDocuments(taskId, organizationId, clientUserId)
  return { ...documents, approvals: await listApprovalsForClient(taskId, organizationId, clientUserId) }
}

export async function listDocumentRequestMonths(organizationId: string, clientId: string, clientUserId: string) {
  const { departmentIds, closed } = await companyInScope(clientId, clientUserId)
  if (departmentIds.length === 0) return []
  const rows = await prisma.task.findMany({
    where: monthTasksWhere(organizationId, clientId, departmentIds),
    select: { competence: true, status: true, documentRequirements: { select: { status: true } } },
  })
  const months = new Map<string, { pending: number; total: number }>()
  for (const t of rows) {
    const key = t.competence!.toISOString().slice(0, 7)
    const m = months.get(key) ?? { pending: 0, total: 0 }
    for (const r of t.documentRequirements) {
      m.total++
      if (!closed && t.status !== 'DONE' && (r.status === 'PENDING' || r.status === 'REJECTED')) m.pending++
    }
    months.set(key, m)
  }
  return [...months.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([competence, m]) => ({ competence, ...m }))
}

function competenceRange(competence: string) {
  const [y, m] = competence.split('-').map(Number)
  return { gte: new Date(Date.UTC(y, m - 1, 1)), lt: new Date(Date.UTC(y, m, 1)) }
}
