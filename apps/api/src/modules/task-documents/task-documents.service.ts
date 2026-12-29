import { storageSafeName } from '@/lib/upload-policy'
import { prisma } from '@/lib/prisma'
import { afterStatusChange, syncPause } from '@/modules/os/os-deadline.service'
import { AppError } from '@/errors/AppError'
import { uploadFile, getSignedDownloadUrl } from '@/lib/b2'
import { dropMoreDocumentsNotice, enqueueNotification, saveRecurringCompletedNotice, saveMoreDocumentsNotice } from '@/lib/queue'
import { publishBoardEvent } from '@/lib/sse'
import { onDocumentUploaded, onDocumentRemoved, onDocumentRejected, staffActor, clientActor, onTaskBlocked, onTaskCompleted } from '@/modules/inbox/inbox-events'
import { resolveCompletedAt } from '@/lib/task-completion'
import { clientScopeFor, canSeeTask, type ClientAccessMode } from '@/modules/client-users/client-access'
import type { DocumentRequirementStatus, TaskStatus } from '@prisma/client'
import { parseMoney } from '@/lib/money'
import { assertClientActive } from '@/modules/clients/client-active'
import { assertProtocolEditable, upsertProtocolForDeliverable, replaceProtocolFileCore, discardUploadedAttachment } from '@/modules/protocols/protocol-from-deliverable'

// "YYYY-MM-DD" → midnight UTC (date-only label, same convention as Task.dueDate)
function parseDateOnly(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new AppError(400, 'Data de vencimento inválida')
  const d = new Date(`${value}T00:00:00.000Z`)
  if (Number.isNaN(d.getTime())) throw new AppError(400, 'Data de vencimento inválida')
  return d
}

export interface UploadPayload {
  filename: string
  mimeType: string
  size: number
  buffer: Buffer
}

async function getOrgSlug(organizationId: string): Promise<string> {
  const org = await prisma.organization.findUnique({ where: { id: organizationId }, select: { slug: true } })
  return org?.slug ?? organizationId
}

// --- Document trail (task history) ------------------------------------------------------------
// Every step of a requested/delivered document is a history line with the person and the file.
type TrailActor = { type: 'user'; id: string } | { type: 'client'; clientUserId: string }

async function trailActorName(actor: TrailActor, taskId: string): Promise<{ actorType: string; actorId: string; actorName: string }> {
  if (actor.type === 'user') {
    const user = await prisma.user.findUnique({ where: { id: actor.id }, select: { name: true } })
    return { actorType: 'user', actorId: actor.id, actorName: user?.name ?? 'Escritório' }
  }
  // The client is a person of a company: "RH (ACME)"
  const [cu, task] = await Promise.all([
    prisma.clientUser.findUnique({ where: { id: actor.clientUserId }, select: { name: true } }),
    prisma.task.findUnique({ where: { id: taskId }, select: { column: { select: { board: { select: { client: { select: { name: true } } } } } } } }),
  ])
  const company = task?.column.board.client.name
  return { actorType: 'client', actorId: actor.clientUserId, actorName: company ? `${cu?.name ?? 'Cliente'} (${company})` : (cu?.name ?? 'Cliente') }
}

export async function trail(taskId: string, action: string, actor: TrailActor, fromValue: string | null, toValue: string | null): Promise<void> {
  await prisma.taskHistory.create({ data: { taskId, action, fromValue, toValue, ...(await trailActorName(actor, taskId)) } })
  // Every document step changes what an open panel shows (office or portal): refresh it in real time
  const task = await prisma.task.findUnique({ where: { id: taskId }, select: { column: { select: { boardId: true } } } })
  if (task) await publishBoardEvent(task.column.boardId, { event: 'task:updated', data: { taskId } })
}

export async function verifyTaskAccess(taskId: string, organizationId: string, clientUserId?: string, mode: ClientAccessMode = 'write') {
  const scope = clientUserId ? await clientScopeFor(mode, clientUserId) : undefined
  const boardWhere = scope ? { organizationId, clientId: { in: scope.clientIds } } : { organizationId }
  const task = await prisma.task.findFirst({
    where: { id: taskId, column: { board: boardWhere } },
    include: { column: { include: { board: { select: { clientId: true, client: { select: { isActive: true } } } } } } },
  })
  if (!task) throw new AppError(404, 'Tarefa não encontrada')
  // clientUserId presente = chamada vindo do portal — tarefa marcada como não-visível pro
  // cliente (ex: SPED, controle interno), ou fora do departamento a que o ClientUser tem
  // acesso, responde 404 igual "não existe", nunca 403 (não revela que a tarefa existe).
  // Chamada do lado do escritório (clientUserId ausente) nunca é filtrada por isso.
  if (scope && (!task.visibleToClient || !canSeeTask(scope, task.column.board.clientId, task.departmentId))) {
    throw new AppError(404, 'Tarefa não encontrada')
  }
  return task
}

