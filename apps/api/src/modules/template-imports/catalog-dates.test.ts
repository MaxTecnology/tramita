import { describe, it, expect } from 'vitest'
import type { NewTemplate } from '@/modules/recurring-templates/recurring-templates.service'
import { nextOccurrences } from './catalog-dates'

const TODAY = new Date(Date.UTC(2026, 11, 21)) // Monday 21/12/2026
const NONE = new Set<string>()

const base = (extra: Partial<NewTemplate> = {}): NewTemplate => ({
  departmentId: 'd', title: 'Folha', periodicity: 'MONTHLY', priority: 'MEDIUM',
  dueDayOfPeriod: 15, dueBusinessDayRoll: 'NONE', dueMonthAnchor: 1, competenceMonthOffset: 1,
  targetOffsetDays: 0, targetBusinessDayRoll: 'NONE', extraLeadMonths: 0,
  autoCompleteOnAllActivitiesDone: false, notifyViaWhatsapp: true, notifyViaEmail: false, visibleToClient: true, isActive: true,
  documentRequests: [], documentDeliveries: [], dueScope: 'FEDERAL', onlyListedLocations: false, dueRules: [],
  ...extra,
})

describe('nextOccurrences', () => {
  it('monthly: the next due date; its month is already open, so it is created today', () => {
    expect(nextOccurrences(base(), TODAY, 20, NONE, new Map())).toEqual([{
      place: null, noTask: false, dueDate: '2027-01-15', competence: '2026-12', createdOn: '2026-12-21', target: null, bornLate: false,
    }])
    expect(nextOccurrences(base({ dueDayOfPeriod: 28 }), TODAY, 20, NONE, new Map())[0]).toMatchObject({ dueDate: '2026-12-28' })
  })

  it('created on the office day of the month before; extra lead brings it forward', () => {
    expect(nextOccurrences(base(), TODAY, 28, NONE, new Map())[0]).toMatchObject({ dueDate: '2027-01-15', createdOn: '2026-12-28' })
    const annual = (extraLeadMonths: number) => nextOccurrences(base({ periodicity: 'ANNUAL', dueMonthAnchor: 6, extraLeadMonths }), TODAY, 5, NONE, new Map())[0]
    expect(annual(0)).toMatchObject({ dueDate: '2027-06-15', createdOn: '2027-05-05' })
    expect(annual(3)).toMatchObject({ dueDate: '2027-06-15', createdOn: '2027-02-05' })
  })

  it('an annual one due earlier this month comes next year', () => {
    expect(nextOccurrences(base({ periodicity: 'ANNUAL', dueMonthAnchor: 12 }), TODAY, 20, NONE, new Map())[0]).toMatchObject({ dueDate: '2027-12-15' })
  })

  it('quarterly and annual land on their months', () => {
    expect(nextOccurrences(base({ periodicity: 'QUARTERLY', dueMonthAnchor: 2 }), TODAY, 20, NONE, new Map())[0])
      .toMatchObject({ dueDate: '2027-02-15', competence: '2027-01', createdOn: '2027-01-20' })
    expect(nextOccurrences(base({ periodicity: 'ANNUAL', dueMonthAnchor: 4 }), TODAY, 20, NONE, new Map())[0])
      .toMatchObject({ dueDate: '2027-04-15', competence: '2027-03', createdOn: '2027-03-20' })
  })

  it('weekly: the current week, competence is its Monday', () => {
    expect(nextOccurrences(base({ periodicity: 'WEEKLY', dueDayOfPeriod: 3 }), TODAY, 20, NONE, new Map())[0])
      .toMatchObject({ dueDate: '2026-12-23', competence: '2026-12-21' })
  })

  it('state rules: one entry per state and one for the other places', () => {
    const input = base({ dueScope: 'STATE', dueRules: [
      { uf: 'SP', dueDayOfPeriod: 10, dueBusinessDayRoll: 'NONE' }, { uf: 'RJ', dueDayOfPeriod: 20, dueBusinessDayRoll: 'NONE' },
    ] })
    expect(nextOccurrences(input, TODAY, 20, NONE, new Map()).map((o) => [o.place, o.noTask ? null : o.dueDate])).toEqual([
      ['SP', '2027-01-10'], ['RJ', '2027-01-20'], ['demais locais', '2027-01-15'],
    ])
  })

  it('a city rule shows the city name; only listed places means no task elsewhere', () => {
    const input = base({ dueScope: 'CITY', onlyListedLocations: true, dueRules: [{ ibgeCityCode: 3509502, dueDayOfPeriod: 5, dueBusinessDayRoll: 'NONE' }] })
    expect(nextOccurrences(input, TODAY, 20, NONE, new Map([[3509502, 'Campinas/SP']]))).toEqual([
      expect.objectContaining({ place: 'Campinas/SP', dueDate: '2027-01-05' }),
      { place: 'demais locais', noTask: true },
    ])
  })

  it('an office holiday on the due date with "Adiar" moves it', () => {
    const input = base({ dueBusinessDayRoll: 'FORWARD' })
    expect(nextOccurrences(input, TODAY, 20, new Set(['2027-01-15']), new Map())[0]).toMatchObject({ dueDate: '2027-01-18' })
  })

  it('the internal target shows only when it differs from the due date', () => {
    expect(nextOccurrences(base({ targetOffsetDays: -2 }), TODAY, 20, NONE, new Map())[0]).toMatchObject({ target: '2027-01-13' })
  })

  it('a target with no offset still shows when its own roll moves it (due kept on Saturday, target postponed)', () => {
    const input = base({ dueDayOfPeriod: 16, dueBusinessDayRoll: 'NONE', targetBusinessDayRoll: 'FORWARD' })
    expect(nextOccurrences(input, TODAY, 20, NONE, new Map())[0]).toMatchObject({ dueDate: '2027-01-16', target: '2027-01-18' })
    expect(nextOccurrences(base({ dueDayOfPeriod: 16 }), TODAY, 20, NONE, new Map())[0]).toMatchObject({ target: null })
  })
})
