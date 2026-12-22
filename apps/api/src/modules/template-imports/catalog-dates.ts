import type { HolidaySet } from '@/lib/business-days'
import type { NewTemplate } from '@/modules/recurring-templates/recurring-templates.service'
import { resolveDueRule, type ClientLocation } from '@/modules/recurring-templates/recurrence-location'
import {
  computeCompetenceFromDueMonth, computeDueDate, computeDueDateFromMonth, computeNextDueMonth, computeTargetDate,
  type RecurrenceDateRules,
} from '@/modules/recurring-templates/recurrence-dates'

// What the preview shows for each task of the spreadsheet: the cycle "Gerar agora" would create today
// (computeNextDueMonth, the same call as generateManually), per place. Only the date functions of the
// real generation are used here.

export type NextOccurrence =
  | { place: string | null; noTask: false; dueDate: string; competence: string; createdOn: string; target: string | null; bornLate: boolean }
  | { place: 'demais locais'; noTask: true }

const OTHER_PLACES = 'demais locais'
const day = (d: Date) => d.toISOString().slice(0, 10)
const month = (d: Date) => d.toISOString().slice(0, 7)

// Generation day of the month that is `offset` months before `reference`'s month (clamped to its length)
function generationDate(reference: Date, offset: number, generationDay: number): Date {
  const y = reference.getUTCFullYear()
  const m = reference.getUTCMonth() - offset
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate()
  return new Date(Date.UTC(y, m, Math.min(generationDay, last)))
}

function occurrence(rules: RecurrenceDateRules, today: Date, holidays: HolidaySet, place: string | null): NextOccurrence {
  const period = computeNextDueMonth(today, rules)
  const weekly = rules.periodicity === 'WEEKLY'
  const due = weekly ? computeDueDate(period, rules, holidays) : computeDueDateFromMonth(period, rules, holidays)
  const competence = weekly ? day(period) : month(computeCompetenceFromDueMonth(period, rules))
  const createdOn = generationDate(period, rules.generationMonthOffset, rules.generationDayOfPeriod)
  // The target generation stores, shown only when it is not the due date itself
  const target = day(computeTargetDate(due, rules, holidays))
  return {
    place, noTask: false, dueDate: day(due), competence, createdOn: day(createdOn),
    target: target === day(due) ? null : target,
    bornLate: createdOn > due,
  }
}

export function nextOccurrences(input: NewTemplate, today: Date, holidays: HolidaySet, placeNames: Map<number, string>): NextOccurrence[] {
  const scope = input.dueScope ?? 'FEDERAL'
  const rules = input.dueRules ?? []
  const base: RecurrenceDateRules = input
  if (scope === 'FEDERAL') return [occurrence(base, today, holidays, null)]

  const template = {
    dueScope: scope, onlyListedLocations: input.onlyListedLocations ?? false,
    dueDayOfPeriod: input.dueDayOfPeriod, dueBusinessDayRoll: input.dueBusinessDayRoll,
    dueRules: rules.map((r) => ({ uf: r.uf ?? null, ibgeCityCode: r.ibgeCityCode ?? null, dueDayOfPeriod: r.dueDayOfPeriod, dueBusinessDayRoll: r.dueBusinessDayRoll })),
  }
  const out: NextOccurrence[] = []
  for (const rule of rules) {
    // A client of exactly that place: the same resolution the generation does for a real client
    const client: ClientLocation = { name: '', estado: rule.uf ?? null, ibgeCityCode: rule.ibgeCityCode ?? null }
    const placed = resolveDueRule(template, client)
    const place = rule.uf ?? placeNames.get(rule.ibgeCityCode ?? 0) ?? String(rule.ibgeCityCode)
    if (placed.ok) {
      out.push(occurrence({ ...base, dueDayOfPeriod: placed.dueDayOfPeriod, dueBusinessDayRoll: placed.dueBusinessDayRoll }, today, holidays, place))
    }
  }
  out.push(template.onlyListedLocations ? { place: OTHER_PLACES, noTask: true } : occurrence(base, today, holidays, OTHER_PLACES))
  return out
}
