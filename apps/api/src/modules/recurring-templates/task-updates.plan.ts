import { createHash } from 'node:crypto'
import type { Priority, Prisma, TaskStatus } from '@prisma/client'
import { AppError } from '@/errors/AppError'
import type { HolidaySet } from '@/lib/business-days'
import { loadHolidaySet } from '@/modules/holidays/holidays.service'
import { movementsOf } from '@/modules/tasks/task-pristine'
import { departmentNotServedFailureMessage, dueDateOf } from './generate-occurrence'
import { readSnapshot, snapshotOf, type ModelSnapshot } from './model-snapshot'
import { monthKey, monthStart, occurrenceOfPeriod, parseMonth, type Occurrence } from './occurrences'
import { computeTargetDate } from './recurrence-dates'
import { resolveDueRule, rulesForClient } from './recurrence-location'

// What taking the template, as it is now, to the tasks already created would do to each of them. The preview
// shows it and the execution runs it again with the task locked: the two never disagree on the rules.

type Db = Prisma.TransactionClient
export const MAX_TASKS = 10_000
export const SECOND_TASK = 'Há outra tarefa para o mesmo vencimento. Se esta estiver sobrando, exclua ou desconsidere.'
export const PERIOD_CHANGED = 'A periodicidade ou os meses da recorrência mudaram: ela não vence mais no período desta tarefa'

// From before the record of what the template gave, when editing a title or instructions left no trace
export const MAYBE_EDITED = 'possível edição à mão (tarefa antiga)'

export type TaskUpdateInput = { overwriteText: boolean } & ({ templateId: string; months: string[]; clientIds?: string[] } | { taskId: string })

// CLEAN: nothing happened to it, deleted and created again. MOVED: has history, never deleted. CLOSED: finished
// or disregarded. EQUAL: already as the template. BLOCKED: cannot be updated, and why
export type UpdateGroup = 'CLEAN' | 'MOVED' | 'CLOSED' | 'EQUAL' | 'BLOCKED'
export interface FieldChange { field: string; before: string | null; after: string | null }

export interface AdjustPatch {
  data: { title?: string; description?: string | null; priority?: Priority; dueDate?: Date; targetDate?: Date; competence?: Date }
  addRequests: string[]
  removeRequestIds: string[]
  addDeliveries: { name: string; requiresPayment: boolean; obligationTypeId: string | null }[]
  removeDeliveryIds: string[]
  updateDeliveries: { id: string; requiresPayment: boolean; obligationTypeId: string | null }[]
  // Null: the origin of its text stays unknown
  snapshot: ModelSnapshot | null
}

export interface TaskUpdateRow {
  taskId: string
  title: string
  status: TaskStatus
  clientId: string
  clientName: string
  duePeriod: string | null
  group: UpdateGroup
  movements: string[]
  changes: FieldChange[]
  notes: string[]
  reason?: string
  // MOVED: can be adjusted, but another one could not be created in its place
  replaceProblem?: string
  occurrence: Occurrence | null
  patch: AdjustPatch | null
}

export interface TaskUpdatePlan { templateId: string; templateHash: string; hash: string; withoutRecord: number; rows: TaskUpdateRow[] }

const TEMPLATE = {
  include: { documentRequests: { orderBy: { position: 'asc' } }, documentDeliveries: { orderBy: { position: 'asc' } }, dueRules: { orderBy: { id: 'asc' } }, department: { select: { name: true } } },
} satisfies Prisma.RecurringTaskTemplateDefaultArgs
type Template = Prisma.RecurringTaskTemplateGetPayload<typeof TEMPLATE>

const TASK = {
  select: {
    id: true, title: true, description: true, priority: true, status: true, dueDate: true, targetDate: true, competence: true, visibleToClient: true, modelSnapshot: true,
    departmentId: true, department: { select: { name: true } },
    documentRequirements: { orderBy: { position: 'asc' }, select: { id: true, name: true, status: true, attachmentId: true, _count: { select: { versions: true } } } },
    deliverables: {
      orderBy: { position: 'asc' },
      select: { id: true, name: true, requiresPayment: true, obligationTypeId: true, deliveredAt: true, attachmentId: true, protocol: { select: { id: true } }, _count: { select: { receivedDocuments: true } } },
    },
    column: { select: { board: { select: { client: { select: { id: true, name: true, estado: true, ibgeCityCode: true, isActive: true, clientAssignments: { select: { departmentId: true } } } } } } } },
  },
} satisfies Prisma.TaskDefaultArgs
type Task = Prisma.TaskGetPayload<typeof TASK>

