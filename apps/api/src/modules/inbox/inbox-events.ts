import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'
import { DOCUMENTS_BELL, dropMoreDocumentsNotice } from '@/lib/queue'
import { HAS_SOMETHING_FOR_CLIENT } from '@/modules/portal/portal-month-tasks'
import { notifyInApp, clientUsersFor, type NotifyInput } from './inbox.service'

// Bell (in-app) side of every event. Callers fire these after their own write; a failure here is
// logged and swallowed — the bell is never a reason to fail the action that caused it.

type TaskCtx = {
  id: string
  title: string
  organizationId: string
  departmentId: string | null
  assigneeId: string | null
  visibleToClient: boolean
  competence: Date | null
  boardId: string
  boardType: 'PROCESS' | 'RECURRING_SYSTEM' | 'SERVICE_SYSTEM'
  clientId: string
  clientName: string
}

async function taskContext(taskId: string): Promise<TaskCtx | null> {
  const t = await prisma.task.findUnique({
    where: { id: taskId },
    select: {
      id: true, title: true, departmentId: true, assigneeId: true, visibleToClient: true, competence: true,
      column: { select: { board: { select: { id: true, type: true, organizationId: true, clientId: true, client: { select: { name: true } } } } } },
    },
  })
  if (!t) return null
  const b = t.column.board
  return {
    id: t.id, title: t.title, organizationId: b.organizationId, departmentId: t.departmentId, assigneeId: t.assigneeId,
    visibleToClient: t.visibleToClient, competence: t.competence, boardId: b.id, boardType: b.type, clientId: b.clientId,
    clientName: b.client.name,
  }
}

const competenceParam = (d: Date | null) => (d ? `competence=${d.toISOString().slice(0, 7)}&` : '')

// Recurring and standalone OS live in system boards: they open in Tarefas; process tasks in their board
export const staffTaskLink = (t: Pick<TaskCtx, 'id' | 'boardId' | 'boardType'>) =>
  t.boardType === 'PROCESS' ? `/app/board/${t.boardId}?task=${t.id}` : `/app/tasks?task=${t.id}`

// `toAnswer`: a document or an approval waits for the client, answered in "Documentos" of the task
export const clientTaskLink = (t: Pick<TaskCtx, 'id' | 'boardId' | 'boardType' | 'competence'>, toAnswer = false) =>
  t.boardType === 'PROCESS' ? `/portal/board/${t.boardId}?task=${t.id}${toAnswer ? '&tab=documents' : ''}` : `/portal/send?${competenceParam(t.competence)}task=${t.id}`

// News about a task that may have nothing to answer: the portal has a page for tasks of a process, and for the
// others only while they have something for the client. Else the home
async function clientNewsLink(t: Pick<TaskCtx, 'id' | 'boardId' | 'boardType' | 'competence'>, toAnswer = false): Promise<string> {
  if (t.boardType !== 'PROCESS' && (await prisma.task.count({ where: { id: t.id, ...HAS_SOMETHING_FOR_CLIENT } })) === 0) return '/portal/home'
  return clientTaskLink(t, toAnswer)
}

const staffRequestLink = (id: string) => `/app/requests?request=${id}`
export const clientRequestLink = (id: string) => `/portal/requests?request=${id}`

// Who answers for the task on the office side: its assignee, else the department responsible
async function taskOwners(t: TaskCtx): Promise<string[]> {
  if (t.assigneeId) return [t.assigneeId]
  return departmentResponsibles(t.clientId, t.departmentId)
}

async function departmentResponsibles(clientId: string, departmentId: string | null): Promise<string[]> {
  if (!departmentId) return []
  const rows = await prisma.clientAssignment.findMany({ where: { clientId, departmentId }, select: { userId: true } })
  return rows.map((r) => r.userId)
}

// Client side never hears about an internal task
const clientRecipientsForTask = (t: TaskCtx) => (t.visibleToClient ? clientUsersFor(t.clientId, t.departmentId) : Promise.resolve([]))

async function safe(event: string, fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn()
  } catch (err) {
    logger.warn({ event, reason: err instanceof Error ? err.message : String(err) }, 'Falha ao gravar notificação no sino')
  }
}

export const excerpt = (text: string, max = 140) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

export type Actor = { userId?: string; clientUserId?: string; name: string }

