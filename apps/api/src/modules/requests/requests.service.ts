import { Prisma, type Request, type RequestStatus } from '@prisma/client'
import { requestWhere, userBelongsToDepartment, type StaffScope } from '@/modules/staff-scope/staff-scope'
import { prisma } from '@/lib/prisma'
import { AppError } from '@/errors/AppError'
import { enqueueNotification, queueSaved, saveNotice } from '@/lib/queue'
import { ringInApp, saveInApp } from '@/modules/inbox/inbox.service'
import { requestCreatedBell, onRequestStatus, staffActor, clientActor } from '@/modules/inbox/inbox-events'
import { publishOrgEvent, publishBoardEvent } from '@/lib/sse'
import { createBoard } from '@/modules/boards/boards.service'
import { openOS, openProcess, addOSToProcess } from '@/modules/os/os.service'
import { afterStatusChange } from '@/modules/os/os-deadline.service'
import { createTask, AUDITED_TX, type Actor } from '@/modules/tasks/tasks.service'
import { isTaskPristine, lockTaskForPristineCheck } from '@/modules/tasks/task-pristine'
import { recordAudit, toAuditActor } from '@/modules/audit/audit.service'
import { assertDepartmentServesClient } from '@/modules/clients/client-coverage'
import { assertDepartmentBelongsToOrg } from '@/modules/departments/departments.service'
import { assertClientActive } from '@/modules/clients/client-active'
import type { CreateRequestBody, ApproveRequestBody, RejectRequestBody } from './requests.schema'
import { presentRequestAttachments } from './request-attachments.service'

const CANCELLABLE_BY_CLIENT: RequestStatus[] = ['PENDING', 'NEEDS_INFO']
const REVIEWABLE: RequestStatus[] = ['PENDING', 'NEEDS_INFO']

// Approving creates the task or the process before the request changes status. Meanwhile the request is
// reserved: `reviewedAt` filled with a status still open. An approval that died frees it after this time.
const APPROVAL_RESERVED_MS = 2 * 60_000

// Changes a request only if it is still in one of these statuses and nobody is approving it
async function changeOpenRequest(db: Prisma.TransactionClient, id: string, from: RequestStatus[], data: Prisma.RequestUncheckedUpdateManyInput) {
  const { count } = await db.request.updateMany({
    where: { id, status: { in: from }, OR: [{ reviewedAt: null }, { reviewedAt: { lt: new Date(Date.now() - APPROVAL_RESERVED_MS) } }] },
    data,
  })
  if (count === 0) throw new AppError(409, 'Esta solicitação está sendo avaliada ou já mudou de situação. Atualize a tela.')
  return db.request.findUniqueOrThrow({ where: { id } })
}

function withBoardId<T extends { task: { column: { boardId: string } } | null }>(
  row: T,
): Omit<T, 'task'> & { boardId: string | null } {
  const { task, ...rest } = row
  return { ...rest, boardId: task?.column.boardId ?? null }
}

// A request as the screens list it: the files come with a download link (presentRequestAttachments)
async function withAttachments<T extends { task: { column: { boardId: string } } | null; attachments: Parameters<typeof presentRequestAttachments>[0] }>(row: T) {
  const { attachments, ...rest } = withBoardId(row)
  return { ...rest, attachments: await presentRequestAttachments(attachments) }
}

// A service of the catalog brings its department (who evaluates it); a free request names one
async function resolveRequestDepartment(organizationId: string, data: Omit<CreateRequestBody, 'clientId'>): Promise<string> {
  if (data.osModelId) {
    const model = await prisma.oSModel.findFirst({ where: { id: data.osModelId, organizationId } })
    if (!model || !model.isActive || !model.usableStandalone) throw new AppError(422, 'Serviço indisponível')
    if (model.requiresCompetence && !data.competence) throw new AppError(422, 'Informe a competência')
    return model.departmentId
  }
  if (data.processTemplateId) {
    const template = await prisma.processTemplate.findFirst({
      where: { id: data.processTemplateId, organizationId },
      include: { items: { select: { osModel: { select: { requiresCompetence: true } } } } },
    })
    // Only processes the office lets the client ask for (they carry the department that evaluates)
    if (!template || !template.isActive || !template.clientCanRequest || !template.departmentId) throw new AppError(422, 'Serviço indisponível')
    if (template.items.some((i) => i.osModel.requiresCompetence) && !data.competence) throw new AppError(422, 'Informe a competência')
    return template.departmentId
  }
  if (!data.departmentId) throw new AppError(400, 'Selecione o departamento')
  return data.departmentId
}

