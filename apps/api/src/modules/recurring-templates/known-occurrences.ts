import type { GenerationStatus, Prisma } from '@prisma/client'
import type { Occurrence } from './occurrences'

// What the records already say about an occurrence. A month answered while the recurrence was weekly stays
// answered when it becomes monthly (and the reverse), so a change of periodicity never creates on top.

type Db = Prisma.TransactionClient
export interface Wanted { templateId: string; clientId: string; occurrence: Occurrence }
export interface Known { status: GenerationStatus | null; taskId: string | null }

const isWeek = (duePeriod: string): boolean => duePeriod.includes('W')

// Records of the other kind (weeks for a month, the month for a week)
export const ofAnotherPeriodicity = (duePeriod: string): Prisma.RecurringGenerationLogWhereInput =>
  isWeek(duePeriod) ? { NOT: { duePeriod: { contains: 'W' } } } : { duePeriod: { contains: 'W' } }

// The templates in `wanted` are already of the office
export async function knownOccurrences(db: Db, wanted: Wanted[]): Promise<(w: Wanted) => Known> {
  const logs = wanted.length === 0 ? [] : await db.recurringGenerationLog.findMany({
    where: {
      templateId: { in: [...new Set(wanted.map((w) => w.templateId))] },
      duePeriod: { not: null },
      // By period too: the due day of a weekly one may have changed, and its stored month with it
      OR: [
        { duePeriod: { in: [...new Set(wanted.map((w) => w.occurrence.duePeriod))] } },
        { dueMonth: { in: [...new Set(wanted.map((w) => w.occurrence.dueMonth.getTime()))].map((t) => new Date(t)) } },
      ],
    },
    select: { templateId: true, clientId: true, duePeriod: true, dueMonth: true, status: true, taskId: true },
  })
  const own = new Map<string, Known>()
  const others = new Map<string, Known>()
  for (const l of logs) {
    if (!l.duePeriod) continue
    own.set(`${l.templateId}|${l.clientId}|${l.duePeriod}`, l)
    if (!l.dueMonth || l.status === 'FAILED') continue
    // Seen from the other kind, one task answers for the whole month
    const key = `${l.templateId}|${l.clientId}|${l.dueMonth.getTime()}|${isWeek(l.duePeriod) ? 'month' : 'week'}`
    if (others.get(key)?.status !== 'SUCCESS') others.set(key, l)
  }
  return ({ templateId, clientId, occurrence: o }) => {
    const mine = own.get(`${templateId}|${clientId}|${o.duePeriod}`)
    const other = others.get(`${templateId}|${clientId}|${o.dueMonth.getTime()}|${isWeek(o.duePeriod) ? 'week' : 'month'}`)
    const { status, taskId } = (other?.status === 'SUCCESS' && mine?.status !== 'SUCCESS' ? other : mine ?? other) ?? { status: null, taskId: null }
    return { status, taskId }
  }
}

// The month got its answer under the periodicity of now: a failure of the old one has nothing left to solve
export async function settleOldFailures(db: Db, templateId: string, clientId: string, occurrence: Occurrence): Promise<void> {
  await db.recurringGenerationLog.deleteMany({
    where: { templateId, clientId, status: 'FAILED', dueMonth: occurrence.dueMonth, ...ofAnotherPeriodicity(occurrence.duePeriod) },
  })
}