const PRIORITY: Record<Priority, string> = { LOW: 'Baixa', MEDIUM: 'Média', HIGH: 'Alta', URGENT: 'Urgente' }
const day = (d: Date | null) => d?.toISOString().slice(0, 10).split('-').reverse().join('/') ?? null
const payment = (requires: boolean) => (requires ? 'com pagamento' : 'sem pagamento')

export async function planTaskUpdates(db: Db, organizationId: string, input: TaskUpdateInput): Promise<TaskUpdatePlan> {
  const templateId = 'taskId' in input ? await templateOfTask(db, organizationId, input.taskId) : input.templateId
  const template = await db.recurringTaskTemplate.findFirst({ where: { id: templateId, organizationId }, ...TEMPLATE })
  if (!template) throw new AppError(404, 'Recorrência não encontrada')
  const { tasks, periods } = await tasksOf(db, organizationId, templateId, input)

  const movements = await movementsOf(db, tasks.map((t) => t.id))
  const linked = new Set((await db.recurringTaskAssignment.findMany({
    where: { templateId, isActive: true, clientId: { in: [...new Set(tasks.map((t) => t.column.board.client.id))] } }, select: { clientId: true },
  })).map((l) => l.clientId))
  const occurrences = new Map(tasks.map((t) => {
    const period = periods.get(t.id)
    return [t.id, period ? occurrenceOfPeriod(period, rulesForClient(template, t.column.board.client)) : null] as const
  }))
  // The due date can roll into next year, and the target before it fall back into last year
  const years = new Set([...occurrences.values()].flatMap((o) => (o ? [-1, 0, 1].map((n) => o.dueMonth.getUTCFullYear() + n) : [])))
  const holidays: HolidaySet = years.size > 0 ? await loadHolidaySet(organizationId, [...years], db) : new Set()

  let withoutRecord = 0
  const rows = tasks.map((task): TaskUpdateRow => {
    const client = task.column.board.client
    const occurrence = occurrences.get(task.id) ?? null
    const row = {
      taskId: task.id, title: task.title, status: task.status, clientId: client.id, clientName: client.name, duePeriod: periods.get(task.id) ?? null,
      movements: movements.get(task.id) ?? [], changes: [], notes: [], occurrence, patch: null,
    }
    if (task.status === 'DONE' || task.status === 'DISREGARDED') return { ...row, group: 'CLOSED' }
    const reason = blockedReason(template, task, linked.has(client.id), row.duePeriod, occurrence)
    if (reason || !occurrence) return { ...row, group: 'BLOCKED', reason: reason ?? PERIOD_CHANGED }

    const dates = datesOf(template, client, occurrence, holidays)
    const notServed = client.clientAssignments.some((a) => a.departmentId === template.departmentId)
      ? undefined : departmentNotServedFailureMessage(template.department.name, client.name)
    const textDiffers = readSnapshot(task.modelSnapshot) === null && textFields(template, task).length > 0
    if (textDiffers) withoutRecord++
    if (row.movements.length === 0) {
      const changes = regenerateChanges(template, task, dates)
      if (changes.length === 0) return { ...row, group: 'EQUAL' }
      if (maybeEdited(template, task, input.overwriteText)) row.movements = [MAYBE_EDITED]
      else return notServed ? { ...row, group: 'BLOCKED', reason: notServed } : { ...row, group: 'CLEAN', changes }
    }
    const adjust = adjustTo(template, task, dates, input.overwriteText)
    const same = adjust.changes.length === 0 && adjust.notes.length === 0
    return { ...row, group: same ? 'EQUAL' : 'MOVED', changes: adjust.changes, notes: adjust.notes, patch: adjust.patch, ...(notServed && { replaceProblem: notServed }) }
  })

  const templateHash = hashOf({ ...template, updatedAt: null, department: null })
  return {
    templateId, templateHash, withoutRecord, rows,
    // Row by row: thousands of them never become one string
    hash: rows.reduce((h, r) => h.update(JSON.stringify([r.taskId, r.group, r.changes, r.notes, r.reason ?? null])), createHash('sha256').update(templateHash)).digest('hex'),
  }
}

