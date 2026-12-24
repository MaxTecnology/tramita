import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'
import { AppError } from '@/errors/AppError'
import { enqueueNotification } from '@/lib/queue'
import { retryOnDeadlock } from '@/lib/tx-retry'
import { loadHolidaySet } from '@/modules/holidays/holidays.service'
import { AUDITED_TX, disregardInTx, ensureRecurringSystemBoard, recordStatusAudit, resolveActorName, type Actor } from '@/modules/tasks/tasks.service'
import { isTaskPristine, lockTaskForPristineCheck } from '@/modules/tasks/task-pristine'
import { recordAudit, toAuditActor } from '@/modules/audit/audit.service'
import type { HolidaySet } from '@/lib/business-days'
import { resolveDueRule, type ClientLocation, type DueRuleTemplate } from './recurrence-location'
import { computeDueDate, computeDueDateFromMonth, computeTargetDate, type RecurrenceDateRules } from './recurrence-dates'
import type { Occurrence } from './occurrences'
import { snapshotOf } from './model-snapshot'
import { knownOccurrences, lockOccurrences, ofAnotherPeriodicity, settleOldFailures } from './known-occurrences'

// Creates the task of one occurrence (template, client, due period). The only way a recurring task is born:
// daily check, by hand, batches and regeneration all come here.

export interface GenerateInput {
  organizationId: string
  templateId: string
  clientId: string
  occurrence: Occurrence
  // A person asked for it: also creates what was skipped (left out by choice, or its task deleted)
  allowSkipped: boolean
  // This task gives its place to the new one, in the same transaction. Without a reason it is deleted, and
  // only if nothing happened to it; with one it is disregarded, keeping its history
  replace?: { taskId: string; actor: Actor; disregardReason?: string }
  // Item of a batch: marked as created together with the task, so resuming the batch never loses count
  batchItemId?: string
}

export type GenerationOutcome =
  | { status: 'SUCCESS'; taskId: string }
  | { status: 'ALREADY_EXISTS' }
  | { status: 'SKIPPED' }
  | { status: 'FAILED'; errorMessage: string }

export const HAD_MOVEMENT = 'Essa tarefa já teve movimentação — não pode ser regenerada automaticamente'
export const UNEXPECTED_FAILURE = 'Erro inesperado ao gerar a tarefa. Tente gerar novamente; se persistir, avise o suporte.'

export function departmentNotServedFailureMessage(departmentName: string, clientName: string): string {
  return `O departamento ${departmentName} não atende mais o cliente ${clientName}. Marque o departamento no cadastro do cliente ou remova o vínculo do template.`
}

// Expected, already explained to the person: shown as it is, and recorded for the office to solve
class ExplainedFailure extends Error {}
// Turned off (client, link or template): nothing for the office to solve, so nothing is recorded
class TurnedOff extends Error {}
// Another run took the occurrence between the check and the write
class LostRace extends Error {}

const isDuplicateOccurrence = (err: unknown) =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'
  && Array.isArray(err.meta?.target) && err.meta.target.includes('duePeriod')

type Template = Prisma.RecurringTaskTemplateGetPayload<{ include: { documentRequests: true; documentDeliveries: true; dueRules: true } }>

