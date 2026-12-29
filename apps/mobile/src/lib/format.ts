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

// As the API keeps it, 5582999991234, or whatever else is there
export const formatPhone = (phone: string) => phone.replace(/^55(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3')

// "hoje", "amanhã" or "28/12"
export function nearDate(date: string, now = new Date()): string {
  const days = daysUntil(date, now)
  if (days === 0) return 'hoje'
  if (days === 1) return 'amanhã'
  const d = new Date(date)
  return `${two(d.getUTCDate())}/${two(d.getUTCMonth() + 1)}`
}

// A day the office typed: "28/12/2026"
export function fullDay(date: string): string {
  const d = new Date(date)
  return `${two(d.getUTCDate())}/${two(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`
}
export const competenceOf = (date: string) => fullDay(date).slice(3)

// A moment, in the time of the phone
export function shortDate(moment: string): string {
  const d = new Date(moment)
  return `${two(d.getDate())}/${two(d.getMonth() + 1)}/${d.getFullYear()}`
}

export const itemsWaiting = (count: number) => (count === 1 ? '1 item espera você' : `${count} itens esperam você`)

export function dateAndTime(moment: string): string {
  const d = new Date(moment)
  return `${shortDate(moment)} ${two(d.getHours())}:${two(d.getMinutes())}`
}

// "14:32" today, the date otherwise
export const whenOf = (moment: string, now = new Date()) =>
  new Date(moment).toDateString() === now.toDateString() ? dateAndTime(moment).slice(11) : shortDate(moment)

// The beginning of a message, in one line
export function excerpt(text: string, max = 80): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > max ? `${line.slice(0, max).trimEnd()}...` : line
}

// What the person types ("1.234,56") → "1234.56", or null when it is not an amount above zero
export function toApiAmount(input: string): string | null {
  const value = input.replace(/R\$\s*/i, '').trim()
  if (!/^(\d{1,3}(\.\d{3})+|\d+)(,\d{1,2})?$/.test(value)) return null
  const [int = '0', dec = ''] = value.replace(/\./g, '').split(',')
  const amount = `${int.replace(/^0+(?=\d)/, '')}.${dec.padEnd(2, '0')}`
  return amount === '0.00' ? null : amount
}
export const toInputAmount = (amount: string) => formatBRL(amount).slice(3)

// Dot-decimal string of the API → "R$ 1.234,56", never through floats. The sign never stays alone in a line
export function formatBRL(amount: string): string {
  const [int = '0', dec = ''] = amount.split('.')
  return `R$\u00a0${int.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${dec.padEnd(2, '0').slice(0, 2)}`
}

// "2026-12", some months away
export function monthFrom(month: string | undefined, step: number): string {
  const now = new Date()
  const [year = 0, number = 1] = month?.split('-').map(Number) ?? [now.getFullYear(), now.getMonth() + 1]
  return new Date(Date.UTC(year, number - 1 + step, 1)).toISOString().slice(0, 7)
}
