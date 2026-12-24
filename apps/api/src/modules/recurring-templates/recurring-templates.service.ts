import { rulesForClient, type DueRuleTemplate } from './recurrence-location'
import { generateOccurrence, UNEXPECTED_FAILURE, type GenerationOutcome } from './generate-occurrence'
import { addMonths, monthKey, occurrenceOfPeriod, occurrencesInMonth, occurrenceStarting, openMonths, parseMonth, type OccurrenceRules } from './occurrences'
import { noticeClient } from './recurring-notices'
import { moveStartMonth, resetStartMonth } from './start-month'
import { startOfTodayInBRT } from '@/lib/date-only'
import { prisma } from '@/lib/prisma'
import { AppError } from '@/errors/AppError'
import { assertDepartmentBelongsToOrg } from '@/modules/departments/departments.service'
import { Prisma, type BusinessDayRoll } from '@prisma/client'
import { logger } from '@/lib/logger'
import type { Actor } from '@/modules/tasks/tasks.service'
import {
  computeDueMonthFromCompetence,
  computeNextDueMonth,
  normalizeToPeriodStart,
} from './recurrence-dates'
import type {
  CreateTemplateBody,
  UpdateTemplateBody,
  CreateAssignmentBody,
  UpdateAssignmentBody,
} from './recurring-templates.schema'
import { assertDepartmentServesClient, lockClients } from '@/modules/clients/client-coverage'
import { CATALOG_TX, lockOrgCatalog, withCatalogLock, type AssertCache } from '@/lib/catalog-lock'

// Antes do Plano B (modelagem de documentos) só existia ObligationType global, então vincular
// qualquer id aqui era seguro por construção. Desde que orgs passaram a criar ObligationType
// privados, um actor podia gravar o id de uma obrigação privada de outra org aqui sem nenhuma
// checagem de escopo — mesmo padrão de `obterObligationTypeOuFalhar` em
// document-reader-models.service.ts.
async function assertObligationTypeAccessible(
  obligationTypeId: string, organizationId: string, db: Prisma.TransactionClient = prisma, cache?: AssertCache,
) {
  if (cache?.obligations.has(obligationTypeId)) return
  const obrigacao = await db.obligationType.findFirst({
    where: { id: obligationTypeId, isActive: true, OR: [{ organizationId: null }, { organizationId }] },
  })
  if (!obrigacao) throw new AppError(404, 'Obrigação não encontrada')
  cache?.obligations.add(obligationTypeId)
}

export function assertDayOfPeriodValid(periodicity: string, dueDayOfPeriod: number) {
  if (periodicity === 'WEEKLY') {
    if (dueDayOfPeriod > 7) {
      throw new AppError(400, 'Periodicidade semanal: dia do vencimento deve ser de 1 (segunda) a 7 (domingo)')
    }
  }
}

export async function listTemplates(organizationId: string) {
  const templates = await prisma.recurringTaskTemplate.findMany({
    where: { organizationId },
    include: {
      department: { select: { id: true, name: true } }, documentRequests: true, documentDeliveries: true, dueRules: DUE_RULES_INCLUDE,
      _count: { select: { assignments: { where: { isActive: true } } } },
    },
    orderBy: { title: 'asc' },
  })
  return templates.map(({ _count, ...t }) => ({ ...t, assignmentsCount: _count.assignments }))
}

export async function getTemplateById(id: string, organizationId: string) {
  const template = await prisma.recurringTaskTemplate.findFirst({
    where: { id, organizationId },
    include: { department: { select: { id: true, name: true } }, documentRequests: true, documentDeliveries: true, dueRules: DUE_RULES_INCLUDE },
  })
  if (!template) throw new AppError(404, 'Template não encontrado')
  return template
}

// Each robot obligation on a delivery must be global or this office's own
export async function assertDeliveryObligations(
  deliveries: { obligationTypeId?: string | null }[], organizationId: string,
  db: Prisma.TransactionClient = prisma, cache?: AssertCache,
) {
  for (const id of new Set(deliveries.map((d) => d.obligationTypeId).filter((v): v is string => !!v))) {
    await assertObligationTypeAccessible(id, organizationId, db, cache)
  }
}

const DUE_RULES_INCLUDE = {
  include: { municipality: { select: { name: true, uf: true } } },
  orderBy: [{ uf: 'asc' }, { ibgeCityCode: 'asc' }],
} satisfies Prisma.RecurringTaskTemplate$dueRulesArgs