// I6: solicitação só em departamento ao qual o usuário do cliente tem acesso naquela empresa
// (acesso só existe em departamento atendido — I3 —, então o departamento também atende o cliente).
async function assertReachesDepartment(clientUserId: string, clientId: string, departmentId: string): Promise<void> {
  const access = await prisma.clientUserAccess.findFirst({
    where: { clientUserId, clientId, departmentId, clientUser: { isActive: true } },
    select: { id: true },
  })
  if (!access) throw new AppError(403, 'Você não tem acesso a este departamento')
}

const competenceDate = (data: { competence?: string }) => (data.competence ? new Date(`${data.competence}-01T00:00:00.000Z`) : null)

// The request an earlier try with the same key created, when its answer got lost on the way.
// Compares only what the client sent: the department of a service is the office's choice
async function findSent(organizationId: string, clientId: string, clientUserId: string, data: Omit<CreateRequestBody, 'clientId'>): Promise<Request | null> {
  if (!data.idempotencyKey) return null
  const sent = await prisma.request.findFirst({ where: { organizationId, clientId, idempotencyKey: data.idempotencyKey } })
  if (!sent) return null
  await assertReachesDepartment(clientUserId, clientId, sent.departmentId)
  const isService = !!(data.osModelId || data.processTemplateId)
  const same = sent.title === data.title && sent.description === (data.description ?? null) && sent.osModelId === (data.osModelId ?? null)
    && sent.processTemplateId === (data.processTemplateId ?? null) && sent.competence?.getTime() === competenceDate(data)?.getTime()
    && (isService || sent.departmentId === data.departmentId)
  if (!same) throw new AppError(409, 'Este pedido já tinha chegado ao escritório antes da sua alteração. Confira em Solicitações e, para mudar algo, use a conversa.')
  return sent
}

export async function createRequest(
  organizationId: string,
  clientId: string,
  clientUserId: string,
  data: Omit<CreateRequestBody, 'clientId'>,
) {
  const client = await prisma.client.findFirst({
    where: { id: clientId, organizationId, isActive: true },
  })
  if (!client) throw new AppError(404, 'Cliente não encontrado')
  // Before the service is checked: it may have been turned off since the first try arrived
  const sent = await findSent(organizationId, clientId, clientUserId, data)
  if (sent) return sent
  const departmentId = await resolveRequestDepartment(organizationId, data)
  await assertDepartmentBelongsToOrg(departmentId, organizationId)
  await assertReachesDepartment(clientUserId, clientId, departmentId)

  const actor = await clientActor(clientUserId)

  // The request and what tells the office about it are written together: falling halfway leaves neither, and sending
  // again creates both. Without a responsible nobody is told: every department that serves the client has one (I2)
  let written: { request: Request; bells: Awaited<ReturnType<typeof saveInApp>>; notices: string[] }
  try {
    written = await prisma.$transaction(async (tx) => {
      const request = await tx.request.create({
        data: {
          organizationId,
          clientId,
          title: data.title,
          description: data.description,
          departmentId,
          processTemplateId: data.processTemplateId,
          osModelId: data.osModelId,
          competence: competenceDate(data),
          idempotencyKey: data.idempotencyKey,
        },
      })
      const responsible = (await tx.clientAssignment.findMany({ where: { clientId, departmentId }, select: { userId: true } })).map((a) => a.userId)
      const notices: string[] = []
      for (const userId of responsible) {
        notices.push(await saveNotice(tx, {
          event: 'REQUEST_CREATED', organizationId, recipientType: 'USER', userId, requestId: request.id,
          metadata: { clientName: client.name, requestTitle: request.title },
        }))
      }
      return { request, notices, bells: await saveInApp(tx, requestCreatedBell(request, client.name, actor, responsible)) }
    })
  } catch (err) {
    // Two tries at the same time: the other one got there first
    const first = err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002' ? await findSent(organizationId, clientId, clientUserId, data) : null
    if (!first) throw err
    return first
  }

  const { request, bells, notices } = written
  await Promise.all(notices.map((id) => queueSaved(id, { event: 'REQUEST_CREATED', organizationId })))
  await ringInApp(bells)
  await publishOrgEvent(organizationId, { event: 'request:changed', data: {} })

  return request
}

