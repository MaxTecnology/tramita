import { describe, it, expect } from 'vitest'
import { nationalHolidays } from '@/lib/business-days'
import {
  computeDueDate,
  computeDueDateFromMonth,
  computeCompetenceFromDueMonth,
  computeDueMonthFromCompetence,
  computeTargetDate,
  type RecurrenceDateRules,
} from './recurrence-dates'

const monthlyRules: RecurrenceDateRules = {
  periodicity: 'MONTHLY',
  competenceMonthOffset: 1,
  dueDayOfPeriod: 15,
  dueMonthAnchor: 1,
  dueBusinessDayRoll: 'NONE',
  targetOffsetDays: -2,
  targetBusinessDayRoll: 'NONE',
}

describe('computeDueDateFromMonth', () => {
  it('mensal: mês de vencimento março, dia 15', () => {
    const dueMonth = new Date(Date.UTC(2026, 2, 1))
    const due = computeDueDateFromMonth(dueMonth, monthlyRules)
    expect(due.toISOString().slice(0, 10)).toBe('2026-03-15')
  })

  it('trimestral: mês de vencimento março, dia 10', () => {
    const rules: RecurrenceDateRules = { ...monthlyRules, periodicity: 'QUARTERLY', dueDayOfPeriod: 10 }
    const dueMonth = new Date(Date.UTC(2026, 2, 1))
    const due = computeDueDateFromMonth(dueMonth, rules)
    expect(due.toISOString().slice(0, 10)).toBe('2026-03-10')
  })

  it('ajusta pro próximo dia útil quando dueBusinessDayRoll=FORWARD e a data cai num sábado', () => {
    const rules: RecurrenceDateRules = { ...monthlyRules, dueDayOfPeriod: 14, dueBusinessDayRoll: 'FORWARD' }
    const dueMonth = new Date(Date.UTC(2026, 2, 1)) // 14 de março de 2026 é sábado
    const due = computeDueDateFromMonth(dueMonth, rules)
    expect(due.getUTCDay()).not.toBe(0)
    expect(due.getUTCDay()).not.toBe(6)
    expect(due.toISOString().slice(0, 10)).toBe('2026-03-16')
  })

  it('antecipa pro dia útil anterior quando dueBusinessDayRoll=BACKWARD e a data cai num domingo', () => {
    const rules: RecurrenceDateRules = { ...monthlyRules, dueDayOfPeriod: 20, dueBusinessDayRoll: 'BACKWARD' }
    const dueMonth = new Date(Date.UTC(2026, 8, 1)) // setembro/2026 — dia 20 é domingo
    const due = computeDueDateFromMonth(dueMonth, rules)
    expect(due.toISOString().slice(0, 10)).toBe('2026-09-18')
  })

  it('ajusta o dia pro último dia do mês quando dueDayOfPeriod excede os dias do mês', () => {
    const rules: RecurrenceDateRules = { ...monthlyRules, dueDayOfPeriod: 31 }
    const dueMonth = new Date(Date.UTC(2026, 3, 1)) // abril, 30 dias
    const due = computeDueDateFromMonth(dueMonth, rules)
    expect(due.toISOString().slice(0, 10)).toBe('2026-04-30')
  })

  it('lança erro se chamada com periodicidade WEEKLY', () => {
    const rules: RecurrenceDateRules = { ...monthlyRules, periodicity: 'WEEKLY' }
    expect(() => computeDueDateFromMonth(new Date(Date.UTC(2026, 2, 1)), rules)).toThrow()
  })
})

