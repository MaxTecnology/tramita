import { describe, it, expect, vi, afterEach } from 'vitest'
import bcrypt from 'bcryptjs'
import { createHash, randomBytes } from 'node:crypto'
import { buildApp } from '@/server'
import { prisma } from '@/lib/prisma'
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

  // The e-mail is unique per office only: whoever runs one office can create an access with the e-mail of a
  // client of another one, and would use it to guess the password there
  describe('o mesmo e-mail em dois escritórios', () => {
    async function twoOffices() {
      vi.stubEnv('RATE_LIMIT_LOGIN_MAX', '3')
      const plan = await createTestPlan()
      const email = `dois-${Date.now()}@test.com`
      const { clientUser: own } = await createTestClientUser((await createTestOrg(plan.id)).id, { email, password: 'SenhaA@123' })
      await createTestClientUser((await createTestOrg(plan.id)).id, { email, password: 'SenhaB@123' })
      return { email, own }
    }

    it('entering one does not clear the wrong tries against the other', async () => {
      const { email } = await twoOffices()
      expect((await login(email, 'palpite1')).statusCode).toBe(401)
      expect((await login(email, 'palpite2')).statusCode).toBe(401)
      expect((await login(email, 'SenhaA@123')).statusCode).toBe(200)
      expect((await login(email, 'SenhaB@123')).statusCode).toBe(429)
    })

    it('changing the own password to each guess, so that every login succeeds, does not get past the limit', async () => {
      const { email, own } = await twoOffices()
      const statuses: number[] = []
      for (const guess of ['Um@123456', 'Dois@12345', 'Tres@12345', 'SenhaB@123']) {
        await prisma.clientUser.update({ where: { id: own.id }, data: { passwordHash: await bcrypt.hash(guess, 10) } })
        statuses.push((await login(email, guess)).statusCode)
      }
      expect(statuses).toEqual([200, 200, 200, 429])
    })

    it('the same against someone of the staff, who comes first in the login', async () => {
      const { email, own } = await twoOffices()
      const staff = await createTestUser((await createTestOrg((await createTestPlan()).id)).id)
      await prisma.user.update({ where: { id: staff.id }, data: { email, passwordHash: await bcrypt.hash('Equipe@123', 10) } })
      const statuses: number[] = []
      for (const guess of ['Um@123456', 'Dois@12345', 'Tres@12345', 'Equipe@123']) {
        await prisma.clientUser.update({ where: { id: own.id }, data: { passwordHash: await bcrypt.hash(guess, 10) } })
        statuses.push((await login(email, guess)).statusCode)
      }
      expect(statuses).toEqual([200, 200, 200, 429])
    })

    it('nor when the own access is deactivated while its link is being used', async () => {
      const { email, own } = await twoOffices()
      for (let i = 0; i < 3; i++) await login(email, 'palpite')
      // Lands between the new password being saved and the tries being cleared
      const smembers = redis.smembers.bind(redis)
      vi.spyOn(redis, 'smembers').mockImplementationOnce(async (key) => {
        await prisma.clientUser.update({ where: { id: own.id }, data: { isActive: false } })
        return smembers(key)
      })
      expect((await createByLink(own.id, 'Nova@12345')).statusCode).toBe(401)
      expect((await login(email, 'SenhaB@123')).statusCode).toBe(429)
    })

    const createByLink = async (clientUserId: string, password: string) => {
      const token = randomBytes(32).toString('base64url')
      await prisma.passwordLink.create({ data: { kind: 'INVITE', clientUserId, tokenHash: createHash('sha256').update(token).digest('hex'), expiresAt: new Date(Date.now() + 60_000) } })
      return app.inject({ method: 'POST', url: '/auth/password/token', payload: { token, password } })
    }

    it('creating the own password by link does not clear them either', async () => {
      const { email, own } = await twoOffices()
      for (let i = 0; i < 3; i++) await login(email, 'palpite')
      expect((await createByLink(own.id, 'Nova@12345')).statusCode).toBe(200)
      expect((await login(email, 'SenhaB@123')).statusCode).toBe(429)
    })

    it('with one access only, whoever got blocked signs in after creating a new password', async () => {
      vi.stubEnv('RATE_LIMIT_LOGIN_MAX', '3')
      const { clientUser } = await createTestClientUser((await createTestOrg((await createTestPlan()).id)).id)
      for (let i = 0; i < 4; i++) await login(clientUser.email, 'errada')
      expect((await createByLink(clientUser.id, 'Nova@12345')).statusCode).toBe(200)
      expect((await login(clientUser.email, 'Nova@12345')).statusCode).toBe(200)
    })
  })
})

