import { describe, it, expect } from 'vitest'
import type { NewTemplate } from '@/modules/recurring-templates/recurring-templates.service'
import { computeDueDateFromMonth, computeNextDueMonth, type RecurrenceDateRules } from '@/modules/recurring-templates/recurrence-dates'
import { nextOccurrences } from './catalog-dates'

const TODAY = new Date(Date.UTC(2026, 11, 21)) // Monday 21/12/2026
const NONE = new Set<string>()
const day = (d: Date) => d.toISOString().slice(0, 10)

const base = (extra: Partial<NewTemplate> = {}): NewTemplate => ({
  departmentId: 'd', title: 'Folha', periodicity: 'MONTHLY', priority: 'MEDIUM',
  dueDayOfPeriod: 15, dueBusinessDayRoll: 'NONE', dueMonthAnchor: 1, competenceMonthOffset: 1,
  targetOffsetDays: 0, targetBusinessDayRoll: 'NONE', generationMonthOffset: 1, generationDayOfPeriod: 20,
  autoCompleteOnAllActivitiesDone: false, notifyViaWhatsapp: true, notifyViaEmail: false, visibleToClient: true, isActive: true,
  documentRequests: [], documentDeliveries: [], dueScope: 'FEDERAL', onlyListedLocations: false, dueRules: [],
  ...extra,
})

describe('nextOccurrences', () => {
  it('monthly: the cycle manual generation would create today', () => {
    const input = base()
    const rules: RecurrenceDateRules = input
    expect(nextOccurrences(input, TODAY, NONE, new Map())).toEqual([{
      place: null, noTask: false,
      dueDate: day(computeDueDateFromMonth(computeNextDueMonth(TODAY, rules), rules)),
      competence: '2026-12', createdOn: '2026-12-20', target: null, bornLate: false,
    }])
    expect(nextOccurrences(input, TODAY, NONE, new Map())[0]).toMatchObject({ dueDate: '2027-01-15' })
  })

  it('quarterly and annual land on their months', () => {
    expect(nextOccurrences(base({ periodicity: 'QUARTERLY', dueMonthAnchor: 2 }), TODAY, NONE, new Map())[0])
      .toMatchObject({ dueDate: '2027-02-15', competence: '2027-01', createdOn: '2027-01-20' })
    expect(nextOccurrences(base({ periodicity: 'ANNUAL', dueMonthAnchor: 4 }), TODAY, NONE, new Map())[0])
      .toMatchObject({ dueDate: '2027-04-15', competence: '2027-03', createdOn: '2027-03-20' })
  })

  it('weekly: the current week, competence is its Monday', () => {
    expect(nextOccurrences(base({ periodicity: 'WEEKLY', dueDayOfPeriod: 3 }), TODAY, NONE, new Map())[0])
      .toMatchObject({ dueDate: '2026-12-23', competence: '2026-12-21' })
  })

  it('state rules: one entry per state and one for the other places', () => {
    const input = base({ dueScope: 'STATE', dueRules: [
      { uf: 'SP', dueDayOfPeriod: 10, dueBusinessDayRoll: 'NONE' }, { uf: 'RJ', dueDayOfPeriod: 20, dueBusinessDayRoll: 'NONE' },
    ] })
    expect(nextOccurrences(input, TODAY, NONE, new Map()).map((o) => [o.place, o.noTask ? null : o.dueDate])).toEqual([
      ['SP', '2027-01-10'], ['RJ', '2027-01-20'], ['demais locais', '2027-01-15'],
    ])
  })

  it('a city rule shows the city name; only listed places means no task elsewhere', () => {
    const input = base({ dueScope: 'CITY', onlyListedLocations: true, dueRules: [{ ibgeCityCode: 3509502, dueDayOfPeriod: 5, dueBusinessDayRoll: 'NONE' }] })
    expect(nextOccurrences(input, TODAY, NONE, new Map([[3509502, 'Campinas/SP']]))).toEqual([
      expect.objectContaining({ place: 'Campinas/SP', dueDate: '2027-01-05' }),
      { place: 'demais locais', noTask: true },
    ])
  })

  it('an office holiday on the due date with "Adiar" moves it', () => {
    const input = base({ dueBusinessDayRoll: 'FORWARD' })
    expect(nextOccurrences(input, TODAY, new Set(['2027-01-15']), new Map())[0]).toMatchObject({ dueDate: '2027-01-18' })
  })

  it('created after its own due date is flagged', () => {
    const input = base({ generationMonthOffset: 0, generationDayOfPeriod: 25, dueDayOfPeriod: 10 })
    expect(nextOccurrences(input, TODAY, NONE, new Map())[0]).toMatchObject({ dueDate: '2026-12-10', createdOn: '2026-12-25', bornLate: true })
  })

  it('the internal target shows only when it differs from the due date', () => {
    expect(nextOccurrences(base({ targetOffsetDays: -2 }), TODAY, NONE, new Map())[0]).toMatchObject({ target: '2027-01-13' })
  })

  it('a target with no offset still shows when its own roll moves it (due kept on Saturday, target postponed)', () => {
    const input = base({ dueDayOfPeriod: 16, dueBusinessDayRoll: 'NONE', targetBusinessDayRoll: 'FORWARD' })
    expect(nextOccurrences(input, TODAY, NONE, new Map())[0]).toMatchObject({ dueDate: '2027-01-16', target: '2027-01-18' })
    expect(nextOccurrences(base({ dueDayOfPeriod: 16 }), TODAY, NONE, new Map())[0]).toMatchObject({ target: null })
  })
})
