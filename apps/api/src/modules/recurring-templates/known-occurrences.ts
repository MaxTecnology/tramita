import type { GenerationStatus, Prisma } from '@prisma/client'
import type { Occurrence } from './occurrences'

// What the records already say about an occurrence. A month answered while the recurrence was weekly stays
// answered when it becomes monthly (and the reverse), so a change of periodicity never creates on top.

type Db = Prisma.TransactionClient
export interface Wanted { templateId: string; clientId: string; occurrence: Occurrence }
export interface Known { status: GenerationStatus | null; taskId: string | null }

// At least: some months have five
const WEEKS_OF_A_MONTH = 4

const isWeek = (duePeriod: string): boolean => duePeriod.includes('W')

// Records of the other kind (weeks for a month, the month for a week)
export const ofAnotherPeriodicity = (duePeriod: string): Prisma.RecurringGenerationLogWhereInput =>
  isWeek(duePeriod) ? { NOT: { duePeriod: { contains: 'W' } } } : { duePeriod: { contains: 'W' } }

// The templates in `wanted` are already of the office
export async function knownOccurrences(db: Db, wanted: Wanted[]): Promise<(w: Wanted) => Known> {
  const logs = wanted.length === 0 ? [] : await db.recurringGenerationLog.findMany({
    where: {
      templateId: { in: [...new Set(wanted.map((w) => w.templateId))] },
      clientId: { in: [...new Set(wanted.map((w) => w.clientId))] },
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
  // Seen from the other kind: the month of a week, or the weeks of a month
  const months = new Map<string, Known>()
  const weeks = new Map<string, Known[]>()
  for (const l of logs) {
    if (!l.duePeriod) continue
    own.set(`${l.templateId}|${l.clientId}|${l.duePeriod}`, l)
    if (!l.dueMonth || l.status === 'FAILED') continue
    const key = `${l.templateId}|${l.clientId}|${l.dueMonth.getTime()}`
    if (isWeek(l.duePeriod)) weeks.set(key, [...(weeks.get(key) ?? []), l])
    else months.set(key, l)
  }
  // One task answers for the whole month; skipping some weeks does not skip it
  const byWeeks = (found: Known[] = []) => found.find((w) => w.status === 'SUCCESS') ?? (found.length >= WEEKS_OF_A_MONTH ? found[0] : undefined)
  return ({ templateId, clientId, occurrence: o }) => {
    const mine = own.get(`${templateId}|${clientId}|${o.duePeriod}`)
    const key = `${templateId}|${clientId}|${o.dueMonth.getTime()}`
    const other = isWeek(o.duePeriod) ? months.get(key) : byWeeks(weeks.get(key))
    const { status, taskId } = (other?.status === 'SUCCESS' && mine?.status !== 'SUCCESS' ? other : mine ?? other) ?? { status: null, taskId: null }
    return { status, taskId }
  }
}

// The month got its answer under the periodicity of now: a failure of the old one has nothing left to solve
export async function settleOldFailures(db: Db, answered: Wanted[]): Promise<void> {
  // One delete per template, month and kind: skipping may answer for thousands of clients at once
  const groups = new Map<string, Wanted[]>()
  for (const w of answered) {
    const key = `${w.templateId}|${w.occurrence.dueMonth.getTime()}|${isWeek(w.occurrence.duePeriod)}`
    const group = groups.get(key)
    if (group) group.push(w)
    else groups.set(key, [w])
  }
  for (const group of groups.values()) {
    const { templateId, occurrence } = group[0]
    await db.recurringGenerationLog.deleteMany({
      where: { templateId, clientId: { in: [...new Set(group.map((w) => w.clientId))] }, status: 'FAILED', dueMonth: occurrence.dueMonth, ...ofAnotherPeriodicity(occurrence.duePeriod) },
    })
  }
}

// Two runs for the same client and recurrence, one by week and one by month, have different unique keys: the
// second waits here and then sees what the first created. Held until the transaction ends
export async function lockOccurrences(tx: Db, templateId: string, clientId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`recurring-occurrence:${templateId}|${clientId}`}::text))`
}
