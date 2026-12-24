import type { Prisma, RecurringBatchItemStatus } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { AppError } from '@/errors/AppError'
import { startOfTodayInBRT } from '@/lib/date-only'
import type { HolidaySet } from '@/lib/business-days'
import { loadHolidaySet } from '@/modules/holidays/holidays.service'
import { recordAudit, toAuditActor } from '@/modules/audit/audit.service'
import { lockClients } from '@/modules/clients/client-coverage'
import { resolveActorName, type Actor } from '@/modules/tasks/tasks.service'
import { departmentNotServedFailureMessage, dueDateOf } from './generate-occurrence'
import { resolveDueRule, rulesForClient } from './recurrence-location'
import { addMonths, assertMonthsInReach, monthKey, occurrencesInMonth, openMonths, parseMonth, type Occurrence } from './occurrences'
import { knownOccurrences, settleOldFailures } from './known-occurrences'
import type { BatchInput } from './batches.schema'

// Linking and creating together, for many clients or many recurrences. Planned and saved here; the worker
// creates the tasks (batches.queue.ts).

const MAX_ITEMS = 10_000
const MAX_OPEN_BATCHES = 10
const TOO_MANY = `São mais de ${MAX_ITEMS.toLocaleString('pt-BR')} vínculos e tarefas de uma vez. Escolha menos clientes, recorrências ou meses.`
const LISTED = 200
// A batch at the limits writes thousands of rows
export const BATCH_TX = { timeout: 30_000 } as const

type Db = Prisma.TransactionClient
const TEMPLATE = { include: { dueRules: true, department: { select: { name: true } } } } satisfies Prisma.RecurringTaskTemplateDefaultArgs
type Template = Prisma.RecurringTaskTemplateGetPayload<typeof TEMPLATE>
interface PlannedClient { id: string; name: string; isActive: boolean; estado: string | null; ibgeCityCode: number | null; departments: Set<string> }
interface PlannedItem { template: Template; client: PlannedClient; occurrence: Occurrence }

export interface BatchProblem { templateId: string; templateTitle: string; clientId: string; clientName: string; reason: string }
export interface BatchPreview {
  // New links; the other counts are of tasks
  toLink: number
  toCreate: number
  // Of toCreate, the ones whose due date has already passed
  bornLate: number
  exists: number
  // Left out before (skipped month, deleted task); in toCreate only when asked
  skipped: number
  // Client × recurrence that cannot receive it, and why
  blocked: number
  problems: BatchProblem[]
  bornLateItems: { templateTitle: string; clientName: string; dueDate: string }[]
}

interface Plan {
  create: PlannedItem[]
  links: { template: Template; client: PlannedClient }[]
  leaveOut: PlannedItem[]
  preview: BatchPreview
}

function assertMonths(months: string[], today: Date): Date[] {
  assertMonthsInReach(months, today)
  return [...new Set(months)].sort().map(parseMonth)
}

function blockedReason(template: Template, client: PlannedClient): string | null {
  if (!template.isActive) return `A recorrência ${template.title} está desativada`
  if (!client.isActive) return `Cliente ${client.name} está desativado`
  if (!client.departments.has(template.departmentId)) return departmentNotServedFailureMessage(template.department.name, client.name)
  const placed = resolveDueRule(template, client)
  return placed.ok ? null : placed.message
}

