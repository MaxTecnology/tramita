import { isBusinessDay, type HolidaySet } from '@/lib/business-days'
import { brtMidnightInstant, todayInBRT } from '@/lib/date-only'

// When the batch may write to the office's clients: business days (national and office holidays off),
// from 9h until before 18h in Brasília
const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS
const OPENS_MS = 9 * HOUR_MS
const CLOSES_MS = 18 * HOUR_MS

// 9h and 18h of a Brasília day, given by its label (midnight UTC); noon UTC is the same day there
function dayWindow(label: number): { opens: number; closes: number } {
  const midnight = brtMidnightInstant(new Date(label + 12 * HOUR_MS)).getTime()
  return { opens: midnight + OPENS_MS, closes: midnight + CLOSES_MS }
}

export function isInviteWindow(now: Date, holidays: HolidaySet): boolean {
  const today = todayInBRT(now)
  const { opens, closes } = dayWindow(today)
  return isBusinessDay(new Date(today), holidays) && now.getTime() >= opens && now.getTime() < closes
}

// Now, when the window is open; else the next 9h of a business day
export function nextInviteWindow(now: Date, holidays: HolidaySet): Date {
  for (let label = todayInBRT(now); ; label += DAY_MS) {
    const { opens, closes } = dayWindow(label)
    if (isBusinessDay(new Date(label), holidays) && now.getTime() < closes) return new Date(Math.max(now.getTime(), opens))
  }
}

export function endOfInviteDay(now: Date): Date {
  return new Date(dayWindow(todayInBRT(now)).closes)
}

export interface EstimateInput { pending: number; leftToday: number; dailyLimit: number; intervalMs: number; now: Date; holidays: HolidaySet }

// About when the last invite goes out, at one person per interval inside the window and the daily limit
export function estimateEnd({ pending, leftToday, dailyLimit, intervalMs, now, holidays }: EstimateInput): Date | null {
  if (pending <= 0) return null
  const today = todayInBRT(now)
  let left = pending
  let from = now
  for (;;) {
    const start = nextInviteWindow(from, holidays)
    const closes = endOfInviteDay(start)
    const room = todayInBRT(start) === today ? leftToday : dailyLimit
    const fits = intervalMs > 0 ? Math.max(1, Math.floor((closes.getTime() - start.getTime()) / intervalMs)) : Infinity
    const sent = Math.min(left, room, fits)
    left -= sent
    if (left <= 0) return new Date(start.getTime() + sent * intervalMs)
    from = closes
  }
}