export const CLIENT_FILE_LOCKED = 'O escritório já está conferindo. Para trocar o arquivo, fale na conversa.'
const FILE_CHANGED_UNDER_REVIEW = 'O cliente trocou ou removeu o arquivo enquanto você conferia. Abra o arquivo atual.'
const CLOSED: TaskStatus[] = ['DONE', 'DISREGARDED']
const OFFICE_STARTED: TaskStatus[] = ['STARTED', ...CLOSED]
const TASK_CLOSED = 'A tarefa já foi encerrada pelo escritório'

const OFFICE_FILE = 'Este arquivo foi anexado pelo escritório. Para trocar, fale na conversa.'
const REMOVE_ONLY_UNDER_REVIEW = 'Só dá para remover um arquivo que ainda está em conferência. Envie o arquivo certo no lugar do recusado.'
const CHANGED_MEANWHILE = 'Este documento mudou enquanto você fazia a alteração. Atualize a página e tente de novo.'

// The client may take back or replace a file under review that they sent, until the office starts on
// it: the document is approved, the task is "Iniciado" (or closed), or someone took the task over
// ("assumir"). A file the office attached for the client stays with the office.
export function clientCanChangeFile(requirementStatus: DocumentRequirementStatus, taskStatus: TaskStatus, assumed: boolean, sentByClient: boolean): boolean {
  return requirementStatus === 'UPLOADED' && sentByClient && !OFFICE_STARTED.includes(taskStatus) && !assumed
}

// The same lock, as a condition of the write itself (the office may start at the very same instant)
const officeNotStarted = { status: { notIn: OFFICE_STARTED }, history: { none: { action: 'assumed' } } } as const

async function clientSentFile(attachmentId: string | null): Promise<boolean> {
  if (!attachmentId) return false
  const a = await prisma.attachment.findUnique({ where: { id: attachmentId }, select: { uploadedByClientUserId: true } })
  return !!a?.uploadedByClientUserId
}

// Read again after a refused write, to tell the client why
async function officeStarted(taskId: string): Promise<boolean> {
  const t = await prisma.task.findUnique({ where: { id: taskId }, select: { status: true } })
  return (!!t && OFFICE_STARTED.includes(t.status)) || (await wasAssumed(taskId))
}

export async function wasAssumed(taskId: string): Promise<boolean> {
  return (await prisma.taskHistory.count({ where: { taskId, action: 'assumed' } })) > 0
}

// What a screen gets of a document's file (the client included): no storage key, no uploader ids
const ATTACHMENT_FILE = { id: true, filename: true, mimeType: true, size: true, reviewStatus: true, createdAt: true, storageKey: true } as const

// Nor who reviewed it at the office
const REVIEWER = { reviewedById: true } as const

export async function listTaskDocuments(taskId: string, organizationId: string, clientUserId?: string) {
  const task = await verifyTaskAccess(taskId, organizationId, clientUserId, 'read')
  const assumed = clientUserId ? await wasAssumed(taskId) : false

  const [requirements, deliverables] = await Promise.all([
    prisma.taskDocumentRequirement.findMany({ where: { taskId }, orderBy: { position: 'asc' }, omit: REVIEWER, include: { attachment: { select: { ...ATTACHMENT_FILE, uploadedByClientUserId: true } } } }),
    prisma.taskDeliverable.findMany({ where: { taskId }, orderBy: { position: 'asc' }, include: { attachment: { select: ATTACHMENT_FILE } } }),
  ])
  // The storage key only signs the link: it never leaves the API
  const present = async <T extends { attachment: { storageKey: string } | null }>(row: T) => {
    const { attachment, ...rest } = row
    const { storageKey, ...file } = attachment ?? { storageKey: '' }
    return { ...rest, attachment: attachment ? file : null, signedUrl: attachment ? await getSignedDownloadUrl(storageKey) : null }
  }

  return {
    requirements: await Promise.all(requirements.map(async (r) => {
      // Who sent the file only decides the portal flag: uploader ids never leave the API
      const sentByClient = !!r.attachment?.uploadedByClientUserId
      const attachment = r.attachment ? (({ uploadedByClientUserId: _u, ...file }) => file)(r.attachment) : null
      return {
        ...(await present({ ...r, attachment })),
        // For the portal: whether the client may still replace or take back the file
        ...(clientUserId ? { clientCanChange: task.column.board.client.isActive && clientCanChangeFile(r.status, task.status, assumed, sentByClient) } : {}),
      }
    })),
    deliverables: await Promise.all(deliverables.map(present)),
  }
}