type DueScope = 'FEDERAL' | 'STATE' | 'CITY'
type RuleShape = { uf?: string; ibgeCityCode?: number; dueDayOfPeriod: number; dueBusinessDayRoll: BusinessDayRoll }
// Location fields are optional to callers: without them the template is federal, as before
type OptionalInCode = 'dueScope' | 'onlyListedLocations' | 'dueRules' | 'extraLeadMonths' | 'generationMonthOffset' | 'generationDayOfPeriod'
export type NewTemplate = Omit<CreateTemplateBody, OptionalInCode> & Partial<Pick<CreateTemplateBody, OptionalInCode>>

// Rules must fit the scope (state rules only name a UF, city rules only a city), name each place
// once, point to an existing city and use a day valid for the periodicity
export async function assertDueRulesValid(
  scope: DueScope, onlyListedLocations: boolean, rules: RuleShape[], periodicity: string,
  db: Prisma.TransactionClient = prisma,
) {
  if (scope === 'FEDERAL') {
    if (rules.length > 0) throw new AppError(400, 'Recorrência federal não tem exceções por localidade')
    if (onlyListedLocations) throw new AppError(400, '"Só para os locais listados" exige abrangência estadual ou municipal')
    return
  }
  for (const rule of rules) {
    if (scope === 'STATE' && (!rule.uf || rule.ibgeCityCode !== undefined)) throw new AppError(400, 'Exceção estadual precisa só do estado')
    if (scope === 'CITY' && (rule.ibgeCityCode === undefined || rule.uf)) throw new AppError(400, 'Exceção municipal precisa só da cidade')
  }
  const places = rules.map((r) => (scope === 'STATE' ? r.uf : r.ibgeCityCode))
  if (new Set(places).size !== places.length) {
    throw new AppError(400, scope === 'STATE' ? 'Estado repetido nas exceções' : 'Cidade repetida nas exceções')
  }
  const cityNames = new Map<number, string>()
  if (scope === 'CITY') {
    const codes = rules.map((r) => r.ibgeCityCode).filter((c): c is number => c !== undefined)
    const found = await db.municipality.findMany({ where: { ibgeCode: { in: codes } }, select: { ibgeCode: true, name: true, uf: true } })
    if (found.length !== codes.length) throw new AppError(400, 'Cidade não encontrada')
    for (const c of found) cityNames.set(c.ibgeCode, `${c.name} (${c.uf})`)
  }
  // Same day rule as the default due day, with the place in the message (a periodicity change can
  // make a stored rule invalid; the person must know which one)
  if (periodicity === 'WEEKLY') {
    const invalid = rules.find((r) => r.dueDayOfPeriod > 7)
    if (invalid) {
      const place = scope === 'STATE' ? invalid.uf : cityNames.get(invalid.ibgeCityCode ?? 0)
      throw new AppError(400, `Exceção ${place}: na periodicidade semanal o dia deve ser de 1 (segunda) a 7 (domingo)`)
    }
  }
}

const toRuleRows = (rules: RuleShape[]) =>
  rules.map((r) => ({ uf: r.uf ?? null, ibgeCityCode: r.ibgeCityCode ?? null, dueDayOfPeriod: r.dueDayOfPeriod, dueBusinessDayRoll: r.dueBusinessDayRoll }))

export async function createTemplate(organizationId: string, input: NewTemplate) {
  return withCatalogLock(organizationId, (tx) => insertTemplate(tx, organizationId, input))
}

// Checks and writes one template with the caller's transaction (screen and spreadsheet import)
export async function insertTemplate(tx: Prisma.TransactionClient, organizationId: string, input: NewTemplate, cache?: AssertCache) {
  const data = { ...input, dueScope: input.dueScope ?? 'FEDERAL', onlyListedLocations: input.onlyListedLocations ?? false, dueRules: input.dueRules ?? [] }
  await assertDepartmentBelongsToOrg(data.departmentId, organizationId, tx, cache)
  await assertDeliveryObligations(data.documentDeliveries, organizationId, tx, cache)
  assertDayOfPeriodValid(data.periodicity, data.dueDayOfPeriod)
  await assertDueRulesValid(data.dueScope, data.onlyListedLocations, data.dueRules, data.periodicity, tx)

  const { documentRequests, documentDeliveries, dueRules, ...templateData } = data

  return tx.recurringTaskTemplate.create({
    data: {
      ...templateData,
      organizationId,
      documentRequests: { create: documentRequests.map((d, i) => ({ name: d.name, position: i })) },
      documentDeliveries: { create: documentDeliveries.map((d, i) => ({ name: d.name, requiresPayment: d.requiresPayment, obligationTypeId: d.obligationTypeId ?? null, position: i })) },
      dueRules: { create: toRuleRows(dueRules) },
    },
    include: { documentRequests: true, documentDeliveries: true, dueRules: DUE_RULES_INCLUDE },
  })
}

