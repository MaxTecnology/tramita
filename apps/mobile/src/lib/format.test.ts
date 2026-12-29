import { competenceOf, dayAndMonth, daysUntil, formatBRL, excerpt, fullDay, nearDate, formatPhone, toApiAmount, toInputAmount, whenOf } from './format'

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

  it('a phone reads as people write it, and an unknown one stays as it is', () => {
    expect(['5582999991234', '558233331234', '(82) 3333-1234', '123', ''].map(formatPhone)).toEqual(['(82) 99999-1234', '(82) 3333-1234', '(82) 3333-1234', '123', ''])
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

  it('a message says the hour today and the date before that, in one short line', () => {
    expect(whenOf(new Date(2026, 11, 27, 9, 5).toISOString(), now)).toBe('09:05')
    expect(whenOf(new Date(2026, 11, 26, 23, 59).toISOString(), now)).toBe('26/12/2026')
    expect(excerpt(' Oi,\n tudo  bem? ')).toBe('Oi, tudo bem?')
    expect(excerpt('a'.repeat(200))).toBe(`${'a'.repeat(80)}...`)
  })

  it('days and months of the office are never moved by the time zone', () => {
    expect(fullDay('2026-12-01T00:00:00.000Z')).toBe('01/12/2026')
    expect(competenceOf('2026-12-01T00:00:00.000Z')).toBe('12/2026')
  })
})