export async function addDocumentRequirement(taskId: string, organizationId: string, name: string, actorId: string) {
  const task = await verifyTaskAccess(taskId, organizationId)
  if (task.visibleToClient) await assertClientActive(task.column.board.clientId)
  const position = await prisma.taskDocumentRequirement.count({ where: { taskId } })
  const requirement = await prisma.taskDocumentRequirement.create({ data: { taskId, name, position } })
  await trail(taskId, 'document_requested', { type: 'user', id: actorId }, null, name)

  await recalculateTaskStatus(taskId)
  // Already stopped: its status does not change, and the client would never hear of this one
  if (task.status === 'BLOCKED' && task.visibleToClient) {
    await saveMoreDocumentsNotice({ organizationId, clientId: task.column.board.clientId, taskId })
  }

  return requirement
}

export async function addDeliverable(taskId: string, organizationId: string, name: string, actorId: string, requiresPayment = false) {
  await verifyTaskAccess(taskId, organizationId)
  const position = await prisma.taskDeliverable.count({ where: { taskId } })
  const deliverable = await prisma.taskDeliverable.create({ data: { taskId, name, position, requiresPayment } })
  await trail(taskId, 'deliverable_requested', { type: 'user', id: actorId }, null, name)
  return deliverable
}

export async function uploadForRequirement(
  taskId: string,
  requirementId: string,
  organizationId: string,
  actor: { id: string; type: 'user' | 'client' },
  clientUserId: string | undefined,
  payload: UploadPayload,
) {
  const task = await verifyTaskAccess(taskId, organizationId, clientUserId)
  const requirement = await prisma.taskDocumentRequirement.findFirst({ where: { id: requirementId, taskId } })
  if (!requirement) throw new AppError(404, 'Documento não encontrado')
  if (actor.type === 'user' && task.visibleToClient) await assertClientActive(task.column.board.clientId)
  // The client sends while the office still waits for it: an approved document is the record of what
  // was accepted, and a finished task takes nothing more (the office itself may still replace a file)
  if (actor.type === 'client') {
    if (requirement.status === 'APPROVED') throw new AppError(409, 'Este documento já foi aprovado pelo escritório')
    if (CLOSED.includes(task.status)) throw new AppError(409, TASK_CLOSED)
    // Replacing a file under review: only until the office starts on it (pending/refused always open)
    if (requirement.status === 'UPLOADED') {
      if (!(await clientSentFile(requirement.attachmentId))) throw new AppError(409, OFFICE_FILE)
      if (!clientCanChangeFile(requirement.status, task.status, await wasAssumed(taskId), true)) throw new AppError(409, CLIENT_FILE_LOCKED)
    }
  }

  const orgSlug = await getOrgSlug(organizationId)
  const storageKey = `task-documents/${orgSlug}/${taskId}/${Date.now()}-${storageSafeName(payload.filename)}`
  await uploadFile(storageKey, payload.buffer, payload.mimeType)

  const attachment = await prisma.attachment.create({
    data: {
      taskId,
      filename: payload.filename,
      mimeType: payload.mimeType,
      size: payload.size,
      storageKey,
      uploadedBy: actor.type === 'user' ? actor.id : undefined,
      uploadedByClient: actor.type === 'client' ? task.column.board.clientId : undefined,
      uploadedByClientUserId: actor.type === 'client' ? clientUserId : undefined,
      requirementId,
      reviewStatus: 'PENDING_REVIEW',
    },
  })

  // The client's file lands only if the request is still as it was read: the upload takes seconds, and
  // the office may have approved (or the client replaced it in another tab) meanwhile. The office's own
  // upload keeps replacing whatever is there.
  const landed = await prisma.$transaction(async (tx) => {
    const { count } = await tx.taskDocumentRequirement.updateMany({
      where: {
        id: requirementId,
        ...(actor.type === 'client'
          ? { status: requirement.status, attachmentId: requirement.attachmentId, task: requirement.status === 'UPLOADED' ? officeNotStarted : { status: { notIn: CLOSED } } }
          : {}),
      },
      data: { status: 'UPLOADED', attachmentId: attachment.id, rejectionReason: null },
    })
    if (count === 0) return false
    // A previous file the office never reviewed is now superseded (refused/approved ones keep their result)
    if (requirement.attachmentId) {
      await tx.attachment.updateMany({ where: { id: requirement.attachmentId, reviewStatus: 'PENDING_REVIEW' }, data: { reviewStatus: 'REPLACED' } })
    }
    return true
  })
  if (!landed) {
    await discardUploadedAttachment(attachment.id)
    const now = await prisma.taskDocumentRequirement.findUnique({ where: { id: requirementId }, select: { status: true, task: { select: { status: true } } } })
    if (now && requirement.status !== 'UPLOADED' && CLOSED.includes(now.task.status)) throw new AppError(409, TASK_CLOSED)
    throw new AppError(409, now?.status === 'APPROVED' || (await officeStarted(taskId)) ? CLIENT_FILE_LOCKED : CHANGED_MEANWHILE)
  }
  await trail(taskId, 'document_uploaded', actor.type === 'client' && clientUserId ? { type: 'client', clientUserId } : { type: 'user', id: actor.id }, requirement.name, payload.filename)

  await recalculateTaskStatus(taskId, { silentToClient: actor.type === 'client' })
  if (actor.type === 'client' && clientUserId) {
    await onDocumentUploaded(taskId, await clientActor(clientUserId), requirement.name)
  }

  return prisma.taskDocumentRequirement.findUniqueOrThrow({
    where: { id: requirementId },
    omit: REVIEWER,
    include: { attachment: { select: { id: true, filename: true, mimeType: true, size: true, reviewStatus: true, createdAt: true } } },
  })
}