describe('falha do sistema no meio do login', () => {
  it('is not a wrong try', async () => {
    vi.stubEnv('RATE_LIMIT_LOGIN_MAX', '2')
    const user = await createTestUser((await createTestOrg((await createTestPlan()).id)).id)
    const down = vi.spyOn(bcrypt, 'compare').mockImplementation(() => Promise.reject(new Error('down')))
    for (let i = 0; i < 4; i++) expect((await login(user.email, 'Test@1234')).statusCode).toBe(500)
    down.mockRestore()
    expect((await login(user.email, 'Test@1234')).statusCode).toBe(200)
  })
})

describe('tentativas na troca de senha', () => {
  it('a session in the wrong hands does not get to guess the current password', async () => {
    vi.stubEnv('RATE_LIMIT_LOGIN_MAX', '3')
    const user = await createTestUser((await createTestOrg((await createTestPlan()).id)).id)
    const headers = { authorization: `Bearer ${JSON.parse((await login(user.email, 'Test@1234')).body).accessToken}` }
    const change = async (currentPassword: string) =>
      (await app.inject({ method: 'POST', url: '/auth/change-password', headers, payload: { currentPassword, newPassword: 'Nova@12345' } })).statusCode
    expect([await change('a'), await change('b'), await change('c')]).toEqual([400, 400, 400])
    expect(await change('Test@1234')).toBe(429)
    // The login has its own count
    expect((await login(user.email, 'Test@1234')).statusCode).toBe(200)
  })

  it('the right password clears the count', async () => {
    vi.stubEnv('RATE_LIMIT_LOGIN_MAX', '3')
    const user = await createTestUser((await createTestOrg((await createTestPlan()).id)).id)
    const change = async (currentPassword: string, newPassword: string, signInWith: string) => {
      const headers = { authorization: `Bearer ${JSON.parse((await login(user.email, signInWith)).body).accessToken}` }
      return (await app.inject({ method: 'POST', url: '/auth/change-password', headers, payload: { currentPassword, newPassword } })).statusCode
    }
    expect([await change('a', 'Nova@12345', 'Test@1234'), await change('b', 'Nova@12345', 'Test@1234')]).toEqual([400, 400])
    expect(await change('Test@1234', 'Nova@12345', 'Test@1234')).toBe(204)
    expect([await change('a', 'Outra@12345', 'Nova@12345'), await change('b', 'Outra@12345', 'Nova@12345')]).toEqual([400, 400])
    expect(await change('Nova@12345', 'Outra@12345', 'Nova@12345')).toBe(204)
  })

  it('an e-mail or password of absurd size is refused before being counted', async () => {
    const res = await login(`${'a'.repeat(300)}@test.com`, 'x')
    expect(res.statusCode).toBe(400)
    expect((await login('ana@test.com', 'x'.repeat(5000))).statusCode).toBe(400)
    const token = { refreshToken: 'x'.repeat(5000) }
    expect((await app.inject({ method: 'POST', url: '/auth/app/logout', payload: token })).statusCode).toBe(400)
  })
})

describe('limite de logins por endereço', () => {
  it('both sign-in routes have it', async () => {
    vi.stubEnv('RATE_LIMIT_LOGIN_IP_MAX', '2')
    const limited = buildApp()
    try {
      await limited.ready()
      const remoteAddress = `10.${[0, 0, 0].map(() => Math.floor(Math.random() * 256)).join('.')}`
      for (const url of ['/auth/login', '/auth/login/office']) {
        const statuses: number[] = []
        for (let i = 0; i < 3; i++) statuses.push((await limited.inject({ method: 'POST', url, payload: {}, remoteAddress })).statusCode)
        expect(statuses, url).toEqual([400, 400, 429])
      }
    } finally {
      await limited.close()
    }
  })
})

describe('e-mail digitado no login', () => {
  it('two staff rows that differ only in case (older sign-ups): each one enters with their own password', async () => {
    const org = await createTestOrg((await createTestPlan()).id)
    const tag = Date.now()
    const first = await createTestUser(org.id, { email: `Caixa${tag}@test.com`, password: 'Um@1234567' })
    const second = await createTestUser(org.id, { email: `caixa${tag}@test.com`, password: 'Dois@123456' })
    const idOf = (res: { body: string }) => JSON.parse(res.body).user.id
    expect(idOf(await login(second.email, 'Um@1234567'))).toBe(first.id)
    expect(idOf(await login(second.email, 'Dois@123456'))).toBe(second.id)
  })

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
