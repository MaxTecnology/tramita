import { afterEach, describe, expect, it, vi } from 'vitest'
import { isSealed, openSecret, sealSecret, UnreadableSecretError } from './encryption'

afterEach(() => { vi.unstubAllEnvs() })

describe('segredos guardados no banco', () => {
  it('sealed text hides the secret, differs each time and opens back', () => {
    const [a, b] = [sealSecret('Bearer abc'), sealSecret('Bearer abc')]
    expect(a).not.toContain('abc')
    expect(a).not.toBe(b)
    expect(isSealed(a)).toBe(true)
    expect(openSecret(a)).toBe('Bearer abc')
  })

  it('a value saved before the encryption is read as it is', () => {
    expect(isSealed('Bearer abc')).toBe(false)
    expect(openSecret('Bearer abc')).toBe('Bearer abc')
  })

  it('another key or a changed text is refused, without showing the content', () => {
    const sealed = sealSecret('Bearer abc')
    expect(() => openSecret(`${sealed.slice(0, -2)}${sealed.endsWith('00') ? '11' : '00'}`)).toThrow(UnreadableSecretError)
    vi.stubEnv('ENCRYPTION_KEY', '1'.repeat(64))
    expect(() => openSecret(sealed)).toThrow(UnreadableSecretError)
  })

  it('a key that is missing or is not 64 hex digits is refused', () => {
    for (const key of ['', 'abc', 'z'.repeat(64)]) {
      vi.stubEnv('ENCRYPTION_KEY', key)
      expect(() => sealSecret('x')).toThrow('ENCRYPTION_KEY')
    }
  })
})
