import { describe, it, expect, vi, afterEach } from 'vitest'
import bcrypt from 'bcryptjs'
import { app } from '@/test/setup'
import { createTestPlan, createTestOrg, createTestUser, createTestClientUser } from '@/test/helpers'
import { redis } from '@/lib/redis'

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks() })
const login = (email: string, password: string) => app.inject({ method: 'POST', url: '/auth/login', payload: { email, password } })

describe('tentativas de login por conta', () => {
  it('after too many wrong passwords the account answers 429 for a while, even with the right one; other accounts are not affected', async () => {
    vi.stubEnv('RATE_LIMIT_LOGIN_MAX', '3')
    const org = await createTestOrg((await createTestPlan()).id)
    const target = await createTestUser(org.id)
    const other = await createTestUser(org.id)
    for (let i = 0; i < 3; i++) expect((await login(target.email, 'errada')).statusCode).toBe(401)
    const blocked = await login(target.email, 'Test@1234')
    expect(blocked.statusCode).toBe(429)
    expect(JSON.parse(blocked.body).message).toBe('Muitas tentativas de login. Tente de novo em alguns minutos.')
    expect((await login(other.email, 'Test@1234')).statusCode).toBe(200)
  })

  it('a successful login clears the failed attempts', async () => {
    vi.stubEnv('RATE_LIMIT_LOGIN_MAX', '3')
    const org = await createTestOrg((await createTestPlan()).id)
    const user = await createTestUser(org.id)
    for (let i = 0; i < 2; i++) await login(user.email, 'errada')
    expect((await login(user.email, 'Test@1234')).statusCode).toBe(200)
    for (let i = 0; i < 2; i++) expect((await login(user.email, 'errada')).statusCode).toBe(401)
  })

  it('an unknown e-mail costs the same password check as a real one (no timing hint that it does not exist)', async () => {
    const compare = vi.spyOn(bcrypt, 'compare')
    expect((await login(`ninguem-${Date.now()}@nada.com`, 'qualquer')).statusCode).toBe(401)
    expect(compare).toHaveBeenCalledTimes(1)
  })

  it('tries sent at the same time do not pass the limit', async () => {
    vi.stubEnv('RATE_LIMIT_LOGIN_MAX', '3')
    const org = await createTestOrg((await createTestPlan()).id)
    const user = await createTestUser(org.id)
    const compare = vi.spyOn(bcrypt, 'compare')
    const tries = await Promise.all(Array.from({ length: 12 }, () => login(user.email, 'errada')))
    expect(tries.filter((t) => t.statusCode === 401)).toHaveLength(3)
    expect(tries.filter((t) => t.statusCode === 429)).toHaveLength(9)
    expect(compare).toHaveBeenCalledTimes(3)
    const ttl = await redis.ttl(`login-attempts:${user.email}`)
    expect(ttl).toBeGreaterThan(0)
  })

  it('entering one office does not clear the wrong tries against the other, nor counts as one', async () => {
    vi.stubEnv('RATE_LIMIT_LOGIN_MAX', '3')
    const plan = await createTestPlan()
    const email = `dois-${Date.now()}@test.com`
    const a = await createTestOrg(plan.id)
    const b = await createTestOrg(plan.id)
    await createTestClientUser(a.id, { email, password: 'SenhaA@123' })
    await createTestClientUser(b.id, { email, password: 'SenhaB@123' })
    for (let i = 0; i < 5; i++) expect((await login(email, 'SenhaA@123')).statusCode).toBe(200)
    for (let i = 0; i < 3; i++) {
      expect((await login(email, 'palpite')).statusCode).toBe(401)
      if (i < 2) expect((await login(email, 'SenhaA@123')).statusCode).toBe(200)
    }
    expect((await login(email, 'SenhaB@123')).statusCode).toBe(429)
  })
})

describe('e-mail digitado no login', () => {
  it('ignores upper and lower case, but "_" and "%" are not wildcards', async () => {
    const org = await createTestOrg((await createTestPlan()).id)
    const tag = Date.now()
    const user = await createTestUser(org.id, { email: `ana.b${tag}@test.com` })
    expect((await login(user.email.toUpperCase(), 'Test@1234')).statusCode).toBe(200)
    expect((await login(`ana_b${tag}@test.com`, 'Test@1234')).statusCode).toBe(401)
    expect((await login(`an%${tag}@test.com`, 'Test@1234')).statusCode).not.toBe(200)
    const { clientUser, password } = await createTestClientUser(org.id, { email: `rui_c${tag}@test.com` })
    expect((await login(clientUser.email, password)).statusCode).toBe(200)
    expect((await login(`ru__c${tag}@test.com`, password)).statusCode).toBe(401)
  })
})