// The client takes back a file sent by mistake, while the office has not started on it. The file is
// not deleted: the office still sees it, marked as removed by the client, and the history says so.
export async function removeClientFile(taskId: string, requirementId: string, organizationId: string, clientUserId: string) {
  const task = await verifyTaskAccess(taskId, organizationId, clientUserId)
  const requirement = await prisma.taskDocumentRequirement.findFirst({
    where: { id: requirementId, taskId }, include: { attachment: { select: { id: true, filename: true, uploadedByClientUserId: true } } },
  })
  if (!requirement) throw new AppError(404, 'Documento não encontrado')
  if (requirement.status === 'APPROVED') throw new AppError(409, CLIENT_FILE_LOCKED)
  if (requirement.status === 'REJECTED') throw new AppError(409, REMOVE_ONLY_UNDER_REVIEW)
  if (requirement.status !== 'UPLOADED' || !requirement.attachment) throw new AppError(409, 'Não há arquivo enviado para remover')
  if (!requirement.attachment.uploadedByClientUserId) throw new AppError(409, OFFICE_FILE)
  if (!clientCanChangeFile(requirement.status, task.status, await wasAssumed(taskId), true)) throw new AppError(409, CLIENT_FILE_LOCKED)
  const file = requirement.attachment

  const removed = await prisma.$transaction(async (tx) => {
    // Guarded: the file is still the one read and the office has not started (approved, "Iniciado",
    // closed or assumed) — checked in the write itself, not only before it
    const { count } = await tx.taskDocumentRequirement.updateMany({
      where: { id: requirementId, status: 'UPLOADED', attachmentId: file.id, task: officeNotStarted },
      data: { status: 'PENDING', attachmentId: null },
    })
    if (count === 0) return false
    await tx.attachment.updateMany({ where: { id: file.id, reviewStatus: 'PENDING_REVIEW' }, data: { reviewStatus: 'REMOVED_BY_CLIENT' } })
    return true
  })
  if (!removed) {
    const now = await prisma.taskDocumentRequirement.findUnique({ where: { id: requirementId }, select: { status: true } })
    throw new AppError(409, now?.status === 'APPROVED' || (await officeStarted(taskId)) ? CLIENT_FILE_LOCKED : CHANGED_MEANWHILE)
  }
  await trail(taskId, 'document_removed', { type: 'client', clientUserId }, requirement.name, file.filename)
  // Back to waiting for the client — without telling the client their own task is now blocked
  await recalculateTaskStatus(taskId, { silentToClient: true })
  await onDocumentRemoved(taskId, await clientActor(clientUserId), requirement.name)
  return prisma.taskDocumentRequirement.findUniqueOrThrow({ where: { id: requirementId }, omit: REVIEWER })
}

