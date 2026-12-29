// Dates without a time (due dates) come as midnight UTC: read in UTC, or in Brazil they would show the day
// before. Same rules as apps/web/src/lib/dates.ts and money.ts
const DAY_MS = 24 * 60 * 60 * 1000
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
const two = (n: number) => String(n).padStart(2, '0')

export function daysUntil(date: string, now = new Date()): number {
  const d = new Date(date)
  const due = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
  return Math.round((due - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / DAY_MS)
}

export function dayAndMonth(date: string): { day: string; month: string } {
  const d = new Date(date)
  return { day: two(d.getUTCDate()), month: MONTHS[d.getUTCMonth()] ?? '' }
}

// "hoje", "amanhã" or "28/12"
export function nearDate(date: string, now = new Date()): string {
  const days = daysUntil(date, now)
  if (days === 0) return 'hoje'
  if (days === 1) return 'amanhã'
  const d = new Date(date)
  return `${two(d.getUTCDate())}/${two(d.getUTCMonth() + 1)}`
}

// A moment, in the time of the phone
export function shortDate(moment: string): string {
  const d = new Date(moment)
  return `${two(d.getDate())}/${two(d.getMonth() + 1)}/${d.getFullYear()}`
}

export const itemsWaiting = (count: number) => (count === 1 ? '1 item espera você' : `${count} itens esperam você`)

// Dot-decimal string of the API → "R$ 1.234,56", never through floats. The sign never stays alone in a line
export function formatBRL(amount: string): string {
  const [int = '0', dec = ''] = amount.split('.')
  return `R$\u00a0${int.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${dec.padEnd(2, '0').slice(0, 2)}`
}