const hashOf = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

async function templateOfTask(db: Db, organizationId: string, taskId: string): Promise<string> {
  const task = await db.task.findFirst({ where: { id: taskId, column: { board: { organizationId } } }, select: { recurringTemplateId: true } })
  if (!task) throw new AppError(404, 'Tarefa não encontrada')
  if (!task.recurringTemplateId) throw new AppError(400, 'Essa tarefa não é recorrente')
  return task.recurringTemplateId
}

async function tasksOf(db: Db, organizationId: string, templateId: string, input: TaskUpdateInput): Promise<{ tasks: Task[]; periods: Map<string, string | null> }> {
  const ofOffice = { recurringTemplateId: templateId, column: { board: { organizationId } } }
  if ('taskId' in input) {
    const log = await db.recurringGenerationLog.findFirst({ where: { templateId, taskId: input.taskId }, select: { duePeriod: true } })
    return { tasks: await db.task.findMany({ where: { ...ofOffice, id: input.taskId }, ...TASK }), periods: new Map([[input.taskId, log?.duePeriod ?? null]]) }
  }
  const clientIds = input.clientIds && [...new Set(input.clientIds)]
  if (clientIds && (await db.client.count({ where: { id: { in: clientIds }, organizationId } })) !== clientIds.length) throw new AppError(404, 'Cliente não encontrado')
  const months = new Set(input.months)
  const logs = await db.recurringGenerationLog.findMany({
    where: {
      templateId, status: 'SUCCESS', taskId: { not: null }, ...(clientIds && { clientId: { in: clientIds } }),
      OR: [{ dueMonth: { in: [...months].map(parseMonth) } }, { duePeriod: null }],
    },
    select: { taskId: true, duePeriod: true }, take: MAX_TASKS + 1,
  })
  if (logs.length > MAX_TASKS) throw new AppError(422, `São mais de ${MAX_TASKS.toLocaleString('pt-BR')} tarefas de uma vez. Escolha menos clientes ou meses.`)
  const periods = new Map(logs.flatMap((l) => (l.taskId ? [[l.taskId, l.duePeriod] as const] : [])))
  const tasks = await db.task.findMany({
    where: { ...ofOffice, id: { in: [...periods.keys()] } }, orderBy: [{ column: { board: { client: { name: 'asc' } } } }, { dueDate: 'asc' }, { id: 'asc' }], ...TASK,
  })
  // Second tasks of a period have no month of their own: by the due date
  return { periods, tasks: tasks.filter((t) => periods.get(t.id) || (t.dueDate && months.has(monthKey(monthStart(t.dueDate))))) }
}

function blockedReason(template: Template, task: Task, isLinked: boolean, duePeriod: string | null, occurrence: Occurrence | null): string | null {
  const client = task.column.board.client
  if (!template.isActive) return `A recorrência ${template.title} está desativada`
  if (!client.isActive) return `Cliente ${client.name} está desativado`
  if (!isLinked) return `Cliente ${client.name} não está vinculado a esta recorrência`
  if (!duePeriod) return SECOND_TASK
  if (!occurrence) return PERIOD_CHANGED
  const placed = resolveDueRule(template, client)
  return placed.ok ? null : placed.message
}

interface Dates { dueDate: Date; targetDate: Date; competence: Date }
function datesOf(template: Template, client: Task['column']['board']['client'], occurrence: Occurrence, holidays: HolidaySet): Dates {
  const dueDate = dueDateOf(template, client, occurrence, holidays)
  return { dueDate, targetDate: computeTargetDate(dueDate, template, holidays), competence: occurrence.competence }
}