export async function updateTemplate(id: string, organizationId: string, data: UpdateTemplateBody) {
  const existing = await getTemplateById(id, organizationId)

  if (data.departmentId) await assertDepartmentBelongsToOrg(data.departmentId, organizationId)
  if (data.documentDeliveries) await assertDeliveryObligations(data.documentDeliveries, organizationId)
  const { documentRequests, documentDeliveries, dueRules, ...rest } = data

  return prisma.$transaction(async (tx) => {
    // Renaming must not race with a create or an import of the same name
    await lockOrgCatalog(tx, organizationId)
    // Scope, periodicity and rules are checked against the stored row under its lock: two edits at
    // the same time are applied one after the other, never mixing one's scope with the other's rules
    // NO KEY UPDATE: serializes the editors without holding up rows that only point to the template
    await tx.$queryRaw`SELECT id FROM "recurring_task_templates" WHERE id = ${id} FOR NO KEY UPDATE`
    const current = await tx.recurringTaskTemplate.findUnique({ where: { id }, include: { dueRules: true } })
    if (!current) throw new AppError(404, 'Template não encontrado')

    // Under the same lock as linking a client: the clients linked now are the ones checked
    if (data.departmentId && data.departmentId !== current.departmentId) {
      const notServed = await tx.recurringTaskAssignment.count({
        where: {
          templateId: id,
          isActive: true,
          client: { isActive: true, clientAssignments: { none: { departmentId: data.departmentId } } },
        },
      })
      if (notServed > 0) {
        const department = await tx.department.findUnique({ where: { id: data.departmentId }, select: { name: true } })
        throw new AppError(
          409,
          `Não é possível trocar o departamento: ${notServed} cliente(s) vinculado(s) não são atendidos pelo departamento ${department?.name ?? ''}.`,
        )
      }
    }

    const periodicity = data.periodicity ?? current.periodicity
    assertDayOfPeriodValid(periodicity, data.dueDayOfPeriod ?? current.dueDayOfPeriod)

    // Changing the scope makes the stored rules meaningless: the new ones come in the same request
    const dueScope = data.dueScope ?? current.dueScope
    if (dueScope !== current.dueScope && dueRules === undefined) throw new AppError(400, 'Envie as exceções da nova abrangência')
    const rules: RuleShape[] = dueRules ?? current.dueRules.map((r) => ({
      uf: r.uf ?? undefined, ibgeCityCode: r.ibgeCityCode ?? undefined, dueDayOfPeriod: r.dueDayOfPeriod, dueBusinessDayRoll: r.dueBusinessDayRoll,
    }))
    // Going federal drops "only listed places" unless the request insists on it (then it is refused)
    const onlyListedLocations = data.onlyListedLocations ?? (dueScope === 'FEDERAL' ? false : current.onlyListedLocations)
    await assertDueRulesValid(dueScope, onlyListedLocations, rules, periodicity, tx)
    const templateData = { ...rest, onlyListedLocations }

    const today = startOfTodayInBRT(new Date())
    if (data.isActive === true && !current.isActive) await resetStartMonth(tx, { templateId: id }, today)
    // The months already open were generated under the old periodicity: the new one starts after them
    if (periodicity !== current.periodicity) {
      const { recurringGenerationDay } = await tx.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { recurringGenerationDay: true } })
      const open = openMonths(today, recurringGenerationDay, current.extraLeadMonths)
      await leaveOutAnsweredMonths(tx, current, { ...current, ...templateData, dueRules: rules.map((r) => ({ ...r, uf: r.uf ?? null, ibgeCityCode: r.ibgeCityCode ?? null })) })
      await moveStartMonth(tx, { templateId: id }, addMonths(open[open.length - 1], 1))
    }

    if (documentRequests) {
      await tx.recurringTaskTemplateDocument.deleteMany({ where: { requestTemplateId: id } })
      await tx.recurringTaskTemplateDocument.createMany({
        data: documentRequests.map((d, i) => ({ requestTemplateId: id, name: d.name, position: i })),
      })
    }
    if (documentDeliveries) {
      await tx.recurringTaskTemplateDocument.deleteMany({ where: { deliveryTemplateId: id } })
      await tx.recurringTaskTemplateDocument.createMany({
        data: documentDeliveries.map((d, i) => ({ deliveryTemplateId: id, name: d.name, requiresPayment: d.requiresPayment, obligationTypeId: d.obligationTypeId ?? null, position: i })),
      })
    }
    if (dueRules) {
      await tx.recurringDueRule.deleteMany({ where: { templateId: id } })
      await tx.recurringDueRule.createMany({ data: toRuleRows(dueRules).map((r) => ({ ...r, templateId: id })) })
    }
    return tx.recurringTaskTemplate.update({
      where: { id },
      data: templateData,
      include: { documentRequests: true, documentDeliveries: true, dueRules: DUE_RULES_INCLUDE },
    })
  }, CATALOG_TX)
}