// Requests of the (client, department) pairs this user is responsible for — "Minhas"
async function mineRequestWhereFor(userId: string): Promise<Prisma.RequestWhereInput> {
  const pairs = await prisma.clientAssignment.findMany({ where: { userId }, select: { clientId: true, departmentId: true } })
  return pairs.length > 0
    ? { OR: pairs.map((p) => ({ clientId: p.clientId, departmentId: p.departmentId })) }
    : { id: { in: [] } } // Prisma ignores an empty OR nested in AND
}

export async function listRequestsForOrg(
  organizationId: string,
  opts: { status?: RequestStatus; scope?: StaffScope; userId?: string; view?: 'mine' | 'department' | 'all' } = {},
) {
  const { status, scope = { kind: 'ALL' }, userId, view } = opts
  const requests = await prisma.request.findMany({
    where: {
      organizationId,
      ...(status ? { status } : {}),
      AND: [requestWhere(scope), ...(view === 'mine' && userId ? [await mineRequestWhereFor(userId)] : [])],
    },
    include: {
      client: { select: { id: true, name: true } },
      task: { select: { column: { select: { boardId: true } } } },
      processTemplate: { select: { id: true, name: true } },
      attachments: { orderBy: { createdAt: 'asc' } },
    },
    orderBy: { createdAt: 'desc' },
  })
  return Promise.all(requests.map(withAttachments))
}

export async function listRequestsForClient(organizationId: string, clientId: string, departmentIds?: string[]) {
  const requests = await prisma.request.findMany({
    where: { organizationId, clientId, ...(departmentIds ? { departmentId: { in: departmentIds } } : {}) },
    include: { task: { select: { column: { select: { boardId: true } } } }, attachments: { orderBy: { createdAt: 'asc' } } },
    orderBy: { createdAt: 'desc' },
  })
  return Promise.all(requests.map(withAttachments))
}

async function getRequestOrThrow(id: string, organizationId: string, clientId?: string) {
  const request = await prisma.request.findFirst({
    where: { id, organizationId, ...(clientId ? { clientId } : {}) },
  })
  if (!request) throw new AppError(404, 'Solicitação não encontrada')
  return request
}

export async function getRequestById(id: string, organizationId: string, clientId?: string) {
  const request = await prisma.request.findFirst({
    where: { id, organizationId, ...(clientId ? { clientId } : {}) },
    include: { task: { select: { column: { select: { boardId: true } } } } },
  })
  if (!request) throw new AppError(404, 'Solicitação não encontrada')
  const attachments = await prisma.requestAttachment.findMany({
    where: { requestId: id },
    orderBy: { createdAt: 'asc' },
  })
  return { ...withBoardId(request), attachments: await presentRequestAttachments(attachments) }
}

export async function cancelRequest(id: string, organizationId: string, clientId: string) {
  const request = await getRequestOrThrow(id, organizationId, clientId)
  if (!CANCELLABLE_BY_CLIENT.includes(request.status)) {
    throw new AppError(422, 'Essa solicitação não pode mais ser cancelada por aqui — fale com o escritório')
  }
  const updated = await changeOpenRequest(prisma, id, CANCELLABLE_BY_CLIENT, { status: 'CANCELLED', cancelledByType: 'CLIENT', cancelledById: clientId })
  await publishOrgEvent(organizationId, { event: 'request:changed', data: {} })
  return updated
}

export async function markNeedsInfo(id: string, organizationId: string, staffId: string, comment: string) {
  const request = await getRequestOrThrow(id, organizationId)
  if (request.status !== 'PENDING') {
    throw new AppError(422, 'Só solicitações pendentes podem ser marcadas como "precisa de mais informação"')
  }
  await assertClientActive(request.clientId)

  const updated = await prisma.$transaction(async (tx) => {
    const row = await changeOpenRequest(tx, id, ['PENDING'], { status: 'NEEDS_INFO' })
    await tx.requestComment.create({
      data: { content: comment, requestId: id, authorType: 'USER', userId: staffId },
    })
    return row
  })

  await enqueueNotification({
    event: 'REQUEST_NEEDS_INFO',
    organizationId,
    clientId: request.clientId,
    requestId: id,
    metadata: { requestTitle: request.title, commentText: comment },
  })
  await onRequestStatus(id, 'NEEDS_INFO', await staffActor(staffId), comment)

  await publishOrgEvent(organizationId, { event: 'request:changed', data: {} })
  return updated
}

