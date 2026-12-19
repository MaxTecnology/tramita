import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MAX_PASSWORD_BYTES, MIN_PASSWORD_LENGTH, PASSWORD_RULES, passwordProblems, passwordTooLong } from './password-policy.js'

test('8 characters, a letter, a number and a special character', () => {
  assert.equal(MIN_PASSWORD_LENGTH, 8)
  assert.deepEqual(passwordProblems('Abc12345!'), [])
  assert.ok(passwordProblems('Ab1!').includes('Use pelo menos 8 caracteres'))
  assert.ok(passwordProblems('12345678!').includes('Use pelo menos uma letra'))
  assert.ok(passwordProblems('Abcdefgh!').includes('Use pelo menos um número'))
  assert.ok(passwordProblems('Abcd12345').includes('Use pelo menos um caractere especial (como ! @ # $ %)'))
})

test('each rule has a key and a label for the live checklist, in a fixed order', () => {
  assert.deepEqual(PASSWORD_RULES.map((r) => r.key), ['length', 'letter', 'digit', 'special'])
  assert.equal(PASSWORD_RULES[0].label, 'Pelo menos 8 caracteres')
})

test('counts characters, not UTF-16 units; accents are letters; a space is not special', () => {
  assert.ok(passwordProblems('😀😀😀a1!').includes('Use pelo menos 8 caracteres'))
  assert.deepEqual(passwordProblems('ção@1234'), [])
  assert.ok(passwordProblems('ção 1234').includes('Use pelo menos um caractere especial (como ! @ # $ %)'))
})

test('more than 72 bytes is too long (bcrypt ignores the rest)', () => {
  assert.equal(MAX_PASSWORD_BYTES, 72)
  assert.equal(passwordTooLong('Aa1!' + 'x'.repeat(68)), false)
  assert.equal(passwordTooLong('Aa1!' + 'x'.repeat(69)), true)
  assert.equal(passwordTooLong('é'.repeat(37)), true)
})