type PeriodRules = DueRuleTemplate & OccurrenceRules

// Under the new periodicity a month has other periods, with no record: without this, a month already created or
// skipped (past, open or asked for ahead) could get new tasks on top. A month with no answer is left alone: if
// it is open it shows as missing, for a person to decide. From the records and not from the links: a client
// unlinked now may be linked again.
async function leaveOutAnsweredMonths(tx: Prisma.TransactionClient, before: PeriodRules & { id: string; organizationId: string }, after: PeriodRules): Promise<void> {
  const answered = await tx.recurringGenerationLog.findMany({
    where: { templateId: before.id, status: { in: ['SUCCESS', 'SKIPPED'] }, duePeriod: { not: null } }, select: { clientId: true, duePeriod: true },
  })
  const clients = new Map((await tx.client.findMany({
    where: { organizationId: before.organizationId, id: { in: [...new Set(answered.map((l) => l.clientId))] } },
    select: { id: true, name: true, estado: true, ibgeCityCode: true },
  })).map((c) => [c.id, c]))
  const rows = new Map<string, Prisma.RecurringGenerationLogCreateManyInput>()
  for (const { clientId, duePeriod } of answered) {
    const client = clients.get(clientId)
    const month = client && duePeriod && dueMonthOf(duePeriod, rulesForClient(before, client))
    if (!month) continue
    for (const o of occurrencesInMonth(month, rulesForClient(after, client))) {
      rows.set(`${clientId}|${o.duePeriod}`, { templateId: before.id, clientId, duePeriod: o.duePeriod, competence: o.competence, status: 'SKIPPED' })
    }
  }
  if (rows.size > 0) await tx.recurringGenerationLog.createMany({ data: [...rows.values()], skipDuplicates: true })
}

// A month says itself when it is due, even if the recurrence no longer has it. A week needs the due day, so only
// while weekly: the change away from weekly already left the same month marked by its own key
const dueMonthOf = (duePeriod: string, rules: OccurrenceRules): Date | null =>
  duePeriod.includes('W') ? occurrenceOfPeriod(duePeriod, rules)?.dueMonth ?? null : parseMonth(duePeriod)

export async function deleteTemplate(id: string, organizationId: string) {
  await getTemplateById(id, organizationId)

  const assignmentsCount = await prisma.recurringTaskAssignment.count({ where: { templateId: id } })
  if (assignmentsCount > 0) {
    throw new AppError(409, 'Template em uso — remova os vínculos de cliente antes de excluir')
  }

  await prisma.recurringTaskTemplate.delete({ where: { id } })
  return { ok: true }
}

export async function listAssignments(templateId: string, organizationId: string, search?: string) {
  await getTemplateById(templateId, organizationId)
  return prisma.recurringTaskAssignment.findMany({
    where: {
      templateId,
      ...(search ? { client: { name: { contains: search, mode: 'insensitive' } } } : {}),
    },
    // Where each client is: the screen marks those outside the template's listed places
    include: { client: { select: { id: true, name: true, codigo: true, estado: true, cidade: true, ibgeCityCode: true } } },
    orderBy: { createdAt: 'asc' },
  })
}