// Client's "Nada a enviar" (value=true) and its undo (false). Both are refused once the office closed the task.
export async function setNotApplicable(
  taskId: string,
  requirementId: string,
  organizationId: string,
  clientUserId: string,
  value: boolean,
) {
  const task = await verifyTaskAccess(taskId, organizationId, clientUserId)
  const requirement = await prisma.taskDocumentRequirement.findFirst({ where: { id: requirementId, taskId } })
  if (!requirement) throw new AppError(404, 'Documento não encontrado')

  if (value && requirement.status !== 'PENDING' && requirement.status !== 'REJECTED') {
    throw new AppError(409, 'Esse documento já foi enviado ou resolvido')
  }
  if (!value && requirement.status !== 'NOT_APPLICABLE') throw new AppError(409, 'Esse documento não está marcado como "Nada a enviar"')
  // Recalculating a closed task with something still pending would open it again
  if (CLOSED.includes(task.status)) throw new AppError(409, !value && task.status === 'DONE' ? 'A tarefa já foi concluída' : TASK_CLOSED)
  // Guarded: still as it was read, in a task still open
  const { count } = await prisma.taskDocumentRequirement.updateMany({
    where: { id: requirementId, status: requirement.status, task: { status: { notIn: CLOSED } } },
    data: value ? { status: 'NOT_APPLICABLE', rejectionReason: null, reviewedById: null, reviewedAt: null } : { status: 'PENDING' },
  })
  if (count === 0) throw new AppError(409, CHANGED_MEANWHILE)
  await trail(taskId, value ? 'document_not_applicable' : 'document_not_applicable_undone', { type: 'client', clientUserId }, null, requirement.name)

  await recalculateTaskStatus(taskId, { silentToClient: true })
  return prisma.taskDocumentRequirement.findUniqueOrThrow({ where: { id: requirementId }, omit: REVIEWER })
}

export async function reviewDocumentRequirement(
  taskId: string,
  requirementId: string,
  organizationId: string,
  reviewerId: string,
  decision: 'APPROVED' | 'REJECTED',
  rejectionReason: string | undefined,
  // The file the reviewer looked at (screens send it); a different current file refuses the review
  expectedAttachmentId?: string,
) {
  const { visibleToClient, column } = await verifyTaskAccess(taskId, organizationId)
  const requirement = await prisma.taskDocumentRequirement.findFirst({ where: { id: requirementId, taskId } })
  if (!requirement) throw new AppError(404, 'Documento não encontrado')
  // Refusing asks the client for another file; accepting only closes what was open
  if (decision === 'REJECTED' && visibleToClient) await assertClientActive(column.board.clientId)
  // A client's "Nada a enviar" can be contested (rejected with a reason), never approved again
  if (expectedAttachmentId !== undefined && expectedAttachmentId !== requirement.attachmentId) {
    throw new AppError(409, FILE_CHANGED_UNDER_REVIEW)
  }

  const contestingNotApplicable = requirement.status === 'NOT_APPLICABLE' && decision === 'REJECTED'
  if (requirement.status !== 'UPLOADED' && !contestingNotApplicable) {
    throw new AppError(422, 'Só é possível avaliar um documento que já foi enviado')
  }
  if (decision === 'REJECTED' && !rejectionReason) {
    throw new AppError(422, 'Motivo da rejeição é obrigatório')
  }

  const reviewedAt = new Date()
  // Guarded: the request still holds the same file and status that were read (the client may have
  // replaced or removed it a moment ago)
  const { count } = await prisma.taskDocumentRequirement.updateMany({
    where: { id: requirementId, status: requirement.status, attachmentId: requirement.attachmentId },
    data: {
      status: decision,
      rejectionReason: decision === 'REJECTED' ? rejectionReason : null,
      reviewedById: reviewerId,
      reviewedAt,
    },
  })
  if (count === 0) throw new AppError(409, FILE_CHANGED_UNDER_REVIEW)
  const updated = await prisma.taskDocumentRequirement.findUniqueOrThrow({ where: { id: requirementId } })

  // The file keeps its own result (the request moves on with the next file)
  const reviewer: TrailActor = { type: 'user', id: reviewerId }
  if (contestingNotApplicable) {
    await trail(taskId, 'document_contested', reviewer, requirement.name, rejectionReason ?? null)
  } else {
    const file = requirement.attachmentId
      ? await prisma.attachment.update({
          where: { id: requirement.attachmentId },
          data: { reviewStatus: decision, rejectionReason: decision === 'REJECTED' ? rejectionReason : null, reviewedAt, reviewedById: reviewerId },
          select: { filename: true },
        })
      : null
    if (decision === 'APPROVED') await trail(taskId, 'document_approved', reviewer, requirement.name, file?.filename ?? null)
    else await trail(taskId, 'document_rejected', reviewer, file ? `${requirement.name} — ${file.filename}` : requirement.name, rejectionReason ?? null)
  }

  // Refused rings below; approved with others still pending is nothing new for the client
  await recalculateTaskStatus(taskId, { bell: false })

  if (decision === 'REJECTED') {
    const task = await prisma.task.findUniqueOrThrow({
      where: { id: taskId },
      include: { column: { include: { board: { select: { clientId: true } } } } },
    })
    await enqueueNotification({
      event: 'DOCUMENT_REJECTED',
      organizationId,
      clientId: task.column.board.clientId,
      taskId,
      metadata: { taskTitle: task.title, documentName: requirement.name, rejectionReason: rejectionReason! },
    })
    await onDocumentRejected(taskId, await staffActor(reviewerId), requirement.name, rejectionReason!)
  }

  return updated
}

