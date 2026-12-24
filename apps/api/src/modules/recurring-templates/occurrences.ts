import { AppError } from '@/errors/AppError'
import { startOfTodayInBRT } from '@/lib/date-only'
import type { Periodicity } from './recurrence-dates'

// Which tasks a recurring template owes, by due month. Everything that generates (daily check, by hand,
// batches) asks here, so all of them agree on what an occurrence is.
//
// The due month is the one of the due date before the weekend/holiday roll: due on 31/01 and moved to 01/02
// is still January.

export interface OccurrenceRules {
  periodicity: Periodicity
  dueDayOfPeriod: number
  dueMonthAnchor: number
  competenceMonthOffset: number
}

export interface Occurrence {
  // Unique per template and client: due month ("2027-02") or ISO week ("2027-W05"). Text, because a month
  // and a week can start on the same date (01/02/2027 is a Monday)
  duePeriod: string
  // 1st of the due month, or the Monday of the week: what the due date is computed from
  periodStart: Date
  dueMonth: Date
  competence: Date
}

export const monthStart = (d: Date): Date => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1))
export const addMonths = (month: Date, n: number): Date => new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + n, 1))
const addDays = (d: Date, n: number): Date => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + n))

export const monthKey = (month: Date): string => month.toISOString().slice(0, 7)
export const parseMonth = (key: string): Date => new Date(`${key}-01T00:00:00.000Z`)

const MONTHS_AROUND = 12
export function assertMonthsInReach(months: string[], today: Date = startOfTodayInBRT(new Date())): void {
  const current = monthStart(today)
  if (months.map(parseMonth).some((m) => m < addMonths(current, -MONTHS_AROUND) || m > addMonths(current, MONTHS_AROUND))) {
    throw new AppError(400, 'Escolha meses de até 12 meses atrás a 12 meses à frente')
  }
}

// Monday of the week the date is in (1 = Monday … 7 = Sunday)
const mondayOf = (d: Date): Date => addDays(d, 1 - (d.getUTCDay() || 7))

function weekKey(monday: Date): string {
  // The ISO year of a week is the one its Thursday is in
  const year = addDays(monday, 3).getUTCFullYear()
  const firstMonday = mondayOf(new Date(Date.UTC(year, 0, 4)))
  const week = Math.round((monday.getTime() - firstMonday.getTime()) / (7 * 86_400_000)) + 1
  return `${year}-W${String(week).padStart(2, '0')}`
}

function matchesAnchor(month: Date, rules: OccurrenceRules): boolean {
  if (rules.periodicity === 'QUARTERLY') return month.getUTCMonth() % 3 === (rules.dueMonthAnchor - 1) % 3
  if (rules.periodicity === 'ANNUAL') return month.getUTCMonth() === rules.dueMonthAnchor - 1
  return true
}

function weekly(monday: Date, dueDayOfPeriod: number): Occurrence {
  return { duePeriod: weekKey(monday), periodStart: monday, dueMonth: monthStart(addDays(monday, dueDayOfPeriod - 1)), competence: monday }
}

export function occurrencesInMonth(month: Date, rules: OccurrenceRules): Occurrence[] {
  const start = monthStart(month)
  if (rules.periodicity !== 'WEEKLY') {
    if (!matchesAnchor(start, rules)) return []
    return [{ duePeriod: monthKey(start), periodStart: start, dueMonth: start, competence: addMonths(start, -rules.competenceMonthOffset) }]
  }
  const out: Occurrence[] = []
  const end = addMonths(start, 1)
  for (let monday = mondayOf(start); monday < end; monday = addDays(monday, 7)) {
    const occurrence = weekly(monday, rules.dueDayOfPeriod)
    if (occurrence.dueMonth.getTime() === start.getTime()) out.push(occurrence)
  }
  return out
}

// From the stored period back to the occurrence; null when the template, as it is now, has no such period
export function occurrenceOfPeriod(duePeriod: string, rules: OccurrenceRules): Occurrence | null {
  if (rules.periodicity !== 'WEEKLY') {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(duePeriod)) return null
    return occurrencesInMonth(parseMonth(duePeriod), rules)[0] ?? null
  }
  const match = /^(\d{4})-W(\d{2})$/.exec(duePeriod)
  if (!match) return null
  const monday = addDays(mondayOf(new Date(Date.UTC(Number(match[1]), 0, 4))), (Number(match[2]) - 1) * 7)
  const occurrence = weekly(monday, rules.dueDayOfPeriod)
  return occurrence.duePeriod === duePeriod ? occurrence : null
}

// The occurrence whose period contains this date: its month, or its week
export function occurrenceStarting(date: Date, rules: OccurrenceRules): Occurrence | null {
  return rules.periodicity === 'WEEKLY' ? weekly(mondayOf(date), rules.dueDayOfPeriod) : occurrencesInMonth(date, rules)[0] ?? null
}

// Due months open today: the current one, the next since the office day, and the extra ones of the template
export function openMonths(today: Date, generationDay: number, extraLeadMonths: number): Date[] {
  const current = monthStart(today)
  const ahead = (today.getUTCDate() >= generationDay ? 1 : 0) + extraLeadMonths
  return Array.from({ length: ahead + 1 }, (_, i) => addMonths(current, i))
}