export async function createAssignment(templateId: string, organizationId: string, data: CreateAssignmentBody) {
  await getTemplateById(templateId, organizationId)
  const client = await prisma.client.findFirst({ where: { id: data.clientId, organizationId } })
  if (!client) throw new AppError(404, 'Cliente não encontrado')
  const template = await prisma.recurringTaskTemplate.findUniqueOrThrow({ where: { id: templateId }, select: { departmentId: true } })
  await assertDepartmentServesClient(prisma, client.id, template.departmentId)

  const existing = await prisma.recurringTaskAssignment.findFirst({
    where: { templateId, clientId: data.clientId },
  })
  if (existing) throw new AppError(409, 'Este cliente já está vinculado a este template')

  return prisma.$transaction(async (tx) => {
    // Template first (a department change meanwhile wins or waits), then the client (an admin
    // unserving the department meanwhile wins or waits); the department is read again under the lock
    await tx.$queryRaw`SELECT id FROM "recurring_task_templates" WHERE id = ${templateId} FOR SHARE`
    await lockClients(tx, [client.id])
    const { departmentId } = await tx.recurringTaskTemplate.findUniqueOrThrow({ where: { id: templateId }, select: { departmentId: true } })
    await assertDepartmentServesClient(tx, client.id, departmentId)
    return tx.recurringTaskAssignment.create({ data: { templateId, clientId: data.clientId } })
  })
}

async function getAssignmentOrThrow(templateId: string, assignmentId: string, organizationId: string) {
  await getTemplateById(templateId, organizationId)
  const assignment = await prisma.recurringTaskAssignment.findFirst({
    where: { id: assignmentId, templateId },
  })
  if (!assignment) throw new AppError(404, 'Vínculo não encontrado')
  return assignment
}

export async function updateAssignment(
  templateId: string,
  assignmentId: string,
  organizationId: string,
  data: UpdateAssignmentBody,
) {
  const assignment = await getAssignmentOrThrow(templateId, assignmentId, organizationId)

  // Reativar equivale a vincular de novo: o departamento do template precisa atender o cliente.
  if (data.isActive === true && !assignment.isActive) {
    const template = await prisma.recurringTaskTemplate.findUniqueOrThrow({ where: { id: templateId }, select: { departmentId: true } })
    await assertDepartmentServesClient(prisma, assignment.clientId, template.departmentId)
  }

  return prisma.$transaction(async (tx) => {
    if (data.isActive === true && !assignment.isActive) {
      await tx.$queryRaw`SELECT id FROM "recurring_task_templates" WHERE id = ${templateId} FOR SHARE`
      const template = await tx.recurringTaskTemplate.findUniqueOrThrow({ where: { id: templateId }, select: { departmentId: true } })
      await lockClients(tx, [assignment.clientId])
      await assertDepartmentServesClient(tx, assignment.clientId, template.departmentId)
      await resetStartMonth(tx, { id: assignmentId })
    }
    return tx.recurringTaskAssignment.update({ where: { id: assignmentId }, data })
  })
}

export async function deleteAssignment(templateId: string, assignmentId: string, organizationId: string) {
  await getAssignmentOrThrow(templateId, assignmentId, organizationId)
  await prisma.recurringTaskAssignment.delete({ where: { id: assignmentId } })
  return { ok: true }
}

// One occurrence given by the start of its period: 1st of the due month, or the Monday of the week.
export async function generateTaskForAssignment(
  templateId: string,
  assignmentId: string,
  periodStart: Date,
): Promise<GenerationOutcome> {
  const assignment = await prisma.recurringTaskAssignment.findUnique({
    where: { id: assignmentId }, select: { templateId: true, clientId: true, template: true },
  })
  if (!assignment || assignment.templateId !== templateId) return { status: 'FAILED', errorMessage: 'Vínculo não encontrado' }
  const { template, clientId } = assignment
  const occurrence = occurrenceStarting(periodStart, template)
  if (!occurrence) return { status: 'FAILED', errorMessage: 'A recorrência não vence nesse mês' }
  return generateOccurrence({ organizationId: template.organizationId, templateId, clientId, occurrence, allowSkipped: false })
}

export async function generateManually(
  templateId: string,
  assignmentId: string,
  organizationId: string,
  dueMonthOverride?: string,
) {
  const template = await getTemplateById(templateId, organizationId)
  const assignment = await getAssignmentOrThrow(templateId, assignmentId, organizationId)

  // Canonicaliza o override pro início do período a que ele pertence — mesmo raciocínio de
  // idempotência de antes (ver comentário original). Sem override: usa o próximo ciclo normal
  // do template (o que o cron geraria no próximo disparo), não mais "o mês/semana atual cru".
  const dueMonth = dueMonthOverride
    ? normalizeToPeriodStart(new Date(dueMonthOverride), template.periodicity)
    : computeNextDueMonth(new Date(), template, 1 + template.extraLeadMonths)

  const outcome = await generateTaskForAssignment(template.id, assignment.id, dueMonth)

  if (outcome.status === 'ALREADY_EXISTS' || outcome.status === 'SKIPPED') {
    throw new AppError(409, 'Já existe tarefa gerada pra essa competência e esse cliente')
  }
  if (outcome.status === 'FAILED') {
    throw new AppError(422, `Falha ao gerar: ${outcome.errorMessage}`)
  }
  return { taskId: outcome.taskId }
}