export async function deliverDocument(
  taskId: string,
  deliverableId: string,
  organizationId: string,
  actor: { id: string },
  payload: UploadPayload,
  payment: { amount?: string; paymentDueDate?: string } = {},
  // robot = confirmed from the document reader queue (history says the robot checked it)
  options: { source?: 'robot'; warnings?: string[] } = {},
) {
  const { visibleToClient, column } = await verifyTaskAccess(taskId, organizationId)
  const deliverable = await prisma.taskDeliverable.findFirst({ where: { id: deliverableId, taskId }, include: { protocol: true } })
  if (!deliverable) throw new AppError(404, 'Entregável não encontrado')
  // An internal delivery never reaches the client, unless they already have this document
  if (visibleToClient || deliverable.protocol) await assertClientActive(column.board.clientId)
  // The robot only fills a pending delivery; replacing a file is a person's decision
  const onlyIfPending = options.source === 'robot'
  if (onlyIfPending && deliverable.deliveredAt) throw new AppError(409, 'Essa entrega já foi feita')
  // ... and never swaps a document the client already has (that is done by hand, in the drawer)
  if (onlyIfPending && deliverable.protocol) throw new AppError(409, 'O cliente já tem um documento nesta entrega — substitua pelo drawer da tarefa')

  // Validate everything before uploading: a refused delivery leaves no orphan file behind
  if (deliverable.protocol) assertProtocolEditable(deliverable.protocol)
  let amount: string | undefined
  if (deliverable.requiresPayment) {
    if (!payment.amount?.trim()) throw new AppError(400, 'Informe o valor da guia')
    amount = parseMoney(payment.amount)
  }
  const paymentDueDate = deliverable.requiresPayment && payment.paymentDueDate ? parseDateOnly(payment.paymentDueDate) : undefined

  const orgSlug = await getOrgSlug(organizationId)
  const storageKey = `task-documents/${orgSlug}/${taskId}/${Date.now()}-${storageSafeName(payload.filename)}`
  await uploadFile(storageKey, payload.buffer, payload.mimeType)

  const attachment = await prisma.attachment.create({
    data: {
      taskId, filename: payload.filename, mimeType: payload.mimeType, size: payload.size, storageKey,
      uploadedBy: actor.id,
    },
  })

  // Re-delivery of a document the client already has: swap it first (guarded write). If a payment
  // or cancellation landed since the check above, nothing of the delivery changes and the new file
  // is discarded — no checklist pointing at one file while the client sees another.
  if (deliverable.protocol) {
    const task = await prisma.task.findUniqueOrThrow({ where: { id: taskId }, select: { dueDate: true } })
    try {
      await replaceProtocolFileCore(deliverable.protocol.id, attachment.id, actor, {
        amount: amount ?? deliverable.amount?.toString() ?? null,
        dueDate: paymentDueDate ?? deliverable.paymentDueDate ?? task.dueDate,
      })
    } catch (err) {
      await discardUploadedAttachment(attachment.id)
      throw err
    }
  }

  const deliveryData = {
    attachmentId: attachment.id, deliveredById: actor.id, deliveredAt: new Date(),
    ...(amount !== undefined ? { amount } : {}),
    ...(paymentDueDate !== undefined ? { paymentDueDate } : {}),
  }
  if (onlyIfPending) {
    // Guarded: a manual delivery that landed meanwhile wins, the robot's file is discarded
    const { count } = await prisma.taskDeliverable.updateMany({ where: { id: deliverableId, deliveredAt: null }, data: deliveryData })
    if (count === 0) {
      await discardUploadedAttachment(attachment.id)
      throw new AppError(409, 'Essa entrega já foi feita')
    }
  }
  const updated = onlyIfPending
    ? await prisma.taskDeliverable.findUniqueOrThrow({ where: { id: deliverableId } })
    : await prisma.taskDeliverable.update({ where: { id: deliverableId }, data: deliveryData })

  const statusBefore = (await prisma.task.findUniqueOrThrow({ where: { id: taskId }, select: { status: true } })).status
  await upsertProtocolForDeliverable(deliverableId, actor)
  // A delivery made despite the robot's warnings keeps them in the history, next to the file
  const warned = options.warnings && options.warnings.length > 0
  const action = options.source === 'robot' ? 'deliverable_delivered_robot' : warned ? 'deliverable_delivered_with_warnings' : 'deliverable_delivered'
  const toValue = warned ? `${payload.filename} — ${options.warnings!.join('; ')}` : payload.filename
  await trail(taskId, action, { type: 'user', id: actor.id }, deliverable.name, toValue)
  // The document delivered is already told, by the bell and by the message
  await recalculateTaskStatus(taskId, { bell: false, finished: false })

  return { ...updated, completion: await completionAfterDelivery(taskId, statusBefore) }
}

