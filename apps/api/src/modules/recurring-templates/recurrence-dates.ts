export type Periodicity = 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'ANNUAL'
export type BusinessDayRoll = 'NONE' | 'FORWARD' | 'BACKWARD'

export interface RecurrenceDateRules {
  periodicity: Periodicity
  dueDayOfPeriod: number
  dueBusinessDayRoll: BusinessDayRoll
  dueMonthAnchor: number
  competenceMonthOffset: number
  targetOffsetDays: number
  targetBusinessDayRoll: BusinessDayRoll
}

import { isBusinessDay, type HolidaySet } from '@/lib/business-days'

const NO_HOLIDAYS: HolidaySet = new Set()

// Rolls past weekends and holidays (the single business-day calendar of lib/business-days)
function rollToBusinessDay(date: Date, direction: BusinessDayRoll, holidays: HolidaySet = NO_HOLIDAYS): Date {
  if (direction === 'NONE') return date
  const step = direction === 'FORWARD' ? 1 : -1
  const result = new Date(date)
  while (!isBusinessDay(result, holidays)) {
    result.setUTCDate(result.getUTCDate() + step)
  }
  return result
}

function clampDayOfMonth(year: number, monthIndex: number, day: number): number {
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate()
  return Math.min(day, daysInMonth)
}

function addMonthsUTC(date: Date, months: number): Date {
  const result = new Date(date)
  result.setUTCMonth(result.getUTCMonth() + months)
  return result
}

function addDaysUTC(date: Date, days: number): Date {
  const result = new Date(date)
  result.setUTCDate(result.getUTCDate() + days)
  return result
}

/**
 * Vencimento pra periodicidade WEEKLY — a única que ainda usa "competência" como entrada
 * primária (a competência É a segunda-feira da semana, não existe ambiguidade com vencimento
 * nesse caso, por isso essa periodicidade ficou fora do redesenho vencimento-como-âncora).
 */
export function computeDueDate(competence: Date, rules: RecurrenceDateRules, holidays: HolidaySet = NO_HOLIDAYS): Date {
  const due = addDaysUTC(competence, rules.dueDayOfPeriod - 1)
  return rollToBusinessDay(due, rules.dueBusinessDayRoll, holidays)
}

/**
 * Vencimento a partir do mês-alvo já decidido — usada por MONTHLY/QUARTERLY/ANNUAL, onde
 * vencimento é a âncora (não mais derivado de uma "competência" abstrata).
 */
export function computeDueDateFromMonth(dueMonthStart: Date, rules: RecurrenceDateRules, holidays: HolidaySet = NO_HOLIDAYS): Date {
  if (rules.periodicity === 'WEEKLY') {
    throw new Error('computeDueDateFromMonth não serve pra WEEKLY — use computeDueDate')
  }
  const year = dueMonthStart.getUTCFullYear()
  const month = dueMonthStart.getUTCMonth()
  const day = clampDayOfMonth(year, month, rules.dueDayOfPeriod)
  const due = new Date(Date.UTC(year, month, day))
  return rollToBusinessDay(due, rules.dueBusinessDayRoll, holidays)
}

/** Competência derivada do mês de vencimento — sempre `competenceMonthOffset` meses antes. */
export function computeCompetenceFromDueMonth(dueMonthStart: Date, rules: RecurrenceDateRules): Date {
  if (rules.periodicity === 'WEEKLY') {
    throw new Error('computeCompetenceFromDueMonth não serve pra WEEKLY — dueMonth já É a competência nesse caso')
  }
  return addMonthsUTC(dueMonthStart, -rules.competenceMonthOffset)
}

/**
 * Inverso de computeCompetenceFromDueMonth — dado uma competência já conhecida (ex: de um
 * log de geração que falhou), devolve o mês de vencimento que a gerou. Pra WEEKLY, dueMonth
 * É a própria competência. Usado pelo
 * retry de falhas: regenerar com a MESMA competência que falhou, não com um valor arbitrário.
 */
export function computeDueMonthFromCompetence(
  competence: Date,
  rules: Pick<RecurrenceDateRules, 'periodicity' | 'competenceMonthOffset'>,
): Date {
  if (rules.periodicity === 'WEEKLY') return competence
  return addMonthsUTC(competence, rules.competenceMonthOffset)
}

export function computeTargetDate(dueDate: Date, rules: RecurrenceDateRules, holidays: HolidaySet = NO_HOLIDAYS): Date {
  const target = addDaysUTC(dueDate, rules.targetOffsetDays)
  return rollToBusinessDay(target, rules.targetBusinessDayRoll, holidays)
}