export async function listGenerationLog(templateId: string, organizationId: string) {
  const template = await getTemplateById(templateId, organizationId)
  const logs = await prisma.recurringGenerationLog.findMany({
    where: { templateId },
    include: { template: { select: { title: true } } },
    orderBy: { createdAt: 'desc' },
  })
  const clients = new Map((await prisma.client.findMany({
    where: { organizationId, id: { in: [...new Set(logs.map((l) => l.clientId))] } }, select: { id: true, name: true, estado: true, ibgeCityCode: true },
  })).map((c) => [c.id, c]))
  // The due month of a week depends on the due day: said here, so the screen does not have to work it out
  return logs.map((log) => {
    const client = clients.get(log.clientId)
    const occurrence = log.duePeriod ? occurrenceOfPeriod(log.duePeriod, client ? rulesForClient(template, client) : template) : null
    return { ...log, dueMonth: occurrence ? monthKey(occurrence.dueMonth) : null }
  })
}

export interface BulkGenerationResult {
  generated: number
  alreadyExists: number
  failed: { clientName: string; errorMessage: string }[]
}

export async function generateBulkForTemplate(
  templateId: string,
  organizationId: string,
  dueMonthRaw: string,
  assignmentIds: string[],
  duePeriod?: string,
): Promise<BulkGenerationResult> {
  const created = new Set<string>()
  const result = await generateMonth(templateId, organizationId, dueMonthRaw, assignmentIds, created, duePeriod)
  await noticeClients(organizationId, created)
  return result
}

// The tasks exist: a notice that could not be saved now is found by the worker, never an error for the person
async function noticeClients(organizationId: string, clientIds: Iterable<string>): Promise<void> {
  for (const clientId of clientIds) {
    await noticeClient(organizationId, clientId).catch((err: unknown) => {
      logger.warn({ organizationId, clientId, error: err instanceof Error ? err.name : 'unknown' }, 'notice of the new recurring tasks not saved now; the worker will find it')
    })
  }
}

async function generateMonth(
  templateId: string,
  organizationId: string,
  dueMonthRaw: string,
  assignmentIds: string[],
  created: Set<string>,
  duePeriod?: string,
): Promise<BulkGenerationResult> {
  const template = await getTemplateById(templateId, organizationId)
  const month = new Date(dueMonthRaw)

  const assignments = await prisma.recurringTaskAssignment.findMany({
    where: { id: { in: assignmentIds }, templateId },
    include: { client: { select: { name: true, estado: true, ibgeCityCode: true } } },
  })
  const foundIds = new Set(assignments.map((a) => a.id))

  const result: BulkGenerationResult = { generated: 0, alreadyExists: 0, failed: [] }

  // IDs que não pertencem a este template/org (removidos entre a seleção na tela e o clique
  // no botão, ou um request forjado) entram em failed[] com motivo explícito — nunca somem
  // silenciosamente, ver spec "Falhas persistentes".
  for (const requestedId of assignmentIds) {
    if (!foundIds.has(requestedId)) {
      result.failed.push({ clientName: '(cliente não encontrado)', errorMessage: 'Cliente não encontrado ou não vinculado a este template' })
    }
  }

  for (const assignment of assignments) {
    const occurrences = occurrencesInMonth(month, rulesForClient(template, assignment.client)).filter((o) => !duePeriod || o.duePeriod === duePeriod)
    if (duePeriod && occurrences.length === 0) result.failed.push({ clientName: assignment.client.name, errorMessage: 'A recorrência mudou e não vence mais nesse período.' })
    for (const occurrence of occurrences) {
      // One client that throws (e.g. the database blinked) does not stop the others nor lose their result
      try {
        const outcome = await generateOccurrence({ organizationId, templateId, clientId: assignment.clientId, occurrence, allowSkipped: false })
        if (outcome.status === 'SUCCESS') {
          result.generated++
          created.add(assignment.clientId)
        } else if (outcome.status === 'FAILED') result.failed.push({ clientName: assignment.client.name, errorMessage: outcome.errorMessage })
        else result.alreadyExists++
      } catch (err) {
        logger.error({ error: err instanceof Error ? err.name : 'unknown', organizationId, templateId, clientId: assignment.clientId }, 'bulk generation item failed')
        result.failed.push({ clientName: assignment.client.name, errorMessage: err instanceof AppError ? err.message : UNEXPECTED_FAILURE })
      }
    }
  }

  return result
}

