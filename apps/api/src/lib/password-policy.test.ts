import { describe, expect, it } from 'vitest'
import { newPasswordSchema, passwordProblems } from './password-policy'
import { generateRandomPassword } from '@/modules/auth/auth.service'

describe('regra de senha nova', () => {
  it('needs 8 characters, letters, numbers and a special character', () => {
    expect(passwordProblems('Abc12345!')).toEqual([])
    expect(passwordProblems('Ab1!')).toContain('Use pelo menos 8 caracteres')
    expect(passwordProblems('12345678!')).toContain('Use pelo menos uma letra')
    expect(passwordProblems('Abcdefgh!')).toContain('Use pelo menos um número')
    expect(passwordProblems('Abcd12345')).toContain('Use pelo menos um caractere especial (como ! @ # $ %)')
  })

  it('the schema refuses with the first problem in plain words, and caps the size', () => {
    const r = newPasswordSchema.safeParse('abc')
    expect(r.success).toBe(false)
    expect(r.error?.errors[0].message).toBe('Use pelo menos 8 caracteres')
    expect(newPasswordSchema.safeParse('Aa1!' + 'x'.repeat(200)).success).toBe(false)
    expect(newPasswordSchema.safeParse('Senha@2026').success).toBe(true)
  })

  it('a generated password always passes', () => {
    for (let i = 0; i < 500; i++) expect(passwordProblems(generateRandomPassword())).toEqual([])
  })
})

describe('size the hash really uses', () => {
  it('counts characters, not UTF-16 units, toward the minimum, like the web', async () => {
    const { passwordProblems } = await import('./password-policy')
    expect(passwordProblems('😀😀😀a1!')).toContain('Use pelo menos 8 caracteres')
  })

  it('refuses more than 72 bytes (bcrypt ignores the rest)', async () => {
    const { newPasswordSchema } = await import('./password-policy')
    expect(newPasswordSchema.safeParse('Aa1!' + 'x'.repeat(68)).success).toBe(true)
    const long = newPasswordSchema.safeParse('Aa1!' + 'x'.repeat(69))
    expect(long.success).toBe(false)
    expect(long.error?.errors[0].message).toBe('Senha muito longa (máximo 72 caracteres)')
  })
})
