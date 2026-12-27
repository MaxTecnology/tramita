import { describe, it, expect, vi, afterEach } from 'vitest'
import bcrypt from 'bcryptjs'
import { app } from '@/test/setup'
import { prisma } from '@/lib/prisma'
import { redis } from '@/lib/redis'
import { sessionsEndNow } from '@/modules/auth/auth.service'
import { createTestPlan, createTestOrg, createTestUser, createTestClientUser } from '@/test/helpers'

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks() })

const PASSWORD = 'Mesma@1234'
const post = async (url: string, payload: Record<string, unknown>) => {
  const res = await app.inject({ method: 'POST', url, payload })
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null }
}
const login = (email: string, password = PASSWORD) => post('/auth/login', { email, password, chooseOffice: true })
const enter = async (choiceToken: string, accountId: string) => {
  const res = await app.inject({ method: 'POST', url: '/auth/login/office', payload: { choiceToken, accountId } })
  return { status: res.statusCode, body: JSON.parse(res.body) }
}

// Ana is a client of two offices with the same e-mail
async function twoOffices(secondPassword = PASSWORD) {
  const plan = await createTestPlan()
  const horizonte = await createTestOrg(plan.id)
  const meridiano = await createTestOrg(plan.id)
  const email = `ana-${Date.now()}-${Math.random().toString(36).slice(2)}@test.com`
  const { clientUser: first } = await createTestClientUser(horizonte.id, { name: 'Ana', email, password: PASSWORD })
  const { clientUser: second } = await createTestClientUser(meridiano.id, { name: 'Ana R.', email, password: secondPassword })
  return { horizonte, meridiano, email, first, second }
}

describe('mesmo e-mail e senha em mais de uma contabilidade', () => {
  it('asks which office, and opens the session of the chosen one', async () => {
    const c = await twoOffices()
    const { status, body } = await login(c.email)
    expect(status).toBe(200)
    expect(body.accessToken).toBeUndefined()
    expect(body.accounts).toHaveLength(2)
    expect(body.accounts).toEqual(expect.arrayContaining([
      { id: c.first.id, role: 'CLIENT', orgName: c.horizonte.name },
      { id: c.second.id, role: 'CLIENT', orgName: c.meridiano.name },
    ]))

    const entered = await enter(body.choiceToken, c.second.id)
    expect(entered.status).toBe(200)
    expect(entered.body.user).toEqual({ id: c.second.id, name: 'Ana R.', role: 'CLIENT', organizationId: c.meridiano.id, orgName: c.meridiano.name })
    expect((await post('/auth/refresh', { refreshToken: entered.body.refreshToken })).status).toBe(200)
  })

  it('whoever does not ask to choose (a page opened before this) signs in as before', async () => {
    const c = await twoOffices()
    const { status, body } = await post('/auth/login', { email: c.email, password: PASSWORD })
    expect(status).toBe(200)
    expect([c.first.id, c.second.id]).toContain(body.user.id)
  })

  it('a password that fits only one of them goes straight in, without revealing the other', async () => {
    const c = await twoOffices('Outra@1234')
    const { body } = await login(c.email, 'Outra@1234')
    expect(body.user.id).toBe(c.second.id)
    expect(body.accounts).toBeUndefined()
  })

  it('a deactivated access is not offered', async () => {
    const c = await twoOffices()
    await prisma.clientUser.update({ where: { id: c.first.id }, data: { isActive: false } })
    expect((await login(c.email)).body.user.id).toBe(c.second.id)
  })

  it('someone of the staff who is also a client elsewhere chooses too', async () => {
    const c = await twoOffices('Outra@1234')
    const staffOrg = await createTestOrg((await createTestPlan()).id)
    const staff = await createTestUser(staffOrg.id, { role: 'ORG_MEMBER' })
    await prisma.user.update({ where: { id: staff.id }, data: { email: c.email, passwordHash: await bcrypt.hash(PASSWORD, 10) } })
    const { body } = await login(c.email)
    expect(body.accounts.map((a: { role: string }) => a.role).sort()).toEqual(['CLIENT', 'ORG_MEMBER'])
    const entered = await enter(body.choiceToken, staff.id)
    expect(entered.body.user).toMatchObject({ id: staff.id, role: 'ORG_MEMBER' })
  })
})

describe('código da escolha', () => {
  it('works once, even for two requests at the same time', async () => {
    const c = await twoOffices()
    const { body } = await login(c.email)
    const tries = await Promise.all([enter(body.choiceToken, c.first.id), enter(body.choiceToken, c.second.id)])
    expect(tries.map((t) => t.status).sort()).toEqual([200, 401])
    expect((await enter(body.choiceToken, c.first.id)).status).toBe(401)
  })

  it('expires in five minutes', async () => {
    const c = await twoOffices()
    const { body } = await login(c.email)
    const ttl = await redis.ttl(`login-choice:${body.choiceToken}`)
    expect(ttl).toBeGreaterThan(0)
    expect(ttl).toBeLessThanOrEqual(300)
    await redis.del(`login-choice:${body.choiceToken}`)
    expect(await enter(body.choiceToken, c.first.id)).toMatchObject({ status: 401, body: { message: 'A escolha expirou. Entre de novo com seu e-mail e senha.' } })
  })

  it('refuses an account that was not offered, and the code still works for the right one', async () => {
    const c = await twoOffices()
    const { clientUser: stranger } = await createTestClientUser(c.horizonte.id)
    const { body } = await login(c.email)
    expect((await enter(body.choiceToken, stranger.id)).status).toBe(400)
    expect((await enter(body.choiceToken, c.first.id)).status).toBe(200)
  })

  it('refuses an access deactivated or with a new password since then', async () => {
    const c = await twoOffices()
    const a = (await login(c.email)).body
    await prisma.clientUser.update({ where: { id: c.first.id }, data: { isActive: false } })
    expect((await enter(a.choiceToken, c.first.id)).status).toBe(401)

    await prisma.clientUser.update({ where: { id: c.first.id }, data: { isActive: true } })
    const b = (await login(c.email)).body
    await prisma.clientUser.update({ where: { id: c.second.id }, data: { ...sessionsEndNow } })
    expect((await enter(b.choiceToken, c.second.id)).status).toBe(401)
  })
})

describe('tentativas erradas pedindo a escolha', () => {
  it('count for the account as in the ordinary login; the right password clears them', async () => {
    vi.stubEnv('RATE_LIMIT_LOGIN_MAX', '3')
    const c = await twoOffices()
    for (let i = 0; i < 2; i++) expect((await login(c.email, 'errada')).status).toBe(401)
    expect((await login(c.email)).status).toBe(200)
    for (let i = 0; i < 3; i++) expect((await login(c.email, 'errada')).status).toBe(401)
    expect((await login(c.email)).status).toBe(429)
  })
})
