import { describe, expect, it } from 'vitest'
import { nationalHolidays } from '@/lib/business-days'
import { estimateEnd, isInviteWindow, nextInviteWindow } from './invite-window'

const holidays = new Set([...nationalHolidays(2026), ...nationalHolidays(2027), '2026-12-28'])
const at = (brt: string) => new Date(`${brt}:00-03:00`)

describe('invite window (business days, 9h–18h in Brasília)', () => {
  it.each([
    ['2026-12-22T08:59', false], ['2026-12-22T09:00', true], ['2026-12-22T17:59', true], ['2026-12-22T18:00', false],
    ['2026-12-26T10:00', false], // Saturday
    ['2026-12-25T10:00', false], // national holiday
    ['2026-12-28T10:00', false], // office holiday
    ['2026-12-22T22:30', false], // already the 23rd in UTC
  ])('%s → %s', (when, open) => { expect(isInviteWindow(at(when), holidays)).toBe(open) })

  it('the next opening skips nights, weekends and holidays', () => {
    expect(nextInviteWindow(at('2026-12-22T08:00'), holidays)).toEqual(at('2026-12-22T09:00'))
    expect(nextInviteWindow(at('2026-12-22T18:00'), holidays)).toEqual(at('2026-12-23T09:00'))
    expect(nextInviteWindow(at('2026-12-24T22:30'), holidays)).toEqual(at('2026-12-29T09:00'))
    expect(nextInviteWindow(at('2026-12-22T10:00'), holidays)).toEqual(at('2026-12-22T10:00'))
  })
})

describe('estimated end', () => {
  const base = { dailyLimit: 500, leftToday: 500, intervalMs: 10_000, holidays }
  it('1,200 people at 500 a day end on the third business day', () => {
    expect(estimateEnd({ ...base, pending: 1200, now: at('2026-12-22T09:00') })).toEqual(new Date(at('2026-12-24T09:00').getTime() + 200 * 10_000))
  })
  it('the room already used today counts', () => {
    expect(estimateEnd({ ...base, leftToday: 0, pending: 10, now: at('2026-12-22T10:00') })).toEqual(new Date(at('2026-12-23T09:00').getTime() + 100_000))
  })
  it('little window time left limits the day', () => {
    expect(estimateEnd({ ...base, pending: 20, now: at('2026-12-22T17:59') })).toEqual(new Date(at('2026-12-23T09:00').getTime() + 14 * 10_000))
  })
  it('nobody left: null', () => { expect(estimateEnd({ ...base, pending: 0, now: at('2026-12-22T10:00') })).toBeNull() })
})
