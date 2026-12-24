import type { RecurringBatchAction } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { AppError } from '@/errors/AppError'
import { recordAudit, toAuditActor } from '@/modules/audit/audit.service'
import { assertDisregardReason } from '@/modules/tasks/task-reason'
import { resolveActorName, type Actor } from '@/modules/tasks/tasks.service'
import { assertRoomForBatch, BATCH_TX } from './batches.service'
import { assertMonthsInReach } from './occurrences'
import { noticeClient } from './recurring-notices'
import { logger } from '@/lib/logger'
import { applyTaskUpdate, shorten } from './task-updates.apply'
import { planTaskUpdates, type TaskUpdatePlan, type TaskUpdateRow, type UpdateGroup } from './task-updates.plan'
import type { ApplyTaskUpdateBody, MovedAction, PreviewTaskUpdatesBody, StartTaskUpdatesBody, UpdateOptions } from './task-updates.schema'

// Taking a change of the template to the tasks already created: preview, then a batch the worker runs.

// The ones a person decides on come first and may be many; the others are only to look at
const LISTED = 1_000
const LISTED_OTHERS = 200
// Of each task
const CHANGES = 30
const CHANGED = 'Algo mudou depois da prévia. Confira de novo antes de confirmar.'

export type TaskUpdateView = Omit<TaskUpdateRow, 'occurrence' | 'patch'>
// Who the notice of adjusted tasks can reach with the switches of the office and of the template: it follows the
// ones of a new task, and "asking for documents" alone only covers tasks with something pending
export type NoticeReach = 'ALL' | 'WITH_DOCUMENTS' | 'NONE'
export interface TaskUpdatePreview {
  planHash: string
  counts: Record<UpdateGroup, number>
  // With history and from before the record of what the template gave: their text only changes when asked
  withoutRecord: number
  // Of the ones with history, how many have something to adjust (the others only have a note)
  adjustable: number
  noticeReach: NoticeReach
  rows: TaskUpdateView[]
}

async function noticeReach(organizationId: string, templateId: string): Promise<NoticeReach> {
  const [config, template] = await Promise.all([
    prisma.notificationConfig.findUnique({ where: { organizationId }, select: { whatsappEnabled: true, maximizebotToken: true, emailEnabled: true, taskCreated: true, taskBlocked: true } }),
    prisma.recurringTaskTemplate.findFirst({ where: { id: templateId, organizationId }, select: { notifyViaWhatsapp: true, notifyViaEmail: true } }),
  ])
  const whatsapp = !!config?.whatsappEnabled && !!config.maximizebotToken
  const email = !!config?.emailEnabled
  if (config?.taskCreated && ((whatsapp && template?.notifyViaWhatsapp) || (email && template?.notifyViaEmail))) return 'ALL'
  return config?.taskBlocked && (whatsapp || email) ? 'WITH_DOCUMENTS' : 'NONE'
}

function viewOf({ occurrence: _occurrence, patch: _patch, ...row }: TaskUpdateRow): TaskUpdateView {
  const more = row.changes.length - CHANGES
  const cut = (text: string | null) => text && shorten(text)
  return {
    ...row, changes: row.changes.slice(0, CHANGES).map((c) => ({ field: c.field, before: cut(c.before), after: cut(c.after) })),
    notes: more > 0 ? [...row.notes, `e mais ${more} ${more === 1 ? 'mudança' : 'mudanças'}`] : row.notes,
  }
}

async function toPreview(organizationId: string, plan: TaskUpdatePlan): Promise<TaskUpdatePreview> {
  const of = (group: UpdateGroup) => plan.rows.filter((r) => r.group === group)
  const groups: Record<UpdateGroup, TaskUpdateRow[]> = { MOVED: of('MOVED'), CLEAN: of('CLEAN'), BLOCKED: of('BLOCKED'), CLOSED: of('CLOSED'), EQUAL: of('EQUAL') }
  return {
    planHash: plan.hash, withoutRecord: plan.withoutRecord, adjustable: groups.MOVED.filter((r) => r.changes.length > 0).length,
    noticeReach: await noticeReach(organizationId, plan.templateId),
    counts: { MOVED: groups.MOVED.length, CLEAN: groups.CLEAN.length, BLOCKED: groups.BLOCKED.length, CLOSED: groups.CLOSED.length, EQUAL: groups.EQUAL.length },
    rows: [...groups.MOVED.slice(0, LISTED), ...groups.CLEAN.slice(0, LISTED), ...groups.BLOCKED.slice(0, LISTED_OTHERS), ...groups.CLOSED.slice(0, LISTED_OTHERS)].map(viewOf),
  }
}

export async function previewTaskUpdates(templateId: string, organizationId: string, body: PreviewTaskUpdatesBody): Promise<TaskUpdatePreview> {
  assertMonthsInReach(body.months)
  return toPreview(organizationId, await planTaskUpdates(prisma, organizationId, { templateId, ...body }))
}

