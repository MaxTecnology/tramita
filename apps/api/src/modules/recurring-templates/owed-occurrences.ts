import type { GenerationStatus, Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { rulesForClient } from './recurrence-location'
import { occurrencesInMonth, type Occurrence } from './occurrences'
import { knownOccurrences } from './known-occurrences'

// What active recurrences × active clients owe in some due months, and what is already known about each one.
// Daily check, rule preview, "what is missing" and batches read it from here, so the numbers always agree.

const TEMPLATE = { include: { dueRules: true } } satisfies Prisma.RecurringTaskTemplateDefaultArgs
export type OwingTemplate = Prisma.RecurringTaskTemplateGetPayload<typeof TEMPLATE>

export interface OccurrenceState {
  template: OwingTemplate
  client: { id: string; name: string; codigo: string | null }
  startMonth: Date
  occurrence: Occurrence
  // null: never created, skipped nor failed
  status: GenerationStatus | null
  taskId: string | null
}

export async function occurrenceStates(
  organizationId: string,
  monthsOf: (template: OwingTemplate) => Date[],
  filter: { templateIds?: string[]; clientIds?: string[] } = {},
  // Rules not saved yet, to see what they would do
  as: (template: OwingTemplate) => OwingTemplate = (t) => t,
): Promise<OccurrenceState[]> {
  const templates = await prisma.recurringTaskTemplate.findMany({
    where: { organizationId, isActive: true, ...(filter.templateIds && { id: { in: filter.templateIds } }) },
    include: {
      ...TEMPLATE.include,
      assignments: {
        where: { isActive: true, client: { organizationId, isActive: true }, ...(filter.clientIds && { clientId: { in: filter.clientIds } }) },
        select: { startMonth: true, client: { select: { id: true, name: true, codigo: true, estado: true, ibgeCityCode: true } } },
      },
    },
    orderBy: { title: 'asc' },
  })

  const found = templates.flatMap(({ assignments, ...stored }) => {
    const template = as(stored)
    const months = monthsOf(stored)
    return assignments.flatMap(({ client, startMonth }) => {
      const rules = rulesForClient(template, client)
      return months.flatMap((month) => occurrencesInMonth(month, rules)).map((occurrence) => ({ template, client, startMonth, occurrence }))
    })
  })

  // One read for the whole office, not one per occurrence
  const wanted = (f: (typeof found)[number]) => ({ templateId: f.template.id, clientId: f.client.id, occurrence: f.occurrence })
  const known = await knownOccurrences(prisma, found.map(wanted))
  return found.map((f) => ({ ...f, ...known(wanted(f)) }))
}

// Created on its own by the daily check: inside the control of the link, never created or failed before
export const isOwed = (s: OccurrenceState): boolean =>
  s.occurrence.dueMonth >= s.startMonth && (s.status === null || s.status === 'FAILED')
