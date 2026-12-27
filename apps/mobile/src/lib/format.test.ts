import { dayAndMonth, daysUntil, formatBRL, nearDate } from './format'

const now = new Date(2026, 11, 27, 23, 30)

describe('datas e valores', () => {
  it('a due date is the day the office typed, at any hour in Brazil', () => {
    expect(dayAndMonth('2026-12-28T00:00:00.000Z')).toEqual({ day: '28', month: 'dez' })
    expect(daysUntil('2026-12-27T00:00:00.000Z', now)).toBe(0)
    expect(nearDate('2026-12-27T00:00:00.000Z', now)).toBe('hoje')
    expect(nearDate('2026-12-28T00:00:00.000Z', now)).toBe('amanhã')
    expect(nearDate('2027-01-05T00:00:00.000Z', now)).toBe('05/01')
    expect(daysUntil('2026-12-26T00:00:00.000Z', now)).toBe(-1)
  })

  it('amounts keep every cent', () => {
    expect(formatBRL('1284.6')).toBe('R$\u00a01.284,60')
    expect(formatBRL('9007199254740993.01')).toBe('R$\u00a09.007.199.254.740.993,01')
  })
})