export async function cancelApprovedRequest(
  id: string,
  organizationId: string,
  staffId: string,
  reason: string,
  // Role, IP and browser of who cancels, for the audit trail
  actor: Pick<Actor, 'role' | 'ip' | 'userAgent'> = {},
) {
  const request = await getRequestOrThrow(id, organizationId)
  if (request.status !== 'APPROVED') throw new AppError(422, 'Só solicitações aprovadas podem ser canceladas por este caminho')
  if (!request.taskId) throw new AppError(422, 'Solicitação aprovada sem tarefa associada — estado inconsistente')
  const taskId = request.taskId

  const staffUser = await prisma.user.findUnique({ where: { id: staffId }, select: { name: true } })
  const staffName = staffUser?.name ?? 'Unknown'

  // Checked and written with the task locked: nothing can happen to it between "no movement" and
  // "disregarded".
  const { task, updated } = await prisma.$transaction(async (tx) => {
    await lockTaskForPristineCheck(tx, taskId)
    const task = await tx.task.findUniqueOrThrow({
      where: { id: taskId },
      select: { id: true, title: true, status: true, column: { select: { boardId: true } } },
    })
    if (task.status === 'DISREGARDED') throw new AppError(409, 'Essa tarefa já foi desconsiderada')
    // Same rule as deleting (the request that created it doesn't count), plus what this path refused
    // already: any history but 'created', and document requests or deliverables even if unused.
    const [historyCount, requirementCount, deliverableCount] = [
      await tx.taskHistory.count({ where: { taskId, action: { not: 'created' } } }),
      await tx.taskDocumentRequirement.count({ where: { taskId } }),
      await tx.taskDeliverable.count({ where: { taskId } }),
    ]
    const pristine = await isTaskPristine(tx, taskId, { ignoreRequestId: id, countSentNotices: false })
    if (!pristine || historyCount > 0 || requirementCount > 0 || deliverableCount > 0) {
      throw new AppError(409, 'Essa tarefa já teve movimentação — não pode ser cancelada por este caminho')
    }

    await tx.task.update({ where: { id: taskId }, data: { status: 'DISREGARDED' } })
    // Mesma regra de updateTask/moveTask em tasks.service.ts: toda mudança real de status grava
    // status_changed — sem isso, Métricas de Produtividade (que lê esse histórico) nunca saberia
    // quando essa tarefa saiu do fluxo.
    await tx.taskHistory.create({
      data: {
        taskId,
        action: 'status_changed',
        fromValue: task.status,
        toValue: 'DISREGARDED',
        reason,
        actorType: 'user',
        actorId: staffId,
        actorName: staffName,
      },
    })
    const updated = await tx.request.update({
      where: { id },
      data: {
        status: 'CANCELLED',
        cancelledByType: 'USER',
        cancelledById: staffId,
        cancellationReason: reason,
      },
    })
    await recordAudit(tx, toAuditActor({ id: staffId, type: 'user', ...actor }, staffName), {
      organizationId,
      action: 'task.disregarded',
      entityType: 'task',
      entityId: taskId,
      clientId: request.clientId,
      summary: `${staffName} desconsiderou a tarefa "${task.title}" ao cancelar a solicitação`,
      reason,
      changes: { status: [task.status, 'DISREGARDED'] },
    })
    return { task, updated }
  }, AUDITED_TX)
  // An OS disregarded this way releases the OS waiting for it and updates its process
  await afterStatusChange(taskId, task.status, 'DISREGARDED', { id: staffId, name: staffUser?.name ?? 'Escritório' })

  // Board com essa tarefa pode estar aberto em outra aba — sem isso, quem está olhando o board
  // só veria a tarefa sair do status ao recarregar a página.
  await publishBoardEvent(task.column.boardId, {
    event: 'task:updated',
    data: { taskId },
  })

  await enqueueNotification({
    event: 'REQUEST_CANCELLED',
    organizationId,
    clientId: request.clientId,
    requestId: id,
    // rejectionReason é o nome de variável genérico de template.ts pra "motivo exibido ao
    // cliente" — reaproveitado aqui (não é uma rejeição, é o motivo do cancelamento) em vez de
    // criar uma TemplateVar nova só pra este evento.
    metadata: { requestTitle: request.title, rejectionReason: reason },
  })
  await onRequestStatus(id, 'CANCELLED', await staffActor(staffId), reason)

  await publishOrgEvent(organizationId, { event: 'request:changed', data: {} })
  return updated
}