// Read all again inside the transaction that saves the batch: the preview may be minutes old
async function planBatch(db: Db, organizationId: string, input: BatchInput, today: Date, holidays: HolidaySet): Promise<Plan> {
  const months = assertMonths(input.months, today)
  const { recurringGenerationDay } = await db.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { recurringGenerationDay: true } })
  const templates = await db.recurringTaskTemplate.findMany({
    where: { organizationId, ...(input.templateIds ? { id: { in: input.templateIds } } : { isActive: true }) }, ...TEMPLATE, orderBy: { title: 'asc' },
  })
  const clients = (await db.client.findMany({
    where: { organizationId, ...(input.clientIds ? { id: { in: input.clientIds } } : { isActive: true }) },
    select: { id: true, name: true, isActive: true, estado: true, ibgeCityCode: true, clientAssignments: { select: { departmentId: true } } }, orderBy: { name: 'asc' },
  })).map(({ clientAssignments, ...c }): PlannedClient => ({ ...c, departments: new Set(clientAssignments.map((a) => a.departmentId)) }))
  if (input.templateIds && templates.length !== new Set(input.templateIds).size) throw new AppError(404, 'Recorrência não encontrada')
  if (input.clientIds && clients.length !== new Set(input.clientIds).size) throw new AppError(404, 'Cliente não encontrado')

  if (input.link && templates.length * clients.length > MAX_ITEMS) throw new AppError(422, TOO_MANY)

  const pair = (templateId: string, clientId: string) => `${templateId}|${clientId}`
  const linked = new Set((await db.recurringTaskAssignment.findMany({
    where: { isActive: true, template: { organizationId }, ...(input.templateIds && { templateId: { in: input.templateIds } }), ...(input.clientIds && { clientId: { in: input.clientIds } }) },
    select: { templateId: true, clientId: true },
  })).map((l) => pair(l.templateId, l.clientId)))

  const wanted: PlannedItem[] = []
  const unticked: PlannedItem[] = []
  const links: Plan['links'] = []
  const problems: BatchProblem[] = []
  const chosen = new Set(months.map(monthKey))
  for (const template of templates) {
    const open = openMonths(today, recurringGenerationDay, template.extraLeadMonths)
    for (const client of clients) {
      const isLinked = linked.has(pair(template.id, client.id))
      if (!isLinked && !input.link) continue
      const reason = blockedReason(template, client)
      if (reason) {
        problems.push({ templateId: template.id, templateTitle: template.title, clientId: client.id, clientName: client.name, reason })
        continue
      }
      const rules = rulesForClient(template, client)
      const items = (month: Date) => occurrencesInMonth(month, rules).map((occurrence) => ({ template, client, occurrence }))
      wanted.push(...months.flatMap(items))
      if (!isLinked) {
        links.push({ template, client })
        // Open months left unticked: a choice, so the daily check must not create them nor call them missing
        unticked.push(...open.filter((m) => !chosen.has(monthKey(m))).flatMap(items))
      }
      // Here, not after the clients: thousands of them by many weeks would be built just to be refused
      if (wanted.length + unticked.length + links.length > MAX_ITEMS) throw new AppError(422, TOO_MANY)
    }
  }

  const asked = (w: PlannedItem) => ({ templateId: w.template.id, clientId: w.client.id, occurrence: w.occurrence })
  const known = await knownOccurrences(db, wanted.map(asked))
  const statusOf = (w: PlannedItem) => known(asked(w)).status

  const create = wanted.filter((w) => statusOf(w) !== 'SUCCESS' && (input.includeSkipped || statusOf(w) !== 'SKIPPED'))
  const late = create.map((w) => ({ ...w, due: dueDateOf(w.template, w.client, w.occurrence, holidays) })).filter((w) => w.due < today)
  return {
    create, links, leaveOut: unticked,
    preview: {
      toLink: links.length, toCreate: create.length, bornLate: late.length,
      exists: wanted.filter((w) => statusOf(w) === 'SUCCESS').length,
      skipped: wanted.filter((w) => statusOf(w) === 'SKIPPED').length,
      blocked: problems.length,
      problems: problems.slice(0, LISTED),
      bornLateItems: late.slice(0, LISTED).map((w) => ({ templateTitle: w.template.title, clientName: w.client.name, dueDate: w.due.toISOString() })),
    },
  }
}

const batchHolidays = (organizationId: string, today: Date) => {
  const year = today.getUTCFullYear()
  return loadHolidaySet(organizationId, [year - 2, year - 1, year, year + 1, year + 2])
}

export async function previewBatch(organizationId: string, input: BatchInput, today: Date = startOfTodayInBRT(new Date())): Promise<BatchPreview> {
  return (await planBatch(prisma, organizationId, input, today, await batchHolidays(organizationId, today))).preview
}

