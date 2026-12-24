import { expect, it } from 'vitest'
import { addMonths, monthLabel, monthsToOffer, periodLabel } from './recurring'

const t = (periodicity: 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'ANNUAL', dueMonthAnchor = 1) => ({ periodicity, dueMonthAnchor })

it('months and weeks read like people say them, and cross the year', () => {
  expect(monthLabel('2027-02')).toBe('fevereiro de 2027')
  expect([periodLabel('2027-02'), periodLabel('2027-W05')]).toEqual(['02/2027', 'semana 5 de 2027'])
  expect([addMonths('2026-12', 1), addMonths('2027-01', -1), addMonths('2026-11', 14)]).toEqual(['2027-01', '2026-12', '2028-01'])
})

it('offers real due months only: this and the next, or the coming ones of what is due less often', () => {
  expect(monthsToOffer([t('MONTHLY')], '2026-12')).toEqual(['2026-12', '2027-01'])
  expect(monthsToOffer([t('QUARTERLY', 1)], '2026-12')).toEqual(['2027-01', '2027-04'])
  expect(monthsToOffer([t('QUARTERLY', 3)], '2026-12')).toEqual(['2026-12', '2027-03'])
  expect(monthsToOffer([t('ANNUAL', 5)], '2026-12')).toEqual(['2027-05'])
  expect(monthsToOffer([t('WEEKLY'), t('ANNUAL', 5)], '2026-12')).toEqual(['2026-12', '2027-01', '2027-05'])
  expect(monthsToOffer([], '2026-12')).toEqual([])
})