describe('computeCompetenceFromDueMonth', () => {
  it('competência = mês de vencimento - competenceMonthOffset', () => {
    const dueMonth = new Date(Date.UTC(2026, 9, 1)) // outubro
    const competence = computeCompetenceFromDueMonth(dueMonth, { ...monthlyRules, competenceMonthOffset: 1 })
    expect(competence.toISOString().slice(0, 10)).toBe('2026-09-01')
  })

  it('competenceMonthOffset=0: competência igual ao mês de vencimento', () => {
    const dueMonth = new Date(Date.UTC(2026, 9, 1))
    const competence = computeCompetenceFromDueMonth(dueMonth, { ...monthlyRules, competenceMonthOffset: 0 })
    expect(competence.toISOString().slice(0, 10)).toBe('2026-10-01')
  })

  it('lança erro se chamada com periodicidade WEEKLY', () => {
    const rules: RecurrenceDateRules = { ...monthlyRules, periodicity: 'WEEKLY' }
    expect(() => computeCompetenceFromDueMonth(new Date(Date.UTC(2026, 9, 1)), rules)).toThrow()
  })
})

describe('computeDueMonthFromCompetence', () => {
  it('inverte computeCompetenceFromDueMonth: competência + competenceMonthOffset meses = mês de vencimento', () => {
    const competence = new Date(Date.UTC(2026, 8, 1)) // setembro
    const dueMonth = computeDueMonthFromCompetence(competence, { ...monthlyRules, competenceMonthOffset: 1 })
    expect(dueMonth.toISOString().slice(0, 10)).toBe('2026-10-01')
  })

  it('WEEKLY: dueMonth é a própria competência', () => {
    const competence = new Date(Date.UTC(2026, 1, 2)) // segunda-feira
    const dueMonth = computeDueMonthFromCompetence(competence, { periodicity: 'WEEKLY', competenceMonthOffset: 1 })
    expect(dueMonth.toISOString().slice(0, 10)).toBe('2026-02-02')
  })
})

describe('computeTargetDate', () => {
  it('meta = vencimento + targetOffsetDays (negativo = antes)', () => {
    const due = new Date(Date.UTC(2026, 2, 15))
    const target = computeTargetDate(due, monthlyRules)
    expect(target.toISOString().slice(0, 10)).toBe('2026-03-13')
  })

  it('ajusta a meta pro próximo dia útil independente do ajuste do vencimento', () => {
    const rules: RecurrenceDateRules = { ...monthlyRules, targetOffsetDays: -1, targetBusinessDayRoll: 'FORWARD' }
    const due = new Date(Date.UTC(2026, 2, 16)) // segunda -> meta cai domingo 15
    const target = computeTargetDate(due, rules)
    expect(target.toISOString().slice(0, 10)).toBe('2026-03-16')
  })
})

describe('computeDueDate (só WEEKLY)', () => {
  it('semanal: competência é a segunda-feira da semana; dueDayOfPeriod=5 (sexta) cai na mesma semana', () => {
    const rules: RecurrenceDateRules = { ...monthlyRules, periodicity: 'WEEKLY', dueDayOfPeriod: 5 }
    const competence = new Date(Date.UTC(2026, 1, 2)) // segunda-feira
    const due = computeDueDate(competence, rules)
    expect(due.toISOString().slice(0, 10)).toBe('2026-02-06')
  })
})

describe('rolagem com feriados (calendário único de dias úteis)', () => {
  const holidays = new Set(nationalHolidays(2026))
  it('a due date on a national holiday rolls forward past it and the weekend', () => {
    const rules: RecurrenceDateRules = { ...monthlyRules, dueDayOfPeriod: 20, dueBusinessDayRoll: 'FORWARD' }
    expect(computeDueDateFromMonth(new Date(Date.UTC(2026, 10, 1)), rules, holidays).toISOString().slice(0, 10)).toBe('2026-11-23')
    expect(computeDueDateFromMonth(new Date(Date.UTC(2026, 10, 1)), rules).toISOString().slice(0, 10)).toBe('2026-11-20')
  })
  it('the target date rolls back past a holiday', () => {
    const rules: RecurrenceDateRules = { ...monthlyRules, targetOffsetDays: -1, targetBusinessDayRoll: 'BACKWARD' }
    expect(computeTargetDate(new Date(Date.UTC(2026, 10, 3)), rules, holidays).toISOString().slice(0, 10)).toBe('2026-10-30')
  })
})