// An OS of a process was released (the OS it waited for finished, or a manager released it early)
export function onOSReleased(taskId: string, actor: { id: string; name: string } | null) {
  return safe('OS_RELEASED', async () => {
    const t = await taskContext(taskId)
    if (!t) return
    await notifyInApp({
      organizationId: t.organizationId, type: 'OS_RELEASED', title: `"${t.title}" foi liberada — ${t.clientName}`,
      body: 'A OS de que ela dependia terminou; o prazo começou a contar.', link: staffTaskLink(t),
      refs: { taskId: t.id, boardId: t.boardId, clientId: t.clientId }, actorName: actor?.name ?? 'Sistema',
      to: { userIds: await taskOwners(t) }, exclude: actor ? { userId: actor.id } : undefined,
    })
  })
}

export function onTaskComment(taskId: string, actor: Actor, content: string, opts: { internal?: boolean } = {}) {
  return safe('TASK_COMMENT', async () => {
    const t = await taskContext(taskId)
    if (!t) return
    const refs = { taskId: t.id, boardId: t.boardId, clientId: t.clientId }
    const base = { organizationId: t.organizationId, type: 'TASK_COMMENT' as const, body: excerpt(content), actorName: actor.name, refs }
    await notifyInApp({
      ...base, title: `${actor.name} comentou em "${t.title}" — ${t.clientName}`, link: staffTaskLink(t),
      to: { userIds: await taskOwners(t) }, exclude: { userId: actor.userId },
    })
    // An internal note is only for the office
    if (actor.userId && !opts.internal) {
      await notifyInApp({
        ...base, event: 'TASK_COMMENT_ADDED', title: `Novo comentário do escritório em "${t.title}"`, link: clientTaskLink(t),
        to: { clientUserIds: await clientRecipientsForTask(t) },
      })
    }
  })
}

// New tasks of a client, told together. fromRequestId: born from a request being approved. Who hears of the
// approval is not told of the tasks too, unless they have documents to send
export function onTasksCreated(taskIds: string[], actorName: string, { fromRequestId }: { fromRequestId?: string } = {}) {
  return safe('TASK_CREATED', async () => {
    for (const notice of await taskNotices({ id: { in: taskIds } }, { actorName, fromRequestId })) await notifyInApp(notice)
  })
}

// One notice per person, only with the departments they take care of. `where`: tasks of one client. What was
// hidden, disregarded or finished is left out. adjusted: they had the tasks already, and something changed in them
export async function taskNotices(where: Prisma.TaskWhereInput, opts: { actorName: string; fromRequestId?: string; adjusted?: boolean }): Promise<NotifyInput[]> {
  const tasks = await prisma.task.findMany({
    where: { AND: [where, { visibleToClient: true, status: { notIn: ['DONE', 'DISREGARDED'] } }] },
    orderBy: [{ createdAt: 'asc' }, { position: 'asc' }],
    select: {
      id: true, title: true, departmentId: true, competence: true,
      column: { select: { board: { select: { id: true, type: true, organizationId: true, clientId: true, client: { select: { name: true } } } } } },
      documentRequirements: { where: { status: { in: ['PENDING', 'REJECTED'] } }, orderBy: { position: 'asc' }, select: { name: true } },
    },
  })
  if (tasks.length === 0) return []
  const { board } = tasks[0].column
  const byPerson = new Map<string, Set<string>>()
  for (const departmentId of new Set(tasks.map((t) => t.departmentId))) {
    for (const id of await clientUsersFor(board.clientId, departmentId)) byPerson.set(id, (byPerson.get(id) ?? new Set()).add(departmentId))
  }
  const request = opts.fromRequestId ? await prisma.request.findUnique({ where: { id: opts.fromRequestId }, select: { departmentId: true } }) : null
  const hearOfApproval = new Set(request ? await clientUsersFor(board.clientId, request.departmentId) : [])

  const notices: NotifyInput[] = []
  for (const [clientUserId, theirs] of byPerson) {
    const mine = tasks.filter((t) => theirs.has(t.departmentId))
    const asking = mine.filter((t) => t.documentRequirements.length > 0)
    if (asking.length === 0 && hearOfApproval.has(clientUserId)) continue
    const common = { organizationId: board.organizationId, actorName: opts.actorName, to: { clientUserIds: [clientUserId] } }
    if (mine.length === 1) {
      const [{ id, title, competence, documentRequirements }] = mine
      const news = documentRequirements.length > 0
        ? documentsToSend(title, board.client.name, documentRequirements.map((d) => d.name))
        : { type: 'TASK_CREATED' as const, event: opts.adjusted ? 'RECURRING_TASKS_ADJUSTED' as const : 'TASK_CREATED' as const, title: `${opts.adjusted ? 'Tarefa atualizada' : 'Nova tarefa'}: "${title}"`, body: board.client.name }
      notices.push({
        ...common, ...news, link: await clientNewsLink({ id, boardId: board.id, boardType: board.type, competence }, documentRequirements.length > 0),
        refs: { taskId: id, boardId: board.id, clientId: board.clientId },
      })
      continue
    }
    const month = asking[0]?.competence?.toISOString().slice(0, 7)
    notices.push({
      ...common, type: asking.length > 0 ? 'DOCUMENT_REQUESTED' : 'TASK_CREATED', taskIds: mine.map((t) => t.id),
      event: asking.length > 0 ? 'TASK_BLOCKED' : opts.adjusted ? 'RECURRING_TASKS_ADJUSTED' : 'RECURRING_TASKS_CREATED',
      title: `${mine.length} tarefas ${opts.adjusted ? 'atualizadas' : 'novas'}${asking.length > 0 ? `, ${asking.length} com documento a enviar` : ''}`,
      body: excerpt(`${board.client.name}: ${mine.map((t) => t.title).join(', ')}`),
      link: board.type === 'PROCESS' ? `/portal/board/${board.id}` : month ? `/portal/send?competence=${month}` : '/portal/home',
      refs: { boardId: board.id, clientId: board.clientId },
    })
  }
  return notices
}