export interface BulkGenerationSummary {
  templateId: string
  templateTitle: string
  result: BulkGenerationResult
}

export async function generateBulkForAllTemplates(
  organizationId: string,
  dueMonthRaw: string,
): Promise<BulkGenerationSummary[]> {
  const templates = await prisma.recurringTaskTemplate.findMany({
    where: { organizationId, isActive: true },
    include: { assignments: { where: { isActive: true } } },
  })

  const summaries: BulkGenerationSummary[] = []
  const created = new Set<string>()
  for (const template of templates) {
    const assignmentIds = template.assignments.map((a) => a.id)
    const result = assignmentIds.length > 0
      ? await generateMonth(template.id, organizationId, dueMonthRaw, assignmentIds, created)
      : { generated: 0, alreadyExists: 0, failed: [] }
    summaries.push({ templateId: template.id, templateTitle: template.title, result })
  }
  await noticeClients(organizationId, created)
  return summaries
}

export interface FailedGeneration {
  templateId: string
  templateTitle: string
  clientId: string
  clientName: string
  competence: string
  duePeriod: string | null
  dueMonth: string
  retryable: boolean
  errorMessage: string
  createdAt: string
}

export async function getFailedGenerations(organizationId: string): Promise<FailedGeneration[]> {
  const logs = await prisma.recurringGenerationLog.findMany({
    // Without a period: the leftover failure of a period that already has its answer
    where: { status: 'FAILED', duePeriod: { not: null }, template: { organizationId } },
    include: { template: { include: { dueRules: true } } },
    orderBy: { createdAt: 'desc' },
  })
  if (logs.length === 0) return []

  const clientIds = [...new Set(logs.map((l) => l.clientId))]
  const clients = await prisma.client.findMany({ where: { id: { in: clientIds } }, select: { id: true, name: true, estado: true, ibgeCityCode: true } })
  const clientById = new Map(clients.map((c) => [c.id, c]))

  // Um log só é "retryable" se o cliente ainda está vinculado (ativo) a esse template —
  // senão o retry não teria pra qual assignmentId mandar, e travaria o banner pra sempre
  // (ver finding 4 da revisão final). Uma query batched pra todos os pares, não N+1.
  // Cliente desativado também não tem como ser gerado de novo — sem isso a falha ficaria pra
  // sempre no alerta do Dashboard e no resumo diário.
  const activeAssignments = await prisma.recurringTaskAssignment.findMany({
    where: {
      templateId: { in: [...new Set(logs.map((l) => l.templateId))] },
      clientId: { in: clientIds },
      isActive: true,
      client: { isActive: true },
    },
    select: { templateId: true, clientId: true },
  })
  const retryableKeys = new Set(activeAssignments.map((a) => `${a.templateId}:${a.clientId}`))

  return logs.map((log) => {
    const client = clientById.get(log.clientId)
    const rules = client ? rulesForClient(log.template, client) : log.template
    return {
      templateId: log.template.id,
      templateTitle: log.template.title,
      clientId: log.clientId,
      clientName: client?.name ?? '(cliente removido)',
      competence: log.competence.toISOString(),
      duePeriod: log.duePeriod,
      dueMonth: ((log.duePeriod && occurrenceOfPeriod(log.duePeriod, rules)?.dueMonth) || computeDueMonthFromCompetence(log.competence, rules)).toISOString(),
      retryable: retryableKeys.has(`${log.templateId}:${log.clientId}`),
      errorMessage: log.errorMessage ?? '',
      createdAt: log.createdAt.toISOString(),
    }
  })
}

// Creates the task again with the template as it is now, in the place of one nothing happened to
// (isTaskPristine, the same rule as deleting). All or nothing: if the new one cannot be created, the old one
// stays. The copy of the old task goes to the audit trail (task.regenerated).
//
// Lives here and not in tasks.service.ts, which this module already imports.
export async function regenerateTask(taskId: string, organizationId: string, actor: Actor) {
  const { taskId: newTaskId, clientId } = await replaceTask(taskId, organizationId, actor)
  await noticeClients(organizationId, [clientId])
  return { taskId: newTaskId }
}

