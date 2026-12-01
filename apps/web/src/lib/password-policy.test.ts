import { describe, expect, it } from 'vitest'
import { passwordChecks, passwordOk } from './password-policy'

describe('password rules (same as the API)', () => {
  it('lists each rule and whether it is met, counting the characters toward 8', () => {
    const checks = passwordChecks('abc1')
    expect(checks.map((c) => [c.key, c.met])).toEqual([
      ['length', false], ['letter', true], ['digit', true], ['special', false],
    ])
    expect(checks[0].progress).toBe('4/8')
    expect(passwordOk('abc1')).toBe(false)
  })

  it('accents count as letters; a space is not a special character', () => {
    expect(passwordChecks('ção 1234').find((c) => c.key === 'special')?.met).toBe(false)
    expect(passwordOk('ção@1234')).toBe(true)
  })

  it('more than 8 characters keeps the count honest', () => {
    expect(passwordChecks('Senha@123456')[0].progress).toBe('12/8')
  })
})

it('more than 72 bytes is not ok, like the API (bcrypt ignores the rest)', async () => {
  const { passwordOk } = await import('./password-policy')
  expect(passwordOk('Aa1!' + 'x'.repeat(68))).toBe(true)
  expect(passwordOk('Aa1!' + 'x'.repeat(69))).toBe(false)
})