// Ponto único de disparo da notificação TASK_BLOCKED — chamado por recalculateTaskStatus (abaixo,
// quando um documento pendente/rejeitado bloqueia a tarefa), por tasks.service.ts's moveTask/
// updateTask, e por recurring-templates.service.ts's generateTaskForAssignment (uma tarefa
// recorrente pode nascer já BLOCKED quando o template exige documentos). A varredura original só
// buscava `task.update(` e por isso perdeu esse quarto ponto, que escreve o status via
// `task.create(` — não há garantia de que esses sejam os únicos; qualquer novo escritor de
// Task.status precisa chamar este helper. Só dispara na transição DE ENTRADA em BLOCKED, nunca em
// edições subsequentes enquanto já está bloqueada, nunca ao sair de BLOCKED, e nunca para uma
// tarefa que o cliente não pode ver no portal (visibleToClient=false) — esse check aqui barra
// ANTES de enfileirar (nunca chega a entrar na fila pra TASK_BLOCKED); notification.worker.ts
// tem o mesmo filtro pro branch de WhatsApp como segunda camada, cobrindo os demais eventos.
export async function notifyIfBlocked(
  taskId: string,
  previousStatus: TaskStatus,
  newStatus: TaskStatus,
  clientId: string,
  organizationId: string,
  visibleToClient: boolean,
  opts: { bell?: boolean } = {},
): Promise<void> {
  if (newStatus !== 'BLOCKED' || previousStatus === 'BLOCKED') return
  if (!visibleToClient) return
  await enqueueNotification({
    event: 'TASK_BLOCKED',
    organizationId,
    clientId,
    taskId,
    metadata: {},
  })
  await dropMoreDocumentsNotice('TASK_BLOCKED', { organizationId, taskId })
  if (opts.bell !== false) await onTaskBlocked(taskId)
}

// The other end: finished, whoever or whatever did it. Told when it happens, so moving the card later is only a move.
// Brought back from disregarded is silent, like everywhere else. bell: false when the caller rings by itself
export async function notifyIfCompleted(
  task: { id: string; title: string; visibleToClient: boolean; recurringTemplateId: string | null }, previousStatus: TaskStatus, newStatus: TaskStatus,
  clientId: string, organizationId: string, actorName: string, opts: { bell?: boolean } = {},
): Promise<void> {
  if (newStatus !== 'DONE' || previousStatus === 'DONE' || previousStatus === 'DISREGARDED' || !task.visibleToClient) return
  // The office finishes many of these in a row: message and bell go later, together
  if (task.recurringTemplateId) return saveRecurringCompletedNotice({ organizationId, clientId, taskId: task.id })
  await enqueueNotification({ event: 'TASK_COMPLETED', organizationId, clientId, taskId: task.id, metadata: { taskTitle: task.title } })
  if (opts.bell !== false) await onTaskCompleted(task.id, actorName)
}

// After a delivery: did it finish the task? AUTO_COMPLETED (the template completes it by itself),
// READY (everything resolved — the screen offers to complete it) or PENDING (something still missing)
export type DeliveryCompletion = 'AUTO_COMPLETED' | 'READY' | 'PENDING'