function dateChanges(template: Template, task: Task, dates: Dates): FieldChange[] {
  const competence = (d: Date | null) => (template.periodicity === 'WEEKLY' ? day(d) : day(d)?.slice(3) ?? null)
  return [
    { field: 'Vencimento', before: day(task.dueDate), after: day(dates.dueDate) },
    { field: 'Meta', before: day(task.targetDate), after: day(dates.targetDate) },
    { field: 'Competência', before: competence(task.competence), after: competence(dates.competence) },
  ].filter((c) => c.before !== c.after)
}

const textFields = (template: Template, task: Task) => [
  { key: 'title' as const, field: 'Título', before: task.title, after: template.title },
  { key: 'description' as const, field: 'Instruções', before: task.description || null, after: template.description || null },
  { key: 'priority' as const, field: 'Prioridade', before: PRIORITY[task.priority], after: PRIORITY[template.priority] },
].filter((c) => c.before !== c.after)

// Same names in pairs, one by one: a template may ask for the same document twice
function compare<M extends { name: string }, C extends { name: string }>(model: M[], current: C[]) {
  const left = [...current]
  const pairs: { model: M; current: C }[] = []
  const missing: M[] = []
  for (const m of model) {
    const at = left.findIndex((c) => c.name === m.name)
    if (at < 0) missing.push(m)
    else pairs.push({ model: m, current: left.splice(at, 1)[0] })
  }
  return { pairs, missing, extra: left }
}

const deliveryDiffers = (p: { model: Template['documentDeliveries'][number]; current: Task['deliverables'][number] }) =>
  p.model.requiresPayment !== p.current.requiresPayment || p.model.obligationTypeId !== p.current.obligationTypeId

function documentChanges(requests: { missing: { name: string }[]; gone: { name: string }[] }, deliveries: { missing: { name: string }[]; gone: { name: string }[]; changed: ReturnType<typeof compare<Template['documentDeliveries'][number], Task['deliverables'][number]>>['pairs'] }): FieldChange[] {
  const both = (field: string, d: { missing: { name: string }[]; gone: { name: string }[] }) => [
    ...d.missing.map((m) => ({ field, before: null, after: m.name })), ...d.gone.map((g) => ({ field, before: g.name, after: null })),
  ]
  return [
    ...both('Documento do cliente', requests), ...both('Entrega do escritório', deliveries),
    ...deliveries.changed.flatMap(({ model, current }) => [
      ...(model.requiresPayment !== current.requiresPayment ? [{ field: `Entrega "${model.name}"`, before: payment(current.requiresPayment), after: payment(model.requiresPayment) }] : []),
      ...(model.obligationTypeId !== current.obligationTypeId ? [{ field: `Entrega "${model.name}"`, before: 'leitura automática anterior', after: model.obligationTypeId ? 'nova leitura automática' : 'sem leitura automática' }] : []),
    ]),
  ]
}

// Deleting it would lose what someone may have written, or show the client a task someone hid. The text
// can be given up when asked; the visibility never is
function maybeEdited(template: Template, task: Task, overwriteText: boolean): boolean {
  if (readSnapshot(task.modelSnapshot) !== null) return false
  return (!overwriteText && textFields(template, task).length > 0) || template.visibleToClient !== task.visibleToClient
}

// Created again: it will be the template, whole
function regenerateChanges(template: Template, task: Task, dates: Dates): FieldChange[] {
  const requests = compare(template.documentRequests, task.documentRequirements)
  const deliveries = compare(template.documentDeliveries, task.deliverables)
  const visible = (v: boolean) => (v ? 'sim' : 'não')
  return [
    ...textFields(template, task).map(({ field, before, after }) => ({ field, before, after })),
    ...dateChanges(template, task, dates),
    ...(template.departmentId !== task.departmentId ? [{ field: 'Departamento', before: task.department.name, after: template.department.name }] : []),
    ...(template.visibleToClient !== task.visibleToClient ? [{ field: 'Cliente pode ver', before: visible(task.visibleToClient), after: visible(template.visibleToClient) }] : []),
    ...documentChanges({ missing: requests.missing, gone: requests.extra }, { missing: deliveries.missing, gone: deliveries.extra, changed: deliveries.pairs.filter(deliveryDiffers) }),
  ]
}