// Held until the transaction ends: two requests at once do not both take the last place
export async function assertRoomForBatch(tx: Db, organizationId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'recurring-batches:' + organizationId}::text))`
  if ((await tx.recurringBatch.count({ where: { organizationId, status: 'RUNNING' } })) >= MAX_OPEN_BATCHES) {
    throw new AppError(409, `O escritório já tem ${MAX_OPEN_BATCHES} pedidos em andamento. Espere um terminar para fazer outro.`)
  }
}

export async function createBatch(organizationId: string, input: BatchInput, actor: Actor, today: Date = startOfTodayInBRT(new Date())): Promise<{ batchId: string }> {
  const [holidays, actorName] = [await batchHolidays(organizationId, today), await resolveActorName(actor.id, actor.type)]
  return prisma.$transaction(async (tx) => {
    await assertRoomForBatch(tx, organizationId)
    if (input.link) {
      // Templates first, then clients: the order of createAssignment. Only of this office
      await tx.$queryRaw`SELECT id FROM "recurring_task_templates" WHERE id = ANY(${input.templateIds}) AND "organizationId" = ${organizationId} ORDER BY id FOR SHARE`
      const own = await tx.client.findMany({ where: { id: { in: input.clientIds }, organizationId }, select: { id: true } })
      await lockClients(tx, own.map((c) => c.id))
    }
    const plan = await planBatch(tx, organizationId, input, today, holidays)
    if (plan.create.length === 0 && plan.links.length === 0) throw new AppError(422, 'Não há nada a gerar com essa escolha')

    await saveLinks(tx, plan, input.months, today)
    if (plan.leaveOut.length > 0) {
      await tx.recurringGenerationLog.createMany({
        data: plan.leaveOut.map(({ template, client, occurrence }) => ({
          templateId: template.id, clientId: client.id, duePeriod: occurrence.duePeriod, dueMonth: occurrence.dueMonth, competence: occurrence.competence, status: 'SKIPPED' as const,
        })),
        skipDuplicates: true,
      })
      await settleOldFailures(tx, plan.leaveOut.map(({ template, client, occurrence }) => ({ templateId: template.id, clientId: client.id, occurrence })))
    }
    const nothingToCreate = plan.create.length === 0
    const batch = await tx.recurringBatch.create({
      data: { organizationId, createdById: actor.id, includeSkipped: input.includeSkipped, ...(nothingToCreate && { status: 'DONE', finishedAt: new Date() }) }, select: { id: true },
    })
    await tx.recurringBatchItem.createMany({
      data: plan.create.map(({ template, client, occurrence }) => ({ batchId: batch.id, templateId: template.id, clientId: client.id, duePeriod: occurrence.duePeriod })),
    })
    await recordAudit(tx, toAuditActor(actor, actorName), {
      organizationId, action: 'recurring.batch_started', entityType: 'recurring_batch', entityId: batch.id, clientId: null,
      summary: `${actorName} pediu ${plan.create.length} tarefa(s) recorrente(s) em lote${plan.links.length > 0 ? ` e vinculou ${plan.links.length} cliente(s) a recorrências` : ''}`,
      snapshot: {
        months: input.months, templateIds: input.templateIds ?? null, clientIds: input.clientIds ?? null, includeSkipped: input.includeSkipped,
        toCreate: plan.create.length, leftOut: plan.leaveOut.length,
        links: plan.links.map((l) => ({ templateId: l.template.id, clientId: l.client.id })),
      },
    })
    return { batchId: batch.id }
  }, BATCH_TX)
}

// The control starts at the first ticked month; with none ticked, at the first month not open yet
async function saveLinks(tx: Db, plan: Plan, months: string[], today: Date): Promise<void> {
  if (plan.links.length === 0) return
  const { recurringGenerationDay } = await tx.organization.findUniqueOrThrow({ where: { id: plan.links[0].template.organizationId }, select: { recurringGenerationDay: true } })
  const first = [...months].sort()[0]
  const startOf = (t: Template) => (first ? parseMonth(first) : addMonths(openMonths(today, recurringGenerationDay, t.extraLeadMonths).slice(-1)[0], 1))
  const byTemplate = new Map<Template, string[]>()
  for (const { template, client } of plan.links) byTemplate.set(template, [...(byTemplate.get(template) ?? []), client.id])
  for (const [template, clientIds] of byTemplate) {
    const startMonth = startOf(template)
    // Turned off before: linking again turns it on, from the chosen month
    await tx.recurringTaskAssignment.updateMany({ where: { templateId: template.id, clientId: { in: clientIds }, isActive: false }, data: { isActive: true, startMonth } })
    await tx.recurringTaskAssignment.createMany({ data: clientIds.map((clientId) => ({ templateId: template.id, clientId, startMonth })), skipDuplicates: true })
  }
}

// The active recurrences of the office as one client sees them, to choose what to link
export async function listClientRecurrences(clientId: string, organizationId: string) {
  const client = await prisma.client.findFirst({
    where: { id: clientId, organizationId }, select: { name: true, estado: true, ibgeCityCode: true, clientAssignments: { select: { departmentId: true } } },
  })
  if (!client) throw new AppError(404, 'Cliente não encontrado')
  const served = new Set(client.clientAssignments.map((a) => a.departmentId))
  const templates = await prisma.recurringTaskTemplate.findMany({
    where: { organizationId, isActive: true }, orderBy: { title: 'asc' },
    include: { dueRules: true, department: { select: { id: true, name: true } }, assignments: { where: { clientId, isActive: true }, select: { startMonth: true } } },
  })
  return templates.map((t) => ({
    id: t.id, title: t.title, periodicity: t.periodicity, dueMonthAnchor: t.dueMonthAnchor, department: t.department,
    linked: t.assignments.length > 0, startMonth: t.assignments[0] ? monthKey(t.assignments[0].startMonth) : null,
    served: served.has(t.departmentId), inPlace: resolveDueRule(t, client).ok,
  }))
}

export interface BatchView {
  id: string
  kind: 'GENERATE' | 'UPDATE'
  status: 'RUNNING' | 'DONE'
  createdAt: string
  finishedAt: string | null
  createdBy: string | null
  total: number
  created: number
  exists: number
  failed: number
  // UPDATE: adjusted in place, and left alone because something happened to it after the preview
  updated: number
  moved: number
  pending: number
}

const VIEW = { id: true, kind: true, status: true, createdAt: true, finishedAt: true, createdBy: { select: { name: true } } } satisfies Prisma.RecurringBatchSelect
type BatchRow = Prisma.RecurringBatchGetPayload<{ select: typeof VIEW }>

async function withCounts(batches: BatchRow[]): Promise<BatchView[]> {
  const groups = await prisma.recurringBatchItem.groupBy({ by: ['batchId', 'status'], where: { batchId: { in: batches.map((b) => b.id) } }, _count: true })
  return batches.map((b) => {
    const count = (status: RecurringBatchItemStatus) => groups.find((g) => g.batchId === b.id && g.status === status)?._count ?? 0
    const [created, exists, failed, updated, moved, pending] = [count('CREATED'), count('EXISTS'), count('FAILED'), count('UPDATED'), count('MOVED'), count('PENDING')]
    return {
      id: b.id, kind: b.kind, status: b.status, createdAt: b.createdAt.toISOString(), finishedAt: b.finishedAt?.toISOString() ?? null, createdBy: b.createdBy?.name ?? null,
      total: created + exists + failed + updated + moved + pending, created, exists, failed, updated, moved, pending,
    }
  })
}

export async function listBatches(organizationId: string): Promise<BatchView[]> {
  return withCounts(await prisma.recurringBatch.findMany({ where: { organizationId }, orderBy: { createdAt: 'desc' }, take: 10, select: VIEW }))
}

export async function getBatch(id: string, organizationId: string) {
  const batch = await prisma.recurringBatch.findFirst({ where: { id, organizationId }, select: VIEW })
  if (!batch) throw new AppError(404, 'Lote não encontrado')
  const failures = await prisma.recurringBatchItem.findMany({
    where: { batchId: id, status: { in: ['FAILED', 'MOVED'] } }, orderBy: [{ clientId: 'asc' }, { duePeriod: 'asc' }], take: LISTED,
    select: { duePeriod: true, errorMessage: true, template: { select: { title: true } }, client: { select: { name: true } } },
  })
  const [view] = await withCounts([batch])
  return {
    ...view,
    failures: failures.map((f) => ({ templateTitle: f.template.title, clientName: f.client.name, duePeriod: f.duePeriod, errorMessage: f.errorMessage ?? '' })),
  }
}
