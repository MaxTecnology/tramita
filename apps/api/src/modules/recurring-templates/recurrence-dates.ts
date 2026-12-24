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

function startOfMonthUTC(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1))
}

/** Segunda-feira da semana ISO em que `date` cai (ou a própria data, se já for segunda). */
function mondayOfWeek(date: Date): Date {
  const isoDay = date.getUTCDay() === 0 ? 7 : date.getUTCDay() // 1=segunda..7=domingo
  return addDaysUTC(date, 1 - isoDay)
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
 * É a própria competência (mesma convenção usada em generateTaskForAssignment). Usado pelo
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

/**
 * Início do período de competência corrente (não o próximo) — usado só pela
 * geração manual, que não espera o gatilho `generationDayOfPeriod` bater; o
 * operador escolhe rodar na hora, pro período que está valendo hoje.
 */
export function computeCurrentPeriodStart(today: Date, periodicity: Periodicity): Date {
  switch (periodicity) {
    case 'MONTHLY':
      return startOfMonthUTC(today)
    case 'WEEKLY':
      return mondayOfWeek(today)
    case 'QUARTERLY': {
      const quarterStartMonth = Math.floor(today.getUTCMonth() / 3) * 3
      return new Date(Date.UTC(today.getUTCFullYear(), quarterStartMonth, 1))
    }
    case 'ANNUAL':
      return new Date(Date.UTC(today.getUTCFullYear(), 0, 1))
  }
}

/**
 * Dado um instante arbitrário (não necessariamente "hoje"), retorna o início canônico do
 * período (semana/mês/trimestre/ano) em que ele cai. Usado pra canonicalizar um override
 * arbitrário vindo da API (geração manual/lote) pra bater com a chave de idempotência que
 * o cron geraria pro mesmo período real.
 */
export function normalizeToPeriodStart(date: Date, periodicity: Periodicity): Date {
  return computeCurrentPeriodStart(date, periodicity)
}

/** Next due month of the template, `monthsAhead` from today or the first after it in the months it is due. */
export function computeNextDueMonth(today: Date, rules: Pick<RecurrenceDateRules, 'periodicity' | 'dueMonthAnchor'>, monthsAhead = 1): Date {
  if (rules.periodicity === 'WEEKLY') return computeCurrentPeriodStart(today, rules.periodicity)

  let candidate = addMonthsUTC(startOfMonthUTC(today), monthsAhead)
  if (rules.periodicity === 'MONTHLY') return candidate

  const matchesAnchor = (d: Date): boolean =>
    rules.periodicity === 'QUARTERLY'
      ? d.getUTCMonth() % 3 === (rules.dueMonthAnchor - 1) % 3
      : d.getUTCMonth() === rules.dueMonthAnchor - 1

  while (!matchesAnchor(candidate)) {
    candidate = addMonthsUTC(candidate, 1)
  }
  return candidate
}