async function replaceTask(taskId: string, organizationId: string, actor: Actor): Promise<{ taskId: string; clientId: string }> {
  const task = await prisma.task.findFirst({
    where: { id: taskId },
    select: { recurringTemplateId: true, competence: true, column: { select: { board: { select: { organizationId: true, clientId: true } } } } },
  })
  if (!task || task.column.board.organizationId !== organizationId) throw new AppError(404, 'Tarefa não encontrada')
  if (!task.recurringTemplateId) throw new AppError(400, 'Essa tarefa não é recorrente')
  if (!task.competence) throw new AppError(400, 'Tarefa recorrente sem competência registrada — não é possível regenerar')

  const template = await getTemplateById(task.recurringTemplateId, organizationId)
  const clientId = task.column.board.clientId
  const link = await prisma.recurringTaskAssignment.findUnique({ where: { templateId_clientId: { templateId: template.id, clientId } }, select: { id: true } })
  if (!link) throw new AppError(409, 'Cliente não está mais vinculado a esse template — vincule novamente antes de regenerar')

  const log = await prisma.recurringGenerationLog.findFirst({ where: { templateId: template.id, clientId, taskId }, select: { duePeriod: true } })
  if (log && !log.duePeriod) throw new AppError(409, 'Há outra tarefa para o mesmo vencimento. Se esta estiver sobrando, exclua em vez de gerar de novo.')
  const occurrence = log?.duePeriod
    ? occurrenceOfPeriod(log.duePeriod, template)
    : occurrenceStarting(computeDueMonthFromCompetence(task.competence, template), template)
  if (!occurrence) throw new AppError(409, 'A periodicidade ou os meses da recorrência mudaram: ela não vence mais no período desta tarefa')

  const outcome = await generateOccurrence({ organizationId, templateId: template.id, clientId, occurrence, allowSkipped: true, replace: { taskId, actor } })
  if (outcome.status === 'SUCCESS') return { taskId: outcome.taskId, clientId }
  if (outcome.status === 'FAILED') throw new AppError(422, `Falha ao regenerar: ${outcome.errorMessage}`)
  throw new AppError(409, 'Já existe outra tarefa gerada para esse vencimento — confira a lista de tarefas')
}

export interface BulkRegenerationResult {
  regenerated: number
  failed: { clientName: string; errorMessage: string }[]
}

// regenerateTask for several clients of one template, in one due month
export async function regenerateBulkForTemplate(
  templateId: string,
  organizationId: string,
  dueMonthRaw: string,
  assignmentIds: string[],
  actor: Actor,
): Promise<BulkRegenerationResult> {
  const template = await getTemplateById(templateId, organizationId)
  const month = new Date(dueMonthRaw)

  const assignments = await prisma.recurringTaskAssignment.findMany({
    where: { id: { in: assignmentIds }, templateId },
    include: { client: { select: { id: true, name: true, estado: true, ibgeCityCode: true } } },
  })
  const foundIds = new Set(assignments.map((a) => a.id))

  const result: BulkRegenerationResult = { regenerated: 0, failed: [] }
  const renewed = new Set<string>()

  for (const requestedId of assignmentIds) {
    if (!foundIds.has(requestedId)) {
      result.failed.push({ clientName: '(cliente não encontrado)', errorMessage: 'Cliente não encontrado ou não vinculado a este template' })
    }
  }

  for (const assignment of assignments) {
    const periods = occurrencesInMonth(month, rulesForClient(template, assignment.client)).map((o) => o.duePeriod)
    const logs = await prisma.recurringGenerationLog.findMany({
      where: { templateId, clientId: assignment.client.id, duePeriod: { in: periods }, status: 'SUCCESS', taskId: { not: null } },
      orderBy: { duePeriod: 'asc' },
      select: { taskId: true },
    })
    if (logs.length === 0) result.failed.push({ clientName: assignment.client.name, errorMessage: 'Nenhuma tarefa gerada pra essa competência' })
    for (const { taskId } of logs) {
      if (!taskId) continue
      try {
        await replaceTask(taskId, organizationId, actor)
        result.regenerated++
        renewed.add(assignment.client.id)
      } catch (err) {
        if (!(err instanceof AppError)) logger.error({ error: err instanceof Error ? err.name : 'unknown', organizationId, taskId }, 'bulk regeneration item failed')
        result.failed.push({ clientName: assignment.client.name, errorMessage: err instanceof AppError ? err.message : UNEXPECTED_FAILURE })
      }
    }
  }

  await noticeClients(organizationId, renewed)
  return result
}