const documentsToSend = (title: string, clientName: string, documents: string[]) => ({
  type: 'DOCUMENT_REQUESTED' as const,
  event: 'TASK_BLOCKED' as const,
  title: `${documents.length === 1 ? 'Documento' : 'Documentos'} a enviar em "${title}"`,
  body: excerpt(`${clientName}: ${documents.join(', ')}`),
})

function taskForClient(event: 'TASK_MOVED' | 'TASK_COMPLETED', taskId: string, actorName: string, title: (task: string) => string) {
  return safe(event, async () => {
    const t = await taskContext(taskId)
    if (!t) return
    await notifyInApp({
      organizationId: t.organizationId, type: event, event, title: title(t.title), body: t.clientName, link: await clientNewsLink(t),
      refs: { taskId: t.id, boardId: t.boardId, clientId: t.clientId }, actorName, to: { clientUserIds: await clientRecipientsForTask(t) },
    })
  })
}

// The office switch "Tarefa movida" holds this one, unlike the others: a task may change stages many times, and
// too much of it makes people turn off every notice. A stage marked to tell the client always does
export async function onTaskMoved(taskId: string, stage: { title: string; notifyClient: boolean }, organizationId: string, actorName: string) {
  let tells = stage.notifyClient
  await safe('TASK_MOVED', async () => {
    tells ||= (await prisma.notificationConfig.findUnique({ where: { organizationId }, select: { taskMoved: true } }))?.taskMoved ?? true
  })
  if (tells) await taskForClient('TASK_MOVED', taskId, actorName, (task) => `"${task}" passou para ${stage.title}`)
}

export const onTaskCompleted = (taskId: string, actorName: string) => taskForClient('TASK_COMPLETED', taskId, actorName, (task) => `"${task}" foi concluída`)

// The recurring tasks finished in a row, one notice per person. Reopened or hidden meanwhile: left out
export async function completedNotices({ organizationId, clientId, taskIds }: { organizationId: string; clientId: string; taskIds: string[] }): Promise<NotifyInput[]> {
  const tasks = await prisma.task.findMany({
    where: { id: { in: taskIds }, status: 'DONE', visibleToClient: true, column: { board: { organizationId, clientId, client: { isActive: true } } } },
    orderBy: [{ dueDate: 'asc' }, { title: 'asc' }],
    select: { id: true, title: true, departmentId: true, competence: true, column: { select: { board: { select: { id: true, type: true, client: { select: { name: true } } } } } } },
  })
  const byPerson = new Map<string, Set<string>>()
  for (const departmentId of new Set(tasks.map((t) => t.departmentId))) {
    for (const id of await clientUsersFor(clientId, departmentId)) byPerson.set(id, (byPerson.get(id) ?? new Set()).add(departmentId))
  }
  const notices: NotifyInput[] = []
  for (const [clientUserId, theirs] of byPerson) {
    const mine = tasks.filter((t) => theirs.has(t.departmentId))
    const [{ id, title, competence, column: { board } }] = mine
    const common = { organizationId, type: 'TASK_COMPLETED' as const, actorName: 'Sistema', to: { clientUserIds: [clientUserId] } }
    notices.push(mine.length === 1
      ? {
          ...common, event: 'TASK_COMPLETED', title: `"${title}" foi concluída`, body: board.client.name,
          link: await clientNewsLink({ id, boardId: board.id, boardType: board.type, competence }), refs: { taskId: id, boardId: board.id, clientId },
        }
      : {
          ...common, event: 'RECURRING_TASKS_COMPLETED', taskIds: mine.map((t) => t.id), title: `${mine.length} tarefas concluídas`,
          body: excerpt(`${board.client.name}: ${mine.map((t) => t.title).join(', ')}`), link: '/portal/home', refs: { boardId: board.id, clientId },
        })
  }
  return notices
}