export async function approveRequest(
  id: string,
  organizationId: string,
  reviewerId: string,
  reviewerRole: string,
  data: ApproveRequestBody,
) {
  const request = await getRequestOrThrow(id, organizationId)
  if (!REVIEWABLE.includes(request.status)) throw new AppError(422, 'Solicitação já foi avaliada')

  await assertClientActive(request.clientId)

  // Reserved before anything is created: two approvals at once would open two processes
  const reservedAt = new Date()
  await changeOpenRequest(prisma, id, REVIEWABLE, { reviewedAt: reservedAt })
  try {
    return await approveReserved(request, reviewerId, reviewerRole, data)
  } catch (err) {
    await prisma.request.updateMany({ where: { id, status: { in: REVIEWABLE }, reviewedAt: reservedAt }, data: { reviewedAt: null } })
    throw err
  }
}

async function approveReserved(request: Request, reviewerId: string, reviewerRole: string, data: ApproveRequestBody) {
  const { id, organizationId } = request
  const actor = { id: reviewerId, role: reviewerRole }
  // The process chosen on screen must be of the company that asked
  if (data.mode === 'EXISTING_BOARD') {
    const own = await prisma.board.count({ where: { id: data.boardId, organizationId, clientId: request.clientId, isActive: true, type: 'PROCESS' } })
    if (own === 0) throw new AppError(404, 'Processo não encontrado para este cliente')
  }
  const competence = request.competence ? request.competence.toISOString().slice(0, 7) : undefined
  // Free request (no model): a task in a new plain board or in an existing process, as before
  const freeTask = async () => {
    // Before the process exists: a refusal must not leave an empty one behind
    const departmentId = request.departmentId
    try {
      await assertDepartmentServesClient(prisma, request.clientId, departmentId)
    } catch (err) {
      if (!(err instanceof AppError)) throw err
      const [department, client] = await Promise.all([
        prisma.department.findUnique({ where: { id: departmentId }, select: { name: true } }),
        prisma.client.findUnique({ where: { id: request.clientId }, select: { name: true } }),
      ])
      throw new AppError(
        409,
        `O departamento ${department?.name ?? ''} não atende mais o cliente ${client?.name ?? ''}. Ajuste o cadastro do cliente antes de aprovar.`,
      )
    }

    let columnId: string

    if (data.mode === 'NEW_BOARD') {
      const client = await prisma.client.findFirst({ where: { id: request.clientId, organizationId } })
      const titlePrefix = client?.codigo ? `${client.codigo} - ${client.name}` : client?.name
      const processTemplate = request.processTemplateId
        ? await prisma.processTemplate.findFirst({ where: { id: request.processTemplateId, organizationId } })
        : null

      const board = await createBoard(organizationId, reviewerId, reviewerRole, {
        title: processTemplate ? `${titlePrefix} — ${processTemplate.name}` : request.title,
        clientId: request.clientId,
        processTemplateId: request.processTemplateId ?? undefined,
      })
      columnId = board.columns[0].id
    } else {
      if (data.mode !== 'EXISTING_BOARD') throw new AppError(400, 'Modo de aprovação inválido')
      const column = await prisma.column.findFirst({ where: { id: data.columnId, boardId: data.boardId } })
      if (!column) throw new AppError(404, 'Coluna não encontrada neste processo')
      columnId = column.id
    }

    return createTask(
      columnId,
      organizationId,
      {
        title: request.title,
        description: request.description ?? undefined,
        priority: 'MEDIUM',
        tags: [],
        departmentId,
        // A colleague of the department who approves takes the task; an admin outside it leaves it
        // with the department responsible for the client
        ...((await userBelongsToDepartment(reviewerId, departmentId)) ? { assigneeId: reviewerId } : {}),
      },
      { id: reviewerId, type: 'user' },
      { fromRequestId: id },
    )
  }

  let task: { id: string }
  let boardId: string | null = null
  const templateItems = data.mode === 'NEW_BOARD' && request.processTemplateId
    ? await prisma.processTemplateItem.count({ where: { templateId: request.processTemplateId } })
    : 0
  if (data.mode === 'OS') {
    // Standalone OS: the model the client asked for, or the one the office picks for a free request
    const osModelId = data.osModelId ?? request.osModelId
    if (!osModelId) throw new AppError(422, 'Escolha o modelo de OS')
    task = await openOS(organizationId, actor, { osModelId, clientId: request.clientId, competence }, { sourceRequestId: id })
  } else if (data.mode === 'NEW_BOARD' && request.processTemplateId && templateItems > 0) {
    // Process: the board with its OS; the request points to the process and its first OS
    const client = await prisma.client.findFirst({ where: { id: request.clientId, organizationId } })
    const template = await prisma.processTemplate.findFirst({ where: { id: request.processTemplateId, organizationId } })
    const titlePrefix = client?.codigo ? `${client.codigo} - ${client.name}` : client?.name
    const board = await openProcess(organizationId, actor, {
      title: template ? `${titlePrefix} — ${template.name}` : request.title,
      clientId: request.clientId, processTemplateId: request.processTemplateId, competence,
    }, { sourceRequestId: id })
    boardId = board.id
    task = await prisma.task.findFirstOrThrow({ where: { column: { boardId: board.id } }, orderBy: [{ releasedAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }] })
  } else if (data.mode === 'EXISTING_BOARD' && data.osModelId) {
    task = await addOSToProcess(organizationId, actor, data.boardId, {
      osModelId: data.osModelId, columnId: data.columnId, dependsOnTaskIds: data.dependsOnTaskIds ?? [], competence,
    }, { sourceRequestId: id })
  } else {
    task = await freeTask()
  }

  const [, updatedRequest] = await prisma.$transaction([
    prisma.task.update({ where: { id: task.id }, data: { sourceRequestId: id } }),
    prisma.request.update({
      where: { id },
      data: { status: 'APPROVED', taskId: task.id, boardId, reviewedById: reviewerId, reviewedAt: new Date() },
    }),
  ])

  await enqueueNotification({
    event: 'REQUEST_APPROVED',
    organizationId,
    clientId: request.clientId,
    taskId: task.id,
    requestId: id,
    metadata: { requestTitle: request.title },
  })
  await onRequestStatus(id, 'APPROVED', await staffActor(reviewerId))

  await publishOrgEvent(organizationId, { event: 'request:changed', data: {} })

  return updatedRequest
}

