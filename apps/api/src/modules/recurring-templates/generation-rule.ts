import { prisma } from '@/lib/prisma'
import { AppError } from '@/errors/AppError'
import { startOfTodayInBRT } from '@/lib/date-only'
import { recordAudit, toAuditActor } from '@/modules/audit/audit.service'
import { AUDITED_TX, resolveActorName, type Actor } from '@/modules/tasks/tasks.service'
import { visibleClientIds, type StaffScope } from '@/modules/staff-scope/staff-scope'
import { rulesForClient } from './recurrence-location'
import { addMonths, monthKey, occurrenceOfPeriod, openMonths } from './occurrences'
import { isOwed, occurrenceStates, type OwingTemplate } from './owed-occurrences'
import { settleOldFailures, type Wanted } from './known-occurrences'
import type { PreviewRuleBody, SkipOccurrencesBody } from './recurring-templates.schema'

// The office's one rule ("every day 20, create what is due next month"), what a change of it creates, and what
// stayed out of the automatic control.

const todayLabel = () => startOfTodayInBRT(new Date())

export async function getGenerationDay(organizationId: string): Promise<number> {
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { recurringGenerationDay: true } })
  return org.recurringGenerationDay
}

export async function setGenerationDay(organizationId: string, day: number, actor: Actor): Promise<{ day: number }> {
  const actorName = await resolveActorName(actor.id, actor.type)
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM organizations WHERE id = ${organizationId} FOR NO KEY UPDATE`
    const { recurringGenerationDay: before } = await tx.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { recurringGenerationDay: true } })
    if (before === day) return
    await tx.organization.update({ where: { id: organizationId }, data: { recurringGenerationDay: day } })
    await recordAudit(tx, toAuditActor(actor, actorName), {
      organizationId, action: 'recurring.rule_changed', entityType: 'organization', entityId: organizationId, clientId: null,
      summary: `${actorName} mudou o dia de gerar as tarefas recorrentes de ${before} para ${day}`,
      changes: { day: [before, day] },
    })
  }, AUDITED_TX)
  return { day }
}

export interface RulePreview {
  // Due months the change opens now, and how many tasks the next daily check creates because of it
  months: string[]
  tasks: number
  // A new periodicity starts here
  firstUnopenedMonth: string
}

export async function previewGenerationRule(organizationId: string, change: PreviewRuleBody, today: Date = todayLabel()): Promise<RulePreview> {
  const { templateId, day: newDay, ...rules } = change
  const day = await getGenerationDay(organizationId)
  const stored = templateId
    ? await prisma.recurringTaskTemplate.findFirst({ where: { id: templateId, organizationId }, select: { extraLeadMonths: true, periodicity: true } })
    : null
  if (templateId && !stored) throw new AppError(404, 'Recorrência não encontrada')

  const open = openMonths(today, day, stored?.extraLeadMonths ?? 0)
  const firstUnopened = addMonths(open[open.length - 1], 1)
  const newPeriodicity = !!stored && !!rules.periodicity && rules.periodicity !== stored.periodicity
  const changed = (t: OwingTemplate): OwingTemplate => ({ ...t, ...rules })

  const filter = templateId ? { templateIds: [templateId] } : {}
  const now = await occurrenceStates(organizationId, (t) => openMonths(today, day, t.extraLeadMonths), filter)
  const after = await occurrenceStates(organizationId, (t) => openMonths(today, newDay ?? day, changed(t).extraLeadMonths), filter, changed)

  const key = (s: (typeof now)[number]) => `${s.template.id}|${s.client.id}|${s.occurrence.duePeriod}`
  const already = new Set(now.filter(isOwed).map(key))
  const added = after.filter((s) => isOwed(s) && !already.has(key(s)) && (!newPeriodicity || s.occurrence.dueMonth >= firstUnopened))
  return {
    months: [...new Set(added.map((s) => monthKey(s.occurrence.dueMonth)))].sort(),
    tasks: added.length,
    firstUnopenedMonth: monthKey(firstUnopened),
  }
}

export interface MissingOccurrence {
  templateId: string
  templateTitle: string
  clientId: string
  clientName: string
  duePeriod: string
  dueMonth: string
}

// Open months before the start of the control, never created nor skipped: only a person decides about them.
// It is what the first deploy of this rule leaves behind, so nothing disappears in silence.
// A manager sees the clients served by their departments, as everywhere else.
export async function getMissingOccurrences(organizationId: string, today: Date = todayLabel(), scope: StaffScope = { kind: 'ALL' }): Promise<MissingOccurrence[]> {
  const day = await getGenerationDay(organizationId)
  const visible = await visibleClientIds(organizationId, scope)
  const states = await occurrenceStates(organizationId, (t) => openMonths(today, day, t.extraLeadMonths))
  return states
    .filter((s) => s.status === null && s.occurrence.dueMonth < s.startMonth && (!visible || visible.has(s.client.id)))
    .map((s) => ({
      templateId: s.template.id, templateTitle: s.template.title, clientId: s.client.id, clientName: s.client.name,
      duePeriod: s.occurrence.duePeriod, dueMonth: s.occurrence.dueMonth.toISOString(),
    }))
    .sort((a, b) => a.dueMonth.localeCompare(b.dueMonth) || a.templateTitle.localeCompare(b.templateTitle) || a.clientName.localeCompare(b.clientName))
}

// "Not this one": the daily check leaves it alone, and a person can still create it later
export async function skipOccurrences(organizationId: string, { templateId, items }: SkipOccurrencesBody, actor: Actor): Promise<{ skipped: number }> {
  const template = await prisma.recurringTaskTemplate.findFirst({ where: { id: templateId, organizationId }, include: { dueRules: true } })
  if (!template) throw new AppError(404, 'Recorrência não encontrada')
  const clients = new Map((await prisma.client.findMany({
    where: { id: { in: items.map((i) => i.clientId) }, organizationId }, select: { id: true, name: true, estado: true, ibgeCityCode: true },
  })).map((c) => [c.id, c]))
  // A failure is of this template, whatever it looks like now: client removed, periodicity changed
  const failed = new Set((await prisma.recurringGenerationLog.findMany({
    where: { templateId, status: 'FAILED', OR: items }, select: { clientId: true, duePeriod: true },
  })).map((l) => `${l.clientId}|${l.duePeriod}`))

  const today = todayLabel()
  const answered: Wanted[] = []
  const rows = items.filter((i) => !failed.has(`${i.clientId}|${i.duePeriod}`)).map(({ clientId, duePeriod }) => {
    const client = clients.get(clientId)
    if (!client) throw new AppError(404, 'Cliente não encontrado')
    const occurrence = occurrenceOfPeriod(duePeriod, rulesForClient(template, client))
    if (!occurrence) throw new AppError(400, 'A recorrência não vence nesse período')
    if (occurrence.dueMonth < addMonths(today, -12) || occurrence.dueMonth > addMonths(today, 12)) throw new AppError(400, 'Dispense vencimentos de até 12 meses atrás a 12 meses à frente')
    answered.push({ templateId, clientId, occurrence })
    return { templateId, clientId, duePeriod, dueMonth: occurrence.dueMonth, competence: occurrence.competence, status: 'SKIPPED' as const }
  })

  const actorName = await resolveActorName(actor.id, actor.type)
  return prisma.$transaction(async (tx) => {
    const failures = await tx.recurringGenerationLog.updateManyAndReturn({
      where: { templateId, status: 'FAILED', OR: items }, data: { status: 'SKIPPED', errorMessage: null, failureNotifiedAt: null }, select: { clientId: true, duePeriod: true },
    })
    // Before the new rows, in the order of the generation (claim): the other way round the two could deadlock
    await settleOldFailures(tx, answered)
    // Created meanwhile: the task that exists wins
    const created = await tx.recurringGenerationLog.createManyAndReturn({ data: rows, skipDuplicates: true, select: { clientId: true, duePeriod: true } })
    const done = [...failures, ...created]
    if (done.length > 0) {
      await recordAudit(tx, toAuditActor(actor, actorName), {
        organizationId, action: 'recurring.occurrence_skipped', entityType: 'recurring_template', entityId: templateId, clientId: null,
        summary: `${actorName} dispensou ${done.length} ${done.length === 1 ? 'geração' : 'gerações'} de "${template.title}"`,
        snapshot: { items: done },
      })
    }
    return { skipped: done.length }
  }, AUDITED_TX)
}