// The task stopped waiting for the client: documents to send, or stopped by hand in the office
export function onTaskBlocked(taskId: string) {
  return safe('DOCUMENT_REQUESTED', async () => {
    const notice = await blockedNotice(taskId)
    if (!notice) return
    await notifyInApp(notice)
    await dropMoreDocumentsNotice(DOCUMENTS_BELL, { organizationId: notice.organizationId, taskId })
  })
}

export async function blockedNotice(taskId: string): Promise<NotifyInput | null> {
  const t = await taskContext(taskId)
  if (!t) return null
  const documents = await prisma.taskDocumentRequirement.findMany({ where: { taskId, status: { in: ['PENDING', 'REJECTED'] } }, orderBy: { position: 'asc' }, select: { name: true } })
  const news = documents.length > 0
    ? documentsToSend(t.title, t.clientName, documents.map((d) => d.name))
    : { type: 'DOCUMENT_REQUESTED' as const, event: 'TASK_BLOCKED' as const, title: `"${t.title}" está com pendência`, body: t.clientName }
  return {
    ...news, organizationId: t.organizationId, link: await clientNewsLink(t, documents.length > 0),
    refs: { taskId: t.id, boardId: t.boardId, clientId: t.clientId }, to: { clientUserIds: await clientRecipientsForTask(t) },
  }
}

type RequestCtx = { id: string; title: string; organizationId: string; clientId: string; departmentId: string; clientName: string }

async function requestContext(requestId: string): Promise<RequestCtx | null> {
  const r = await prisma.request.findUnique({
    where: { id: requestId },
    select: { id: true, title: true, organizationId: true, clientId: true, departmentId: true, client: { select: { name: true } } },
  })
  return r ? { ...r, clientName: r.client.name } : null
}

export function onRequestCreated(requestId: string, actor: Actor) {
  return safe('REQUEST_CREATED', async () => {
    const r = await requestContext(requestId)
    if (!r) return
    await notifyInApp({
      organizationId: r.organizationId, type: 'REQUEST_CREATED', title: `Nova solicitação de ${r.clientName}`, body: r.title,
      link: staffRequestLink(r.id), refs: { requestId: r.id, clientId: r.clientId }, actorName: actor.name,
      to: { userIds: await departmentResponsibles(r.clientId, r.departmentId) },
    })
  })
}

export function onRequestComment(requestId: string, actor: Actor, content: string) {
  return safe('REQUEST_COMMENT', async () => {
    const r = await requestContext(requestId)
    if (!r) return
    const common = { organizationId: r.organizationId, type: 'REQUEST_COMMENT' as const, body: excerpt(content), actorName: actor.name, refs: { requestId: r.id, clientId: r.clientId } }
    if (actor.clientUserId) {
      await notifyInApp({
        ...common, title: `${actor.name} comentou na solicitação "${r.title}" — ${r.clientName}`, link: staffRequestLink(r.id),
        to: { userIds: await departmentResponsibles(r.clientId, r.departmentId) },
      })
    } else {
      await notifyInApp({
        ...common, event: 'REQUEST_COMMENT_ADDED', title: `Novo comentário do escritório na solicitação "${r.title}"`, link: clientRequestLink(r.id),
        to: { clientUserIds: await clientUsersFor(r.clientId, r.departmentId) }, exclude: { userId: actor.userId },
      })
    }
  })
}

const REQUEST_STATUS_TEXT = {
  APPROVED: 'foi aprovada',
  REJECTED: 'foi recusada',
  NEEDS_INFO: 'precisa de mais informação',
  CANCELLED: 'foi cancelada pelo escritório',
} as const