async function completionAfterDelivery(taskId: string, statusBefore: TaskStatus): Promise<DeliveryCompletion> {
  const task = await prisma.task.findUniqueOrThrow({
    where: { id: taskId },
    select: {
      status: true,
      documentRequirements: { select: { status: true } },
      deliverables: { select: { deliveredAt: true } },
      approvals: { where: { status: 'PENDING' }, select: { id: true } },
    },
  })
  if (task.status === 'DONE') return statusBefore === 'DONE' ? 'PENDING' : 'AUTO_COMPLETED'
  if (task.status === 'DISREGARDED') return 'PENDING'
  const resolved = task.documentRequirements.every((r) => r.status === 'APPROVED' || r.status === 'NOT_APPLICABLE')
    && task.deliverables.every((d) => d.deliveredAt !== null)
    && task.approvals.length === 0
  return resolved ? 'READY' : 'PENDING'
}

// silentToClient: the change came from the client's own action (e.g. taking back a file), so the
// "your task is blocked" notice to the client is not sent. bell false: whoever calls rings it, with better news.
// Finishing the task is told in any case, as nobody asked for it; finished false: the client already hears of what finished it
export async function recalculateTaskStatus(taskId: string, opts: { silentToClient?: boolean; bell?: boolean; finished?: boolean } = {}) {
  const task = await prisma.task.findUniqueOrThrow({
    where: { id: taskId },
    include: {
      documentRequirements: true,
      deliverables: true,
      approvals: { where: { status: 'PENDING' }, select: { id: true } },
      recurringTemplate: { select: { autoCompleteOnAllActivitiesDone: true } },
      osModel: { select: { autoCompleteOnAllDelivered: true } },
      column: { select: { board: { select: { clientId: true, organizationId: true } } } },
    },
  })

  // Disregarded is the office's decision for that period: a document left pending neither reopens it
  // as blocked nor completes it (reopening is done by hand, by changing the status)
  if (task.status === 'DISREGARDED') return
  // Done by the office a moment after the client's own write: what the client does never opens it again
  if (task.status === 'DONE' && opts.silentToClient) return

  // An OS waiting for another one keeps its status until released (never blocked nor completed here)
  if (task.osModelId && !task.releasedAt) {
    await syncPause(taskId)
    return
  }

  const hasPendingOrRejected = task.documentRequirements.some((d) => d.status === 'PENDING' || d.status === 'REJECTED')
  // "Nada a enviar" counts as resolved, like an approval
  const allRequirementsApproved = task.documentRequirements.every((d) => d.status === 'APPROVED' || d.status === 'NOT_APPLICABLE')
  const allDeliverablesDone = task.deliverables.every((d) => d.deliveredAt !== null)
  const autoComplete = task.recurringTemplate?.autoCompleteOnAllActivitiesDone ?? task.osModel?.autoCompleteOnAllDelivered ?? false

  let nextStatus: TaskStatus | undefined

  if (hasPendingOrRejected) {
    if (task.status !== 'BLOCKED') nextStatus = 'BLOCKED'
  } else if (autoComplete && allRequirementsApproved && allDeliverablesDone && task.approvals.length === 0 && task.status !== 'DONE') {
    nextStatus = 'DONE'
  } else if (task.status === 'BLOCKED') {
    // Impedimento resolvido (nada mais pendente/rejeitado) — mesmo sem conclusão automática
    // ligada, ou com entregáveis ainda faltando, o status "Com Impedimento" deixou de ser
    // verdade, então volta pra Aberto.
    nextStatus = 'OPEN'
  }

  if (nextStatus && nextStatus !== task.status) {
    const completedAt = resolveCompletedAt(task.status, nextStatus, new Date())
    const status = nextStatus
    // Written only if the status is still the one read above: someone may have disregarded (or otherwise
    // changed) the task in between, and the checklist must never overwrite a person's decision
    const changed = await prisma.$transaction(async (tx) => {
      const { count } = await tx.task.updateMany({ where: { id: taskId, status: task.status }, data: { status, completedAt } })
      if (count === 0) return false
      await tx.taskHistory.create({
        data: {
          taskId,
          action: 'status_changed',
          fromValue: task.status,
          toValue: status,
          actorType: 'system',
          actorId: 'system',
          actorName: 'Sistema (checklist)',
        },
      })
      return true
    })
    if (changed) {
      if (!opts.silentToClient) {
        await notifyIfBlocked(
          taskId, task.status, nextStatus, task.column.board.clientId, task.column.board.organizationId,
          task.visibleToClient, { bell: opts.bell },
        )
      }
      if (opts.finished !== false) {
        await notifyIfCompleted(task, task.status, nextStatus, task.column.board.clientId, task.column.board.organizationId, 'Sistema')
      }
      await afterStatusChange(taskId, task.status, nextStatus, null)
    }
  }
  // OS clock: a document pending or rejected on the client side pauses the internal deadline
  await syncPause(taskId)
}
