import { describe, it, expect } from 'vitest'
import { occurrencesInMonth, occurrenceOfPeriod, openMonths, parseMonth, monthKey } from './occurrences'

const rules = {
  periodicity: 'MONTHLY' as const, dueDayOfPeriod: 10, dueMonthAnchor: 1, competenceMonthOffset: 1,
}
const day = (s: string) => new Date(`${s}T00:00:00.000Z`)
const months = (today: string, generationDay: number, extra = 0) => openMonths(day(today), generationDay, extra).map(monthKey)
const periods = (month: string, r: Parameters<typeof occurrencesInMonth>[1]) => occurrencesInMonth(parseMonth(month), r).map((o) => o.duePeriod)

describe('openMonths', () => {
  it('the next month opens on the office day', () => {
    expect(months('2027-01-19', 20)).toEqual(['2027-01'])
    expect(months('2027-01-20', 20)).toEqual(['2027-01', '2027-02'])
    expect(months('2026-12-31', 20)).toEqual(['2026-12', '2027-01'])
    expect(months('2027-02-28', 28)).toEqual(['2027-02', '2027-03'])
  })
  it('extra months ahead', () => {
    expect(months('2027-01-20', 20, 2)).toEqual(['2027-01', '2027-02', '2027-03', '2027-04'])
    expect(months('2027-01-19', 20, 2)).toEqual(['2027-01', '2027-02', '2027-03'])
  })
})

describe('occurrencesInMonth', () => {
  it('monthly: one, even when the day does not exist in the month', () => {
    const [o, ...rest] = occurrencesInMonth(parseMonth('2027-02'), { ...rules, dueDayOfPeriod: 31 })
    expect(rest).toEqual([])
    expect(o).toEqual({ duePeriod: '2027-02', periodStart: day('2027-02-01'), dueMonth: day('2027-02-01'), competence: day('2027-01-01') })
  })
  it('quarterly and annual: only in their months', () => {
    const quarterly = { ...rules, periodicity: 'QUARTERLY' as const, dueMonthAnchor: 2 }
    expect(['2027-01', '2027-02', '2027-03', '2027-05'].flatMap((m) => periods(m, quarterly))).toEqual(['2027-02', '2027-05'])
    const annual = { ...rules, periodicity: 'ANNUAL' as const, dueMonthAnchor: 5 }
    expect(['2027-04', '2027-05', '2027-06'].flatMap((m) => periods(m, annual))).toEqual(['2027-05'])
  })
  it('weekly: the week belongs to the month its due day falls in', () => {
    const friday = { ...rules, periodicity: 'WEEKLY' as const, dueDayOfPeriod: 5 }
    // Monday 29/03, due on Friday 02/04
    expect(periods('2027-03', friday)).not.toContain('2027-W13')
    const april = occurrencesInMonth(parseMonth('2027-04'), friday)
    expect(april[0]).toEqual({ duePeriod: '2027-W13', periodStart: day('2027-03-29'), dueMonth: day('2027-04-01'), competence: day('2027-03-29') })
  })
  it('weekly: every week of the year is in exactly one month, whatever the due day', () => {
    for (let dueDayOfPeriod = 1; dueDayOfPeriod <= 7; dueDayOfPeriod++) {
      const all: string[] = []
      for (let m = -1; m < 26; m++) all.push(...occurrencesInMonth(new Date(Date.UTC(2026, m, 1)), { ...rules, periodicity: 'WEEKLY', dueDayOfPeriod }).map((o) => o.duePeriod))
      expect(new Set(all).size).toBe(all.length)
      expect(all.filter((p) => p.startsWith('2027-W'))).toHaveLength(52)
    }
  })
  it('ISO year of the week, not the calendar one: 01/01/2027 is in 2026-W53', () => {
    expect(periods('2027-01', { ...rules, periodicity: 'WEEKLY', dueDayOfPeriod: 5 })[0]).toBe('2026-W53')
  })
  it('a month and a week that start on the same day have different periods', () => {
    expect(periods('2027-02', rules)).toEqual(['2027-02'])
    expect(periods('2027-02', { ...rules, periodicity: 'WEEKLY', dueDayOfPeriod: 1 })[0]).toBe('2027-W05')
  })
})

describe('occurrenceOfPeriod', () => {
  it('goes back from the stored period to the occurrence', () => {
    expect(occurrenceOfPeriod('2027-02', rules)).toEqual(occurrencesInMonth(parseMonth('2027-02'), rules)[0])
    const weekly = { ...rules, periodicity: 'WEEKLY' as const, dueDayOfPeriod: 5 }
    expect(occurrenceOfPeriod('2027-W13', weekly)).toEqual(occurrencesInMonth(parseMonth('2027-04'), weekly)[0])
    expect(occurrenceOfPeriod('2026-W53', weekly)?.periodStart).toEqual(day('2026-12-28'))
  })
  it('null when the template no longer has that period', () => {
    expect(occurrenceOfPeriod('2027-W13', rules)).toBeNull()
    expect(occurrenceOfPeriod('2027-02', { ...rules, periodicity: 'WEEKLY' })).toBeNull()
    expect(occurrenceOfPeriod('2027-02', { ...rules, periodicity: 'ANNUAL', dueMonthAnchor: 5 })).toBeNull()
    expect(occurrenceOfPeriod('2027-W60', { ...rules, periodicity: 'WEEKLY' })).toBeNull()
    expect(occurrenceOfPeriod('lixo', rules)).toBeNull()
  })
})