export function onRequestStatus(requestId: string, status: keyof typeof REQUEST_STATUS_TEXT, actor: Actor, detail?: string) {
  return safe('REQUEST_STATUS', async () => {
    const r = await requestContext(requestId)
    if (!r) return
    await notifyInApp({
      organizationId: r.organizationId, type: 'REQUEST_STATUS', event: `REQUEST_${status}`, title: `Sua solicitação "${r.title}" ${REQUEST_STATUS_TEXT[status]}`,
      body: detail ? excerpt(detail) : '', link: clientRequestLink(r.id), refs: { requestId: r.id, clientId: r.clientId },
      actorName: actor.name, to: { clientUserIds: await clientUsersFor(r.clientId, r.departmentId) },
    })
  })
}

export function onDocumentUploaded(taskId: string, actor: Actor, documentName: string) {
  return safe('DOCUMENT_UPLOADED', async () => {
    const t = await taskContext(taskId)
    if (!t) return
    await notifyInApp({
      organizationId: t.organizationId, type: 'DOCUMENT_UPLOADED', title: `${t.clientName} enviou "${documentName}"`,
      body: t.title, link: staffTaskLink(t), refs: { taskId: t.id, boardId: t.boardId, clientId: t.clientId }, actorName: actor.name,
      to: { userIds: await taskOwners(t) },
    })
  })
}

export function onDocumentRemoved(taskId: string, actor: Actor, documentName: string) {
  return safe('DOCUMENT_REMOVED', async () => {
    const t = await taskContext(taskId)
    if (!t) return
    await notifyInApp({
      organizationId: t.organizationId, type: 'DOCUMENT_REMOVED', title: `${t.clientName} removeu o arquivo de "${documentName}"`,
      body: t.title, link: staffTaskLink(t), refs: { taskId: t.id, boardId: t.boardId, clientId: t.clientId }, actorName: actor.name,
      to: { userIds: await taskOwners(t) },
    })
  })
}

export function onDocumentRejected(taskId: string, actor: Actor, documentName: string, reason: string) {
  return safe('DOCUMENT_REJECTED', async () => {
    const t = await taskContext(taskId)
    if (!t) return
    await notifyInApp({
      organizationId: t.organizationId, type: 'DOCUMENT_REJECTED', event: 'DOCUMENT_REJECTED', title: `O escritório recusou "${documentName}"`,
      body: excerpt(reason), link: clientTaskLink(t, true), refs: { taskId: t.id, boardId: t.boardId, clientId: t.clientId },
      actorName: actor.name, to: { clientUserIds: await clientRecipientsForTask(t) },
    })
  })
}

// A document for the client: new, or a new file, amount or due date in one they already had
function documentForClient(event: 'PROTOCOL_CREATED' | 'PROTOCOL_UPDATED', heading: string, protocolId: string, taskId: string, title: string, actor: Actor) {
  return safe('DOCUMENT_RECEIVED', async () => {
    const t = await taskContext(taskId)
    if (!t) return
    await notifyInApp({
      organizationId: t.organizationId, type: 'DOCUMENT_RECEIVED', event, title: `${heading}: ${title}`, body: t.title,
      link: `/portal/documents/${protocolId}`, refs: { protocolId, taskId: t.id, clientId: t.clientId }, actorName: actor.name,
      to: { clientUserIds: await clientRecipientsForTask(t) },
    })
  })
}

export const onProtocolCreated = (protocolId: string, taskId: string, title: string, actor: Actor) =>
  documentForClient('PROTOCOL_CREATED', 'Novo documento', protocolId, taskId, title, actor)

export const onProtocolUpdated = (protocolId: string, taskId: string, title: string, actor: Actor) =>
  documentForClient('PROTOCOL_UPDATED', 'Documento atualizado', protocolId, taskId, title, actor)

export function onTaskAssumed(taskId: string, previousAssigneeId: string, actor: Actor) {
  return safe('TASK_ASSUMED', async () => {
    const t = await taskContext(taskId)
    if (!t) return
    await notifyInApp({
      organizationId: t.organizationId, type: 'TASK_ASSUMED', title: `${actor.name} assumiu "${t.title}"`, body: t.clientName,
      link: staffTaskLink(t), refs: { taskId: t.id, boardId: t.boardId, clientId: t.clientId }, actorName: actor.name,
      to: { userIds: [previousAssigneeId] }, exclude: { userId: actor.userId },
    })
  })
}

