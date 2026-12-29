import { competenceOf, dayAndMonth, daysUntil, formatBRL, fullDay, nearDate, toApiAmount, toInputAmount } from './format'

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

  it('what the person types becomes the amount of the API, or nothing', () => {
    expect(['1.234,56', 'R$ 1234,5', '7', '007,10'].map(toApiAmount)).toEqual(['1234.56', '1234.50', '7.00', '7.10'])
    expect(['', '0', '0,00', '12.8,4', '1,234', '1234.56', '-5', 'abc'].map(toApiAmount)).toEqual(Array(8).fill(null))
    expect(toInputAmount('1284.6')).toBe('1.284,60')
  })

  it('days and months of the office are never moved by the time zone', () => {
    expect(fullDay('2026-12-01T00:00:00.000Z')).toBe('01/12/2026')
    expect(competenceOf('2026-12-01T00:00:00.000Z')).toBe('12/2026')
  })
})