// Changed in place: only what came from the template and nobody touched
function adjustTo(template: Template, task: Task, dates: Dates, overwriteText: boolean) {
  const record = readSnapshot(task.modelSnapshot)
  const text = textFields(template, task)
  const fromTemplate = (key: 'title' | 'description' | 'priority') => record !== null && (record[key] || null) === (task[key] || null)
  const taken = text.filter((c) => fromTemplate(c.key) || (record === null && overwriteText))
  const kept = record === null && !overwriteText ? text : []

  const requests = compare(template.documentRequests, task.documentRequirements)
  const goneRequests = leaving(requests.extra, record?.requests ?? [], template.documentRequests).filter((r) => r.status === 'PENDING' && !r.attachmentId && r._count.versions === 0)
  const deliveries = compare(template.documentDeliveries, task.deliverables)
  const untouched = (d: Task['deliverables'][number]) => !d.deliveredAt && !d.attachmentId && !d.protocol && d._count.receivedDocuments === 0
  const goneDeliveries = leaving(deliveries.extra, record?.deliveries ?? [], template.documentDeliveries).filter(untouched)
  const changedDeliveries = deliveries.pairs.filter((p) => deliveryDiffers(p) && untouched(p.current))

  const has = (key: 'title' | 'description' | 'priority') => taken.some((c) => c.key === key)
  const dated = dateChanges(template, task, dates)
  const patch: AdjustPatch = {
    data: {
      ...(has('title') && { title: template.title }), ...(has('description') && { description: template.description }), ...(has('priority') && { priority: template.priority }),
      ...(dated.length > 0 && dates),
    },
    addRequests: requests.missing.map((r) => r.name),
    removeRequestIds: goneRequests.map((r) => r.id),
    addDeliveries: deliveries.missing.map(({ name, requiresPayment, obligationTypeId }) => ({ name, requiresPayment, obligationTypeId })),
    removeDeliveryIds: goneDeliveries.map((d) => d.id),
    updateDeliveries: changedDeliveries.map(({ model, current }) => ({ id: current.id, requiresPayment: model.requiresPayment, obligationTypeId: model.obligationTypeId })),
    snapshot: record || overwriteText ? {
      ...snapshotOf(template),
      requests: given(template.documentRequests, requests.missing, record?.requests ?? []),
      deliveries: given(template.documentDeliveries, deliveries.missing, record?.deliveries ?? []),
    } : null,
  }
  return {
    patch,
    changes: [
      ...taken.map(({ field, before, after }) => ({ field, before, after })), ...dated,
      ...documentChanges({ missing: requests.missing, gone: goneRequests }, { missing: deliveries.missing, gone: goneDeliveries, changed: changedDeliveries }),
    ],
    notes: [
      ...(kept.length > 0 ? [`${kept.map((c, i) => (i === 0 ? c.field : c.field.toLowerCase())).join(', ')} ${kept.length === 1 && kept[0].key !== 'description' ? 'fica como está' : 'ficam como estão'}`] : []),
      ...(template.departmentId !== task.departmentId ? [`Ajustada, continua no departamento ${task.department.name}`] : []),
      ...(template.visibleToClient !== task.visibleToClient ? [`Ajustada, continua ${task.visibleToClient ? 'visível' : 'oculta'} para o cliente`] : []),
    ],
  }
}

// What the template has given after this: added now, or given before and still in it. One asked by hand that
// the template came to ask too stays out, so it never leaves with the template's
function given(model: { name: string }[], added: { name: string }[], before: string[]): string[] {
  const already = compare(added, model).extra
  return [...added.map((a) => a.name), ...compare(already, before.map((name) => ({ name }))).pairs.map((p) => p.model.name)]
}

// Of what the template no longer has, what it had given: a document asked by hand is not in the record
function leaving<T extends { name: string }>(extra: T[], given: string[], still: { name: string }[]): T[] {
  // Still in the template: that one is already paired, so another with the same name was asked by hand
  const names = compare(still, given.map((name) => ({ name }))).extra.map((g) => g.name)
  return extra.filter((e) => {
    const at = names.indexOf(e.name)
    if (at < 0) return false
    names.splice(at, 1)
    return true
  })
}
