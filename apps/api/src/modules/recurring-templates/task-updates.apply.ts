import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'
import { AppError } from '@/errors/AppError'
import { queueNotice, saveNotice } from '@/lib/queue'
import { retryOnDeadlock } from '@/lib/tx-retry'
import { publishBoardEvent } from '@/lib/sse'
import { recordAudit, toAuditActor } from '@/modules/audit/audit.service'
import { afterStatusChange } from '@/modules/os/os-deadline.service'
import { assertDisregardReason } from '@/modules/tasks/task-reason'
import { lockTaskForPristineCheck } from '@/modules/tasks/task-pristine'
import { AUDITED_TX, resolveActorName, type Actor } from '@/modules/tasks/tasks.service'
import { generateOccurrence, HAD_MOVEMENT, UNEXPECTED_FAILURE } from './generate-occurrence'
import { planTaskUpdates, type AdjustPatch, type FieldChange, type TaskUpdateRow } from './task-updates.plan'

// Takes the template to one task already created. Everything is decided again here, whatever the preview said:
// a task something happened to meanwhile is never deleted.

export type UpdateAction = 'REGENERATE' | 'ADJUST' | 'REPLACE'
export type UpdateOutcome =
  // CREATED: the new task; UPDATED: the same one, adjusted; MOVED: something happened to it, left as it was
  | { status: 'CREATED' | 'UPDATED' | 'MOVED' | 'EQUAL'; taskId: string }
  | { status: 'FAILED'; errorMessage: string }

export interface ApplyInput {
  organizationId: string
  taskId: string
  action: UpdateAction
  overwriteText: boolean
  actor: Actor
  // REPLACE only
  reason?: string
  // Of the preview the person confirmed: with another template the answer would be another
  expectedTemplate?: string
  // Item of a batch: marked in the transaction that does it, so resuming never does it twice
  batchItemId?: string
  // ADJUST: the client is told (a task created again has the notice of new tasks)
  notifyClient?: boolean
}

export const TEMPLATE_CHANGED = 'A recorrência mudou depois do pedido. Confira a prévia de novo.'
const CLOSED = 'A tarefa já foi concluída ou desconsiderada'
const NOT_DELIVERED = { deliveredAt: null, attachmentId: null }
const SYSTEM = { actorType: 'system', actorId: 'system', actorName: 'Sistema (checklist)' }

export async function applyTaskUpdate(input: ApplyInput): Promise<UpdateOutcome> {
  try {
    return input.action === 'ADJUST' ? await adjust(input) : await createAgain(input)
  } catch (err) {
    if (err instanceof AppError) {
      return err.message === HAD_MOVEMENT ? { status: 'MOVED', taskId: input.taskId } : { status: 'FAILED', errorMessage: err.message }
    }
    logger.error({ organizationId: input.organizationId, taskId: input.taskId, action: input.action, error: err instanceof Error ? err.name : 'unknown' }, 'recurring task not updated')
    return { status: 'FAILED', errorMessage: UNEXPECTED_FAILURE }
  }
}

async function rowOf(db: Prisma.TransactionClient, input: ApplyInput): Promise<{ row: TaskUpdateRow; templateId: string }> {
  const { organizationId, taskId, overwriteText } = input
  const plan = await planTaskUpdates(db, organizationId, { taskId, overwriteText })
  if (input.expectedTemplate && input.expectedTemplate !== plan.templateHash) throw new AppError(409, TEMPLATE_CHANGED)
  const [row] = plan.rows
  if (!row) throw new AppError(404, 'Tarefa não encontrada')
  if (row.group === 'CLOSED') throw new AppError(409, CLOSED)
  if (row.group === 'BLOCKED') throw new AppError(409, row.reason ?? UNEXPECTED_FAILURE)
  return { row, templateId: plan.templateId }
}

async function createAgain(input: ApplyInput): Promise<UpdateOutcome> {
  const { organizationId, taskId, actor } = input
  const disregardReason = input.action === 'REPLACE' ? assertDisregardReason(input.reason) : undefined
  const { row, templateId } = await rowOf(prisma, input)
  if (row.group === 'EQUAL') return { status: 'EQUAL', taskId }
  if (input.action === 'REGENERATE' && row.movements.length > 0) return { status: 'MOVED', taskId }
  if (!row.occurrence) return { status: 'FAILED', errorMessage: UNEXPECTED_FAILURE }

  const outcome = await generateOccurrence({
    organizationId, templateId, clientId: row.clientId, occurrence: row.occurrence, allowSkipped: true, batchItemId: input.batchItemId,
    replace: { taskId, actor, disregardReason },
  })
  if (outcome.status === 'FAILED') return outcome
  if (outcome.status !== 'SUCCESS') return { status: 'FAILED', errorMessage: 'Já existe outra tarefa gerada para esse vencimento' }
  if (disregardReason !== undefined) await tell(taskId, row.status, 'DISREGARDED', actor)
  return { status: 'CREATED', taskId: outcome.taskId }
}