export function onTaskAssigned(taskId: string, actor: Actor) {
  return safe('TASK_ASSIGNED', async () => {
    const t = await taskContext(taskId)
    if (!t?.assigneeId) return
    await notifyInApp({
      organizationId: t.organizationId, type: 'TASK_ASSIGNED', title: `Tarefa atribuída a você: "${t.title}"`, body: t.clientName,
      link: staffTaskLink(t), refs: { taskId: t.id, boardId: t.boardId, clientId: t.clientId }, actorName: actor.name,
      to: { userIds: [t.assigneeId] }, exclude: { userId: actor.userId },
    })
  })
}

// Batch moves (bulk assume, responsibility transfer): one row summarising them, not one per task
export function onTasksMoved(input: {
  organizationId: string
  type: 'TASK_ASSUMED' | 'TASK_ASSIGNED'
  recipientUserId: string
  count: number
  clientNames: string[]
  actor: Actor
}) {
  return safe(input.type, async () => {
    if (input.count === 0) return
    const n = `${input.count} tarefa${input.count > 1 ? 's' : ''}`
    const clients = [...new Set(input.clientNames)]
    const body = clients.length === 1 ? clients[0] : `${clients.length} clientes`
    const title = input.type === 'TASK_ASSUMED' ? `${input.actor.name} assumiu ${n} suas` : `${n} passada${input.count > 1 ? 's' : ''} para você`
    const payload: NotifyInput = {
      organizationId: input.organizationId, type: input.type, title, body, link: '/app/tasks', actorName: input.actor.name,
      to: { userIds: [input.recipientUserId] }, exclude: { userId: input.actor.userId },
    }
    await notifyInApp(payload)
  })
}

export function onBoardAssigned(boardId: string, actor: Actor) {
  return safe('BOARD_ASSIGNED', async () => {
    const b = await prisma.board.findUnique({
      where: { id: boardId },
      select: { id: true, title: true, organizationId: true, clientId: true, responsibleUserId: true, client: { select: { name: true } } },
    })
    if (!b?.responsibleUserId) return
    await notifyInApp({
      organizationId: b.organizationId, type: 'BOARD_ASSIGNED', title: `Processo novo sob sua responsabilidade: ${b.title}`,
      body: b.client.name, link: `/app/board/${b.id}`, refs: { boardId: b.id, clientId: b.clientId }, actorName: actor.name,
      to: { userIds: [b.responsibleUserId] }, exclude: { userId: actor.userId },
    })
  })
}

export async function staffActor(userId: string): Promise<Actor> {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { name: true } })
  return { userId, name: u?.name ?? 'Escritório' }
}

export async function clientActor(clientUserId: string): Promise<Actor> {
  const u = await prisma.clientUser.findUnique({ where: { id: clientUserId }, select: { name: true } })
  return { clientUserId, name: u?.name ?? 'Cliente' }
}

async function approvalContext(approvalId: string) {
  return prisma.taskApproval.findUnique({
    where: { id: approvalId },
    select: { id: true, title: true, status: true, decisionNote: true, requestedById: true, taskId: true },
  })
}

export function onApprovalRequested(approvalId: string, actor: Actor) {
  return safe('APPROVAL_REQUESTED', async () => {
    const a = await approvalContext(approvalId)
    const t = a && (await taskContext(a.taskId))
    if (!a || !t) return
    await notifyInApp({
      organizationId: t.organizationId, type: 'APPROVAL_REQUESTED', event: 'APPROVAL_REQUESTED', title: `Aguardando sua aprovação: ${a.title}`, body: t.title,
      link: clientTaskLink(t, true), refs: { taskId: t.id, boardId: t.boardId, clientId: t.clientId, approvalId: a.id }, actorName: actor.name,
      to: { clientUserIds: await clientRecipientsForTask(t) },
    })
  })
}

// The client answered: whoever asked and whoever holds the task hear about it
export function onApprovalDecided(approvalId: string, actor: Actor) {
  return safe('APPROVAL_DECIDED', async () => {
    const a = await approvalContext(approvalId)
    const t = a && (await taskContext(a.taskId))
    if (!a || !t) return
    const verdict = a.status === 'APPROVED' ? 'aprovou' : 'pediu ajuste em'
    await notifyInApp({
      organizationId: t.organizationId, type: 'APPROVAL_DECIDED', title: `${actor.name} ${verdict} "${a.title}" — ${t.clientName}`,
      body: a.decisionNote ? excerpt(a.decisionNote) : t.title, link: staffTaskLink(t),
      refs: { taskId: t.id, boardId: t.boardId, clientId: t.clientId, approvalId: a.id }, actorName: actor.name,
      to: { userIds: [a.requestedById, ...(t.assigneeId ? [t.assigneeId] : [])] },
    })
  })
}