export async function generateOccurrence(input: GenerateInput): Promise<GenerationOutcome> {
  const { organizationId, templateId, clientId, occurrence, replace } = input
  const template = await prisma.recurringTaskTemplate.findFirst({
    where: { id: templateId, organizationId },
    include: { documentRequests: { orderBy: { position: 'asc' } }, documentDeliveries: { orderBy: { position: 'asc' } }, dueRules: true },
  })
  if (!template) throw new AppError(404, 'Template não encontrado')
  const client = await prisma.client.findFirst({
    where: { id: clientId, organizationId }, select: { name: true, estado: true, ibgeCityCode: true },
  })
  if (!client) throw new AppError(404, 'Cliente não encontrado')

  if (!replace) {
    const { status } = (await knownOccurrences(prisma, [input]))(input)
    if (status === 'SUCCESS') return { status: 'ALREADY_EXISTS' }
    if (status === 'SKIPPED' && !input.allowSkipped) return { status: 'SKIPPED' }
  }

  try {
    await assertTurnedOn(prisma, template, clientId, client.name)
    await responsibleOf(prisma, template, clientId, client.name)
    const dates = await datesOf(template, client, occurrence)
    // Only now: a client that cannot get the task does not get its recurring board either
    const board = await ensureRecurringSystemBoard(clientId, organizationId)
    const actorName = replace ? await resolveActorName(replace.actor.id, replace.actor.type) : null

    const taskId = await retryOnDeadlock(() => prisma.$transaction(async (tx) => {
      const replaced = replace && replace.disregardReason === undefined ? await removeReplaced(tx, replace.taskId) : null
      const disregarded = replace?.disregardReason !== undefined ? await disregardReplaced(tx, replace.taskId, replace.disregardReason, replace.actor, actorName ?? '') : null
      // Turning the client off or changing its departments waits for this transaction (and the reverse)
      await tx.$queryRaw`SELECT 1 FROM clients WHERE id = ${clientId} FOR SHARE`
      await assertTurnedOn(tx, template, clientId, client.name)
      const assigneeId = await responsibleOf(tx, template, clientId, client.name)
      const id = await createTask(tx, template, { columnId: board.columns[0].id, assigneeId, competence: occurrence.competence, ...dates }, disregarded ? replace?.taskId : replaced?.replacesTaskId)
      await claim(tx, input, id, template.visibleToClient)
      if (input.batchItemId) await tx.recurringBatchItem.update({ where: { id: input.batchItemId }, data: { status: 'CREATED', taskId: id, errorMessage: null } })
      if (replace && replaced) {
        const actor = toAuditActor(replace.actor, actorName ?? '')
        const event = { organizationId, entityType: 'task' as const, entityId: replace.taskId, clientId }
        await recordAudit(tx, actor, {
          ...event, action: 'task.regenerated', summary: `${actor.name} gerou de novo a tarefa "${replaced.title}"`,
          snapshot: { ...replaced, clientId, recurringTemplateId: templateId },
        })
        await recordAudit(tx, actor, {
          ...event, action: 'task.regenerated_linked', summary: `Nova tarefa "${replaced.title}" gerada no lugar da anterior`,
          changes: { taskId: [replace.taskId, id] },
        })
      }
      if (replace && disregarded) {
        const { title, from, reason } = disregarded
        await recordStatusAudit(tx, replace.actor, actorName ?? '', { organizationId, task: { id: replace.taskId, title }, clientId, from, to: 'DISREGARDED', reason })
        await recordAudit(tx, toAuditActor(replace.actor, actorName ?? ''), {
          organizationId, entityType: 'task', entityId: replace.taskId, clientId, action: 'task.replaced',
          summary: `Nova tarefa "${template.title}" gerada no lugar da desconsiderada`, changes: { taskId: [replace.taskId, id] },
        })
      }
      return id
    }, AUDITED_TX))
    return { status: 'SUCCESS', taskId }
  } catch (err) {
    if (err instanceof LostRace || isDuplicateOccurrence(err)) return { status: 'ALREADY_EXISTS' }
    if (err instanceof TurnedOff) return { status: 'FAILED', errorMessage: err.message }
    // Refusals of a regeneration (moved, gone meanwhile) are the answer to who asked
    if (err instanceof AppError) throw err
    const explained = err instanceof ExplainedFailure
    if (!explained) logger.error({ error: err instanceof Error ? err.name : 'unknown', organizationId, templateId, clientId, duePeriod: occurrence.duePeriod }, 'recurring task not generated')
    const errorMessage = explained ? err.message : UNEXPECTED_FAILURE
    // Regenerating: the old task is still there, so the occurrence has not failed
    if (!replace) await recordFailure(input, template.title, errorMessage)
    return { status: 'FAILED', errorMessage }
  }
}

async function assertTurnedOn(db: Prisma.TransactionClient, template: Template, clientId: string, clientName: string): Promise<void> {
  const link = await db.recurringTaskAssignment.findUnique({
    where: { templateId_clientId: { templateId: template.id, clientId } },
    select: { isActive: true, client: { select: { isActive: true } }, template: { select: { isActive: true } } },
  })
  if (!link?.isActive) throw new TurnedOff(`Cliente ${clientName} não está vinculado a esta recorrência`)
  if (!link.client.isActive) throw new TurnedOff(`Cliente ${clientName} está desativado`)
  if (!link.template.isActive) throw new TurnedOff(`A recorrência ${template.title} está desativada`)
}