export async function previewTaskUpdate(taskId: string, organizationId: string, overwriteText: boolean): Promise<TaskUpdatePreview> {
  return toPreview(organizationId, await planTaskUpdates(prisma, organizationId, { taskId, overwriteText }))
}

// Null: left as it is
function actionFor(row: TaskUpdateRow, choice: MovedAction): RecurringBatchAction | null {
  if (choice === 'KEEP') return row.group === 'CLEAN' ? 'REGENERATE' : null
  if (row.group === 'CLEAN') return 'REGENERATE'
  if (row.group !== 'MOVED') return null
  // Nothing to adjust (only a note, like another department): not worth an item
  return choice === 'ADJUST' && row.changes.length === 0 ? null : choice
}

export async function startTaskUpdates(templateId: string, organizationId: string, body: StartTaskUpdatesBody, actor: Actor): Promise<{ batchId: string }> {
  assertMonthsInReach(body.months)
  const actorName = await resolveActorName(actor.id, actor.type)
  const perTask = new Map(body.perTask.map((t) => [t.taskId, t.action]))
  return prisma.$transaction(async (tx) => {
    await assertRoomForBatch(tx, organizationId)
    const plan = await planTaskUpdates(tx, organizationId, { templateId, months: body.months, clientIds: body.clientIds, overwriteText: body.overwriteText })
    if (plan.hash !== body.planHash) throw new AppError(409, CHANGED)
    const items = plan.rows.flatMap((row) => {
      const own = perTask.get(row.taskId)
      // Left out by name, even with nothing on it; the general choice is only about the ones with history
      const action = own === 'KEEP' ? null : actionFor(row, own ?? body.movedAction)
      return action && row.duePeriod ? [{ row, action, duePeriod: row.duePeriod }] : []
    })
    if (items.length === 0) throw new AppError(422, 'Não há nada a atualizar com essa escolha')
    const reason = items.some((i) => i.action === 'REPLACE') ? assertDisregardReason(body.reason) : undefined

    const options: UpdateOptions = {
      templateHash: plan.templateHash, reason, overwriteText: body.overwriteText, notifyClients: body.notifyClients,
      actor: { id: actor.id, type: 'user', role: actor.role, ip: actor.ip, userAgent: actor.userAgent },
    }
    const batch = await tx.recurringBatch.create({ data: { organizationId, createdById: actor.id, kind: 'UPDATE', options }, select: { id: true } })
    await tx.recurringBatchItem.createMany({
      data: items.map(({ row, action, duePeriod }) => ({ batchId: batch.id, templateId, clientId: row.clientId, duePeriod, action, sourceTaskId: row.taskId })),
    })
    const count = (action: RecurringBatchAction) => items.filter((i) => i.action === action).length
    await recordAudit(tx, toAuditActor(actor, actorName), {
      organizationId, action: 'recurring.updates_started', entityType: 'recurring_batch', entityId: batch.id, clientId: null, reason,
      summary: `${actorName} pediu para atualizar ${items.length} tarefa(s) já gerada(s) pela recorrência`,
      snapshot: {
        templateId, months: body.months, clientIds: body.clientIds ?? null, overwriteText: body.overwriteText, notifyClients: body.notifyClients,
        regenerate: count('REGENERATE'), adjust: count('ADJUST'), replace: count('REPLACE'),
      },
    })
    return { batchId: batch.id }
  }, BATCH_TX)
}

// One task, from its own screen: done at once
export async function updateOneTask(taskId: string, organizationId: string, body: ApplyTaskUpdateBody, actor: Actor): Promise<{ result: 'CREATED' | 'UPDATED' | 'EQUAL'; taskId: string }> {
  const plan = await planTaskUpdates(prisma, organizationId, { taskId, overwriteText: body.overwriteText })
  if (plan.hash !== body.planHash) throw new AppError(409, CHANGED)
  const [row] = plan.rows
  if (row.group === 'BLOCKED') throw new AppError(409, row.reason ?? CHANGED)
  const action = body.movedAction === 'KEEP' ? null : actionFor(row, body.movedAction)
  if (!action) throw new AppError(422, 'Não há nada a atualizar nesta tarefa')
  const reason = action === 'REPLACE' ? assertDisregardReason(body.reason) : undefined

  const outcome = await applyTaskUpdate({
    organizationId, taskId, action, actor, reason, overwriteText: body.overwriteText, expectedTemplate: plan.templateHash, notifyClient: body.notifyClients,
  })
  if (outcome.status === 'FAILED') throw new AppError(422, outcome.errorMessage)
  if (outcome.status === 'MOVED') throw new AppError(409, CHANGED)
  if (outcome.status === 'CREATED') {
    // The task exists and still says it has to be told: the worker finds it later
    await noticeClient(organizationId, row.clientId).catch((err: unknown) => {
      logger.warn({ organizationId, taskId: outcome.taskId, error: err instanceof Error ? err.name : 'unknown' }, 'notice of the task created again not saved now')
    })
  }
  return { result: outcome.status, taskId: outcome.taskId }
}