export async function rejectRequest(
  id: string,
  organizationId: string,
  reviewerId: string,
  data: RejectRequestBody,
) {
  const request = await getRequestOrThrow(id, organizationId)
  if (!REVIEWABLE.includes(request.status)) throw new AppError(422, 'Solicitação já foi avaliada')

  const updated = await changeOpenRequest(prisma, id, REVIEWABLE, {
    status: 'REJECTED',
    rejectionReason: data.reason,
    reviewedById: reviewerId,
    reviewedAt: new Date(),
  })

  await enqueueNotification({
    event: 'REQUEST_REJECTED',
    organizationId,
    clientId: request.clientId,
    requestId: id,
    metadata: { requestTitle: request.title, rejectionReason: data.reason },
  })
  await onRequestStatus(id, 'REJECTED', await staffActor(reviewerId), data.reason)

  await publishOrgEvent(organizationId, { event: 'request:changed', data: {} })

  return updated
}

export async function countPendingRequests(organizationId: string, scope: StaffScope = { kind: 'ALL' }): Promise<number> {
  return prisma.request.count({ where: { organizationId, status: 'PENDING', ...requestWhere(scope) } })
}

// Request the office user is about to read or act on: out of their scope answers 404 (never reveals
// that it exists). Clients have their own access check.
export async function assertRequestInStaffScope(requestId: string, organizationId: string, scope: StaffScope): Promise<void> {
  if (scope.kind === 'ALL') return
  const exists = await prisma.request.count({ where: { id: requestId, organizationId } })
  if (!exists) return // the service answers its usual 404
  const visible = await prisma.request.count({ where: { id: requestId, organizationId, ...requestWhere(scope) } })
  if (!visible) throw new AppError(404, 'Solicitação não encontrada')
}