async function responsibleOf(db: Prisma.TransactionClient, template: Template, clientId: string, clientName: string): Promise<string> {
  const served = await db.clientAssignment.findUnique({
    where: { clientId_departmentId: { clientId, departmentId: template.departmentId } }, select: { userId: true },
  })
  if (served) return served.userId
  const department = await db.department.findUnique({ where: { id: template.departmentId }, select: { name: true } })
  throw new ExplainedFailure(departmentNotServedFailureMessage(department?.name ?? '', clientName))
}

async function datesOf(template: Template, client: { name: string; estado: string | null; ibgeCityCode: number | null }, occurrence: Occurrence) {
  // The due day of the client's place (state/city rules)
  const placed = resolveDueRule(template, client)
  if (!placed.ok) throw new ExplainedFailure(placed.message)
  // The due date can roll into next year, and the target before it fall back into last year
  const year = occurrence.dueMonth.getUTCFullYear()
  const holidays = await loadHolidaySet(template.organizationId, [year - 1, year, year + 1])
  const dueDate = dueDateOf(template, client, occurrence, holidays)
  return { dueDate, targetDate: computeTargetDate(dueDate, template, holidays) }
}

// For a client whose place the template covers (resolveDueRule ok); otherwise, by the default day
export function dueDateOf(template: DueRuleTemplate & RecurrenceDateRules, client: ClientLocation, occurrence: Occurrence, holidays: HolidaySet): Date {
  const placed = resolveDueRule(template, client)
  const rules: RecurrenceDateRules = placed.ok ? { ...template, dueDayOfPeriod: placed.dueDayOfPeriod, dueBusinessDayRoll: placed.dueBusinessDayRoll } : template
  return template.periodicity === 'WEEKLY'
    ? computeDueDate(occurrence.periodStart, rules, holidays)
    : computeDueDateFromMonth(occurrence.periodStart, rules, holidays)
}

// Regenerate: same rule as deleting (isTaskPristine), with the task locked. The copy is read under the lock:
// it is the task as it was removed.
async function removeReplaced(tx: Prisma.TransactionClient, taskId: string) {
  await lockTaskForPristineCheck(tx, taskId)
  const task = await tx.task.findUnique({
    where: { id: taskId },
    select: { title: true, description: true, priority: true, visibleToClient: true, dueDate: true, assigneeId: true, competence: true, replacesTaskId: true, column: { select: { boardId: true, title: true } } },
  })
  if (!task) throw new AppError(404, 'Tarefa não encontrada')
  if (!(await isTaskPristine(tx, taskId))) throw new AppError(409, HAD_MOVEMENT)
  await tx.task.delete({ where: { id: taskId } })
  return {
    title: task.title, description: task.description, priority: task.priority, visibleToClient: task.visibleToClient, boardId: task.column.boardId, columnTitle: task.column.title, dueDate: task.dueDate?.toISOString() ?? null,
    assigneeId: task.assigneeId, competence: task.competence?.toISOString() ?? null, replacesTaskId: task.replacesTaskId,
  }
}

async function disregardReplaced(tx: Prisma.TransactionClient, taskId: string, reason: string, actor: Actor, actorName: string) {
  await lockTaskForPristineCheck(tx, taskId)
  if (!(await tx.task.findUnique({ where: { id: taskId }, select: { id: true } }))) throw new AppError(404, 'Tarefa não encontrada')
  return disregardInTx(tx, taskId, reason, actor, actorName)
}