async function adjust(input: ApplyInput): Promise<UpdateOutcome> {
  const { organizationId, taskId, actor } = input
  const actorName = await resolveActorName(actor.id, actor.type)
  const done = await retryOnDeadlock(() => prisma.$transaction(async (tx) => {
    // Also holds files and comments arriving now: a document leaves only if nobody touched it
    await lockTaskForPristineCheck(tx, taskId)
    const { row } = await rowOf(tx, input)
    const { patch, occurrence, changes } = row
    if (!patch || !occurrence || changes.length === 0) return null

    const status = await applyPatch(tx, row, patch)
    await tx.recurringGenerationLog.updateMany({ where: { taskId }, data: { competence: occurrence.competence, dueMonth: occurrence.dueMonth } })
    await tx.taskHistory.create({
      data: { taskId, action: 'adjusted_to_model', toValue: changes.map(sentence).join('; '), actorType: actor.type, actorId: actor.id, actorName },
    })
    let noticeId: string | null = null
    if (input.batchItemId) {
      await tx.recurringBatchItem.update({
        where: { id: input.batchItemId }, data: { status: 'UPDATED', taskId, errorMessage: null, noticeDueAt: input.notifyClient ? new Date() : null },
      })
    } else if (input.notifyClient) {
      noticeId = await saveNotice(tx, { event: 'RECURRING_TASKS_ADJUSTED', organizationId, clientId: row.clientId, taskIds: [taskId], metadata: {} })
    }
    await recordAudit(tx, toAuditActor(actor, actorName), {
      organizationId, action: 'task.adjusted', entityType: 'task', entityId: taskId, clientId: row.clientId,
      summary: `${actorName} ajustou a tarefa "${row.title}" ao modelo da recorrência`, snapshot: { changes, overwriteText: input.overwriteText, notifyClient: input.notifyClient ?? false },
    })
    return { from: row.status, to: status, noticeId }
  }, AUDITED_TX))
  if (!done) return { status: 'EQUAL', taskId }

  if (done.noticeId) {
    await queueNotice(done.noticeId).catch((err: unknown) => {
      logger.warn({ noticeId: done.noticeId, organizationId, error: err instanceof Error ? err.name : 'unknown' }, 'notification not queued now; the worker will find it')
    })
  }
  await tell(taskId, done.from, done.to, null)
  return { status: 'UPDATED', taskId }
}

// Instructions can be pages long: the whole text is in the audit trail
export const shorten = (text: string) => (text.length > SHOWN ? `${text.slice(0, SHOWN)}…` : text)
const SHOWN = 200

const sentence = ({ field, before, after }: FieldChange) =>
  before === null ? `${field}: incluído ${shorten(after ?? '')}` : after === null ? `${field}: retirado ${shorten(before)}` : `${field}: ${shorten(before)} → ${shorten(after)}`

// Returns the status it ends with. Never DONE: what finishes a task is someone's work, not a template
async function applyPatch(tx: Prisma.TransactionClient, row: TaskUpdateRow, patch: AdjustPatch): Promise<TaskUpdateRow['status']> {
  const { taskId } = row
  const last = async (rows: Promise<{ _max: { position: number | null } }>) => ((await rows)._max.position ?? -1) + 1
  // Answering a document or delivering one does not take the task's lock: asked again in the write itself, and
  // anything touched since the plan leaves the whole task as it was
  const requests = await tx.taskDocumentRequirement.deleteMany({ where: { taskId, id: { in: patch.removeRequestIds }, status: 'PENDING', attachmentId: null } })
  const deliveries = await tx.taskDeliverable.deleteMany({ where: { taskId, id: { in: patch.removeDeliveryIds }, ...NOT_DELIVERED } })
  if (requests.count !== patch.removeRequestIds.length || deliveries.count !== patch.removeDeliveryIds.length) throw new AppError(409, HAD_MOVEMENT)
  if (patch.addRequests.length > 0) {
    const from = await last(tx.taskDocumentRequirement.aggregate({ where: { taskId }, _max: { position: true } }))
    await tx.taskDocumentRequirement.createMany({ data: patch.addRequests.map((name, i) => ({ taskId, name, position: from + i })) })
  }
  if (patch.addDeliveries.length > 0) {
    const from = await last(tx.taskDeliverable.aggregate({ where: { taskId }, _max: { position: true } }))
    await tx.taskDeliverable.createMany({ data: patch.addDeliveries.map((d, i) => ({ taskId, ...d, position: from + i })) })
  }
  for (const { id, ...data } of patch.updateDeliveries) {
    const { count } = await tx.taskDeliverable.updateMany({ where: { id, taskId, ...NOT_DELIVERED }, data })
    if (count === 0) throw new AppError(409, HAD_MOVEMENT)
  }

  const waiting = await tx.taskDocumentRequirement.count({ where: { taskId, status: { in: ['PENDING', 'REJECTED'] } } })
  const status = patch.addRequests.length > 0 ? 'BLOCKED' : patch.removeRequestIds.length > 0 && row.status === 'BLOCKED' && waiting === 0 ? 'OPEN' : row.status
  await tx.task.update({ where: { id: taskId }, data: { ...patch.data, status, ...(patch.snapshot && { modelSnapshot: patch.snapshot }) } })
  if (status !== row.status) await tx.taskHistory.create({ data: { taskId, action: 'status_changed', fromValue: row.status, toValue: status, ...SYSTEM } })
  return status
}

// The task is already saved: an error here is ours to look at, not a failure to report
async function tell(taskId: string, from: string, to: string, actor: Actor | null): Promise<void> {
  try {
    await tellOthers(taskId, from, to, actor)
  } catch (err) {
    logger.error({ taskId, error: err instanceof Error ? err.name : 'unknown' }, 'recurring task updated, but not what depends on it')
  }
}

async function tellOthers(taskId: string, from: string, to: string, actor: Actor | null): Promise<void> {
  await afterStatusChange(taskId, from, to, actor ? { id: actor.id, name: await resolveActorName(actor.id, actor.type) } : null)
  const task = await prisma.task.findUnique({ where: { id: taskId }, select: { column: { select: { boardId: true } } } })
  if (task) await publishBoardEvent(task.column.boardId, { event: 'task:updated', data: { taskId } })
}
