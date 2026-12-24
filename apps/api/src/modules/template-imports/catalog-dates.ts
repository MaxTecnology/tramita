import type { HolidaySet } from '@/lib/business-days'
import type { NewTemplate } from '@/modules/recurring-templates/recurring-templates.service'
import { resolveDueRule, type ClientLocation } from '@/modules/recurring-templates/recurrence-location'
import { addMonths, monthStart, occurrencesInMonth } from '@/modules/recurring-templates/occurrences'
import { computeDueDate, computeDueDateFromMonth, computeTargetDate, type RecurrenceDateRules } from '@/modules/recurring-templates/recurrence-dates'

// What the preview shows for each task of the spreadsheet: its next due date and the day it would be created, by
// the office rule, for a client linked today. Same occurrences and date functions as the real generation.

export type NextOccurrence =
  | { place: string | null; noTask: false; dueDate: string; competence: string; createdOn: string; target: string | null; bornLate: boolean }
  | { place: 'demais locais'; noTask: true }

const OTHER_PLACES = 'demais locais'
const day = (d: Date) => d.toISOString().slice(0, 10)
const month = (d: Date) => d.toISOString().slice(0, 7)

type Rules = RecurrenceDateRules & { extraLeadMonths: number }

function occurrence(rules: Rules, today: Date, officeDay: number, holidays: HolidaySet, place: string | null): NextOccurrence[] {
  const weekly = rules.periodicity === 'WEEKLY'
  // An annual one that has just passed is 12 months ahead
  for (let ahead = 0; ahead <= 12; ahead++) {
    for (const { periodStart, dueMonth, competence } of occurrencesInMonth(addMonths(monthStart(today), ahead), rules)) {
      const due = weekly ? computeDueDate(periodStart, rules, holidays) : computeDueDateFromMonth(periodStart, rules, holidays)
      if (due < today) continue
      const opens = addMonths(dueMonth, -1 - rules.extraLeadMonths)
      const opensOn = new Date(Date.UTC(opens.getUTCFullYear(), opens.getUTCMonth(), officeDay))
      // The target generation stores, shown only when it is not the due date itself
      const target = day(computeTargetDate(due, rules, holidays))
      return [{
        place, noTask: false, dueDate: day(due), competence: weekly ? day(competence) : month(competence),
        createdOn: day(opensOn < today ? today : opensOn), // a month already open: created now
        target: target === day(due) ? null : target,
        bornLate: false,
      }]
    }
  }
  return []
}

export function nextOccurrences(input: NewTemplate, today: Date, officeDay: number, holidays: HolidaySet, placeNames: Map<number, string>): NextOccurrence[] {
  const scope = input.dueScope ?? 'FEDERAL'
  const rules = input.dueRules ?? []
  const base: Rules = { ...input, extraLeadMonths: input.extraLeadMonths ?? 0 }
  if (scope === 'FEDERAL') return occurrence(base, today, officeDay, holidays, null)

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
      out.push(...occurrence({ ...base, dueDayOfPeriod: placed.dueDayOfPeriod, dueBusinessDayRoll: placed.dueBusinessDayRoll }, today, officeDay, holidays, place))
    }
  }
  if (template.onlyListedLocations) out.push({ place: OTHER_PLACES, noTask: true })
  else out.push(...occurrence(base, today, officeDay, holidays, OTHER_PLACES))
  return out
}