async function createTask(
  tx: Prisma.TransactionClient, template: Template,
  at: { columnId: string; assigneeId: string; competence: Date; dueDate: Date; targetDate: Date },
  replacesTaskId: string | null = null,
): Promise<string> {
  const blocked = template.documentRequests.length > 0
  const system = { actorType: 'system', actorId: 'system', actorName: 'Sistema (recorrência)' }
  const task = await tx.task.create({
    data: {
      ...at,
      title: template.title,
      description: template.description,
      priority: template.priority,
      status: blocked ? 'BLOCKED' : 'OPEN',
      departmentId: template.departmentId,
      recurringTemplateId: template.id,
      visibleToClient: template.visibleToClient,
      modelSnapshot: snapshotOf(template),
      replacesTaskId,
      position: await tx.task.count({ where: { columnId: at.columnId } }),
      tags: [],
      documentRequirements: { create: template.documentRequests.map((d, i) => ({ name: d.name, position: i })) },
      deliverables: { create: template.documentDeliveries.map((d, i) => ({ name: d.name, requiresPayment: d.requiresPayment, obligationTypeId: d.obligationTypeId, position: i })) },
    },
  })
  await tx.taskHistory.create({ data: { taskId: task.id, action: 'created', toValue: task.title, ...system } })
  // Born blocked: without this entry the time waiting for the client would have an end and no beginning
  if (blocked) {
    await tx.taskHistory.create({ data: { taskId: task.id, action: 'status_changed', fromValue: 'OPEN', toValue: 'BLOCKED', ...system } })
  }
  return task.id
}

// Last write of the transaction: whoever loses the occurrence loses the task just created with it
async function claim(tx: Prisma.TransactionClient, input: GenerateInput, taskId: string, tellClient: boolean): Promise<void> {
  const { templateId, clientId, occurrence, replace } = input
  const key = { templateId, clientId, duePeriod: occurrence.duePeriod }
  await lockOccurrences(tx, templateId, clientId)
  // Created meanwhile under the other periodicity, just changed
  if (!replace && await tx.recurringGenerationLog.findFirst({
    where: { templateId, clientId, status: 'SUCCESS', dueMonth: occurrence.dueMonth, ...ofAnotherPeriodicity(occurrence.duePeriod) }, select: { id: true },
  })) throw new LostRace()
  await settleOldFailures(tx, [input])
  const data = {
    status: 'SUCCESS' as const, taskId, competence: occurrence.competence, dueMonth: occurrence.dueMonth, errorMessage: null, failureNotifiedAt: null,
    noticeDueAt: tellClient ? new Date() : null,
  }
  const free: Prisma.RecurringGenerationLogWhereInput = replace
    ? { OR: [{ taskId: replace.taskId }, { status: { in: ['FAILED', 'SKIPPED'] } }] }
    : { status: { in: input.allowSkipped ? ['FAILED', 'SKIPPED'] : ['FAILED'] } }
  const taken = await tx.recurringGenerationLog.updateMany({ where: { ...key, ...free }, data })
  if (taken.count === 1) return
  if (await tx.recurringGenerationLog.findUnique({ where: { templateId_clientId_duePeriod: key }, select: { id: true } })) throw new LostRace()
  await tx.recurringGenerationLog.create({ data: { ...key, ...data } })
}

async function recordFailure(input: GenerateInput, templateTitle: string, errorMessage: string): Promise<void> {
  const { organizationId, templateId, clientId, occurrence } = input
  const key = { templateId, clientId, duePeriod: occurrence.duePeriod }
  // Never over a task another run created meanwhile, nor over a skip the person did not ask to undo
  const updated = await prisma.recurringGenerationLog.updateMany({
    where: { ...key, status: { in: input.allowSkipped ? ['FAILED', 'SKIPPED'] : ['FAILED'] } }, data: { status: 'FAILED', errorMessage, competence: occurrence.competence, dueMonth: occurrence.dueMonth },
  })
  if (updated.count === 0) {
    const made = await prisma.recurringGenerationLog.createMany({ data: [{ ...key, competence: occurrence.competence, dueMonth: occurrence.dueMonth, status: 'FAILED', errorMessage }], skipDuplicates: true })
    if (made.count === 0) return
  }
  // The month has its failure under the periodicity of now: one in the list, not two
  await settleOldFailures(prisma, [input])
  // Once per failure, not on every retry
  const first = await prisma.recurringGenerationLog.updateMany({ where: { ...key, status: 'FAILED', failureNotifiedAt: null }, data: { failureNotifiedAt: new Date() } })
  if (first.count === 0) return
  const admins = await prisma.user.findMany({ where: { organizationId, role: 'ORG_ADMIN', isActive: true }, select: { id: true } })
  await Promise.all(admins.map((admin) => enqueueNotification({
    event: 'RECURRING_GENERATION_FAILED', organizationId, recipientType: 'USER', userId: admin.id, metadata: { templateTitle, errorMessage },
  })))
}
