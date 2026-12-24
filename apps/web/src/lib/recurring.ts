import type { RecurringTaskTemplate } from '@/types'

// Months of the recurring tasks, always as text ('2027-02'): no time zone involved

const NAMES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']

// "fevereiro de 2027"
export function monthLabel(month: string): string {
  const [year, m] = month.split('-').map(Number)
  return `${NAMES[m - 1]} de ${year}`
}

// "02/2027"; a week ('2027-W05') is "semana 5 de 2027"
export function periodLabel(period: string): string {
  const [year, rest] = period.split('-')
  return rest.startsWith('W') ? `semana ${Number(rest.slice(1))} de ${year}` : `${rest}/${year}`
}

export const currentMonth = (today = new Date()) => `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`

export function addMonths(month: string, n: number): string {
  const [year, m] = month.split('-').map(Number)
  const index = year * 12 + m - 1 + n
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`
}

type DueMonths = Pick<RecurringTaskTemplate, 'periodicity' | 'dueMonthAnchor'>

export function isDueMonth({ periodicity, dueMonthAnchor }: DueMonths, month: string): boolean {
  const m = Number(month.split('-')[1])
  if (periodicity === 'QUARTERLY') return m % 3 === dueMonthAnchor % 3
  if (periodicity === 'ANNUAL') return m === dueMonthAnchor
  return true
}

// The months to offer: real due months only. This one and the next, or the coming ones of what is due less often
export function monthsToOffer(templates: DueMonths[], from = currentMonth()): string[] {
  const months = new Set<string>()
  for (const t of templates) {
    let left = t.periodicity === 'ANNUAL' ? 1 : 2
    for (let i = 0; left > 0 && i < 12; i++) {
      const month = addMonths(from, i)
      if (!isDueMonth(t, month)) continue
      months.add(month)
      left--
    }
  }
  return [...months].sort()
}
