import { describe, expect, it } from 'vitest'
import { newPasswordSchema, passwordProblems } from './password-policy'
import { generateRandomPassword } from '@/modules/auth/auth.service'

// The rules themselves are tested in @tramita/shared; here, the API's use of them
describe('regra de senha nova', () => {
  it('the schema refuses with the first problem in plain words, and caps the size', () => {
    const r = newPasswordSchema.safeParse('abc')
    expect(r.success).toBe(false)
    expect(r.error?.errors[0].message).toBe('Use pelo menos 8 caracteres')
    expect(newPasswordSchema.safeParse('Senha@2026').success).toBe(true)
  })

  it('refuses more than 72 bytes (bcrypt ignores the rest)', () => {
    expect(newPasswordSchema.safeParse('Aa1!' + 'x'.repeat(68)).success).toBe(true)
    const long = newPasswordSchema.safeParse('Aa1!' + 'x'.repeat(69))
    expect(long.success).toBe(false)
    expect(long.error?.errors[0].message).toBe('Senha muito longa (máximo 72 caracteres)')
  })

  it('a generated password always passes', () => {
    for (let i = 0; i < 500; i++) expect(passwordProblems(generateRandomPassword())).toEqual([])
  })
})
