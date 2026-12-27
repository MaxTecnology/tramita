import { describe, it, expect, vi, afterEach } from 'vitest'
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto'
import { app } from '@/test/setup'
import { prisma } from '@/lib/prisma'
import { redis } from '@/lib/redis'
import { logger } from '@/lib/logger'
import { createTestClientUser, createTestOrg, createTestPlan, createTestUser, getAuthHeader } from '@/test/helpers'
import { purgeEndedDevices } from './app-session.service'

const DAY = 24 * 60 * 60 * 1000
const device = { platform: 'IOS', model: 'iPhone 14', appVersion: '1.0.0' }
const post = (url: string, payload: object, authorization?: string) =>
  app.inject({ method: 'POST', url, payload, headers: authorization ? { authorization } : {} })
const signIn = (email: string, password: string) => post('/auth/app/login', { email, password, device })
const refresh = (refreshToken: string, appVersion = '1.0.0') => post('/auth/app/refresh', { refreshToken, appVersion })
const me = (accessToken: string) => app.inject({ method: 'GET', url: '/auth/me', headers: { authorization: `Bearer ${accessToken}` } })

async function client() {
  const org = await createTestOrg((await createTestPlan()).id)
  const { clientUser, password } = await createTestClientUser(org.id)
  return { org, clientUser, password }
}
async function signedIn() {
  const c = await client()
  const res = await signIn(c.clientUser.email, c.password)
  expect(res.statusCode).toBe(200)
  return { ...c, session: res.json() as { accessToken: string; refreshToken: string } }
}
const later = (ms: number) => vi.spyOn(Date, 'now').mockReturnValue(Date.now() + ms)

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs() })

describe('entrar pelo aplicativo', () => {
  it('opens a 90-day session kept in the database, without the token itself', async () => {
    const { org, clientUser, session } = await signedIn()
    expect((await me(session.accessToken)).json().id).toBe(clientUser.id)
    const row = await prisma.clientDevice.findFirstOrThrow({ where: { clientUserId: clientUser.id } })
    expect(row).toMatchObject({ organizationId: org.id, platform: 'IOS', model: 'iPhone 14', appVersion: '1.0.0', endedAt: null })
    expect(Math.round((row.expiresAt.getTime() - Date.now()) / DAY)).toBe(90)
    expect(JSON.stringify(row)).not.toContain(session.refreshToken.split('.')[2])
  })

  it('is for clients only: the office staff is told to use the browser', async () => {
    const org = await createTestOrg((await createTestPlan()).id)
    const staff = await createTestUser(org.id)
    const res = await signIn(staff.email, 'Test@1234')
    expect(res.statusCode).toBe(403)
    expect(res.json().message).toBe('O aplicativo é só para clientes. Entre no Tramita pelo navegador.')
    expect(await prisma.clientDevice.count()).toBe(0)
  })

  it('with two offices asks which one, and a staff access of the same e-mail is not in the list', async () => {
    const plan = await createTestPlan()
    const email = `duas-${Date.now()}@test.com`
    const [a, b, c] = [await createTestOrg(plan.id), await createTestOrg(plan.id), await createTestOrg(plan.id)]
    await createTestClientUser(a.id, { email, password: 'Test@1234' })
    const { clientUser } = await createTestClientUser(b.id, { email, password: 'Test@1234' })
    const staff = await createTestUser(c.id, { email })
    const choice = (await signIn(email, 'Test@1234')).json() as { choiceToken: string; accounts: { id: string }[] }
    expect(choice.accounts).toHaveLength(2)
    expect(choice.accounts.map((x) => x.id)).not.toContain(staff.id)
    const res = await post('/auth/app/login/office', { choiceToken: choice.choiceToken, accountId: clientUser.id, device })
    expect(res.statusCode).toBe(200)
    expect(res.json().user.organizationId).toBe(b.id)
    expect((await refresh(res.json().refreshToken)).statusCode).toBe(200)
  })

  it('a code of the web choice does not open the app for someone of the staff', async () => {
    const plan = await createTestPlan()
    const email = `mista-${Date.now()}@test.com`
    await createTestClientUser((await createTestOrg(plan.id)).id, { email, password: 'Test@1234' })
    const staff = await createTestUser((await createTestOrg(plan.id)).id, { email })
    const { choiceToken } = (await post('/auth/login', { email, password: 'Test@1234', chooseOffice: true })).json()
    expect((await post('/auth/app/login/office', { choiceToken, accountId: staff.id, device })).statusCode).toBe(403)
    expect(await prisma.clientDevice.count()).toBe(0)
  })
})

describe('renovação da sessão do aplicativo', () => {
  it('each renewal gives a new token, moves the 90 days and records the version in use', async () => {
    const { clientUser, session } = await signedIn()
    later(60 * DAY)
    const res = await refresh(session.refreshToken, '1.2.0')
    expect(res.statusCode).toBe(200)
    expect(res.json().refreshToken).not.toBe(session.refreshToken)
    const row = await prisma.clientDevice.findFirstOrThrow({ where: { clientUserId: clientUser.id } })
    expect(row.appVersion).toBe('1.2.0')
    expect(Math.round((row.expiresAt.getTime() - Date.now()) / DAY)).toBe(90)
  })

  it('does not depend on Redis', async () => {
    const { session } = await signedIn()
    const calls = (['get', 'set', 'multi'] as const).map((command) => vi.spyOn(redis, command).mockImplementation(() => { throw new Error('down') }))
    expect((await refresh(session.refreshToken)).statusCode).toBe(200)
    for (const call of calls) expect(call).not.toHaveBeenCalled()
  })

  it('90 days without use end it', async () => {
    const { session } = await signedIn()
    later(91 * DAY)
    expect((await refresh(session.refreshToken)).statusCode).toBe(401)
  })

  it('two renewals at once (or a quick retry) get the same new token', async () => {
    const { session } = await signedIn()
    const [a, b] = await Promise.all([refresh(session.refreshToken), refresh(session.refreshToken)])
    expect([a.statusCode, b.statusCode]).toEqual([200, 200])
    expect(a.json().refreshToken).toBe(b.json().refreshToken)
    expect((await refresh(a.json().refreshToken)).statusCode).toBe(200)
  })

  it('an answer lost on the way: the old token still works days later', async () => {
    const { session } = await signedIn()
    await refresh(session.refreshToken) // never reached the phone
    later(3 * DAY)
    const again = await refresh(session.refreshToken)
    expect(again.statusCode).toBe(200)
    expect((await refresh(again.json().refreshToken)).statusCode).toBe(200)
  })

  it('a copied token: when both sides have renewed, the session ends for both', async () => {
    const { clientUser, session } = await signedIn()
    const owner = (await refresh(session.refreshToken)).json()
    const clock = later(2 * 60_000)
    const thief = await refresh(session.refreshToken)
    expect(thief.statusCode).toBe(200)
    expect((await refresh(owner.refreshToken)).statusCode).toBe(401)
    expect((await refresh(thief.json().refreshToken)).statusCode).toBe(401)
    expect((await prisma.clientDevice.findFirstOrThrow({ where: { clientUserId: clientUser.id } })).endedAt).not.toBeNull()
    clock.mockRestore()
  })

  it('both sides of a copy renewing at the same instant: only one gets through', async () => {
    const { clientUser, session } = await signedIn()
    const second = (await refresh(session.refreshToken)).json()
    await prisma.clientDevice.updateMany({ where: { clientUserId: clientUser.id }, data: { rotatedAt: new Date(Date.now() - 5 * 60_000) } })
    const both = await Promise.all([refresh(second.refreshToken), refresh(session.refreshToken)])
    expect(both.map((r) => r.statusCode).sort()).toEqual([200, 401])
    expect((await prisma.clientDevice.findFirstOrThrow({ where: { clientUserId: clientUser.id } })).endedAt).not.toBeNull()
  })

  it('the same key written in another format (the deploy panel rewrites it) signs nobody out', async () => {
    const { session } = await signedIn()
    const pem = (process.env.JWT_PRIVATE_KEY ?? '').replace(/\\n/g, '\n')
    for (const written of [pem, `${pem}\n`, Buffer.from(pem).toString('base64')]) {
      vi.stubEnv('JWT_PRIVATE_KEY', written)
      expect((await refresh(session.refreshToken)).statusCode).toBe(200)
    }
  })

  it('another key signs every phone out', async () => {
    const { session } = await signedIn()
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } })
    vi.stubEnv('JWT_PRIVATE_KEY', privateKey)
    expect((await refresh(session.refreshToken)).statusCode).toBe(401)
  })

  it('a copy found with Redis down is still refused as over', async () => {
    const { clientUser, session } = await signedIn()
    const second = (await refresh(session.refreshToken)).json()
    await refresh(second.refreshToken)
    vi.spyOn(redis, 'set').mockRejectedValue(new Error('down'))
    expect((await refresh(session.refreshToken)).statusCode).toBe(401)
    expect((await prisma.clientDevice.findFirstOrThrow({ where: { clientUserId: clientUser.id } })).endedAt).not.toBeNull()
  })

  it('a token already replaced and used ends the session, and its access token stops', async () => {
    const { session } = await signedIn()
    const second = (await refresh(session.refreshToken)).json()
    const third = (await refresh(second.refreshToken)).json()
    expect((await refresh(session.refreshToken)).statusCode).toBe(401)
    expect((await refresh(third.refreshToken)).statusCode).toBe(401)
    expect((await me(third.accessToken)).statusCode).toBe(401)
  })

  it('a made-up token is refused and does not end the real session', async () => {
    const { session } = await signedIn()
    const [id, generation, signature] = session.refreshToken.split('.')
    const forged = [`${id}.${Number(generation) + 1}.${signature}`, `${id}.${generation}.${'A'.repeat(43)}`, 'qualquer', `${id}.0.`]
    for (const token of forged) expect((await refresh(token)).statusCode).toBe(401)
    expect((await refresh(session.refreshToken)).statusCode).toBe(200)
  })

  it('is no access token, nor a session of the web', async () => {
    const { session } = await signedIn()
    expect((await me(session.refreshToken)).statusCode).toBe(401)
    expect((await post('/auth/refresh', { refreshToken: session.refreshToken })).statusCode).toBe(401)
  })
})

describe('o que encerra a sessão do aplicativo', () => {
  it('signing out ends this phone only; a made-up or already replaced token does nothing', async () => {
    const { clientUser, password, session } = await signedIn()
    const other = (await signIn(clientUser.email, password)).json()
    expect((await post('/auth/app/logout', { refreshToken: 'qualquer' })).statusCode).toBe(204)
    const second = (await refresh(session.refreshToken)).json()
    const third = (await refresh(second.refreshToken)).json()
    expect((await post('/auth/app/logout', { refreshToken: session.refreshToken })).statusCode).toBe(204)
    const current = (await refresh(third.refreshToken)).json()
    expect(current.accessToken).toBeDefined()
    expect((await post('/auth/app/logout', { refreshToken: current.refreshToken })).statusCode).toBe(204)
    expect((await refresh(current.refreshToken)).statusCode).toBe(401)
    expect((await refresh(other.refreshToken)).statusCode).toBe(200)
  })

  it('the office deactivates the person: at once, and reactivating does not bring it back', async () => {
    const { org, clientUser, session } = await signedIn()
    const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const authorization = await getAuthHeader(admin.email, 'Test@1234')
    const setActive = (isActive: boolean) =>
      app.inject({ method: 'PATCH', url: `/client-users/${clientUser.id}`, headers: { authorization }, payload: { isActive } })
    expect((await setActive(false)).statusCode).toBe(200)
    expect((await me(session.accessToken)).statusCode).toBe(401)
    expect((await refresh(session.refreshToken)).statusCode).toBe(401)
    expect((await setActive(true)).statusCode).toBe(200)
    expect((await refresh(session.refreshToken)).statusCode).toBe(401)
  })

  it('a new e-mail or password, by any way, and removing the person end it', async () => {
    type Signed = Awaited<ReturnType<typeof signedIn>>
    const byOffice = (method: 'PATCH' | 'DELETE', payload?: object) => async ({ org, clientUser }: Signed) => {
      const authorization = await getAuthHeader((await createTestUser(org.id, { role: 'ORG_ADMIN' })).email, 'Test@1234')
      return app.inject({ method, url: `/client-users/${clientUser.id}`, headers: { authorization }, payload })
    }
    const ways: Record<string, (c: Signed) => Promise<{ statusCode: number }>> = {
      'e-mail changed by the office': (c) => byOffice('PATCH', { email: `novo-${Date.now()}@test.com` })(c),
      'password set by the office': byOffice('PATCH', { password: 'Nova@12345' }),
      'removed by the office': byOffice('DELETE'),
      'password created by link': async ({ clientUser }) => {
        const token = randomBytes(32).toString('base64url')
        await prisma.passwordLink.create({ data: {
          kind: 'RESET', clientUserId: clientUser.id, tokenHash: createHash('sha256').update(token).digest('hex'), expiresAt: new Date(Date.now() + 60_000),
        } })
        return post('/auth/password/token', { token, password: 'Nova@12345' })
      },
      'password changed in the web portal': async ({ clientUser, password }) => {
        const web = (await post('/auth/login', { email: clientUser.email, password })).json()
        const res = await post('/auth/change-password', { currentPassword: password, newPassword: 'Nova@12345', keepRefreshToken: web.refreshToken }, `Bearer ${web.accessToken}`)
        expect((await post('/auth/refresh', { refreshToken: web.refreshToken })).statusCode).toBe(200)
        return res
      },
    }
    for (const [name, change] of Object.entries(ways)) {
      const c = await signedIn()
      expect((await change(c)).statusCode, name).toBeLessThan(300)
      expect((await me(c.session.accessToken)).statusCode, name).toBe(401)
      expect((await refresh(c.session.refreshToken)).statusCode, name).toBe(401)
    }
  })

  it('a password changed with a token already replaced does not keep that phone', async () => {
    const { password, session } = await signedIn()
    const second = (await refresh(session.refreshToken)).json()
    const third = (await refresh(second.refreshToken)).json()
    const res = await post('/auth/change-password',
      { currentPassword: password, newPassword: 'Nova@12345', keepRefreshToken: session.refreshToken }, `Bearer ${third.accessToken}`)
    expect(res.statusCode).toBe(204)
    expect((await refresh(third.refreshToken)).statusCode).toBe(401)
  })

  it('renewing while the password is being changed never signs this phone out', async () => {
    const { password, session } = await signedIn()
    const waiting = async (count: number) => {
      const blocked = () => prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`
      await vi.waitFor(async () => expect(Number((await blocked())[0].n)).toBe(count), { timeout: 5000 })
    }
    // Holding the phone's row lines them up: the renewal first, then the change, which has already written the person
    let results: Promise<[Awaited<ReturnType<typeof post>>, Awaited<ReturnType<typeof post>>]> | undefined
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM client_devices FOR UPDATE`
      const renewing = refresh(session.refreshToken)
      await waiting(1)
      const changing = post('/auth/change-password', { currentPassword: password, newPassword: 'Nova@12345', keepRefreshToken: session.refreshToken }, `Bearer ${session.accessToken}`)
      results = Promise.all([changing, renewing])
      await waiting(2)
    }, { timeout: 15_000 })
    const [changed, renewed] = (await results)!
    expect([changed.statusCode, renewed.statusCode]).toEqual([204, 200])
    expect((await refresh(renewed.json().refreshToken)).statusCode).toBe(200)
  })

  it('changing the password in the app keeps this phone and ends the others', async () => {
    const { clientUser, password, session } = await signedIn()
    const other = (await signIn(clientUser.email, password)).json()
    const res = await post('/auth/change-password',
      { currentPassword: password, newPassword: 'Nova@12345', keepRefreshToken: session.refreshToken }, `Bearer ${session.accessToken}`)
    expect(res.statusCode).toBe(204)
    expect((await refresh(session.refreshToken)).statusCode).toBe(200)
    expect((await refresh(other.refreshToken)).statusCode).toBe(401)
  })

  it("someone else's token sent to be kept is not kept", async () => {
    const mine = await signedIn()
    const theirs = await signedIn()
    const res = await post('/auth/change-password',
      { currentPassword: mine.password, newPassword: 'Nova@12345', keepRefreshToken: theirs.session.refreshToken }, `Bearer ${mine.session.accessToken}`)
    expect(res.statusCode).toBe(204)
    expect((await refresh(mine.session.refreshToken)).statusCode).toBe(401)
    expect((await refresh(theirs.session.refreshToken)).statusCode).toBe(200)
  })
})

describe('versão mínima do aplicativo', () => {
  const check = async (platform: string, version: string) =>
    (await app.inject({ method: 'GET', url: `/auth/app/version?platform=${platform}&version=${version}` })).json()

  it('says whether the installed version still works, by system; without a minimum every one does', async () => {
    expect(await check('IOS', '1.0.0')).toEqual({ supported: true, minimumVersion: null })
    vi.stubEnv('APP_MIN_VERSION_IOS', '1.10.0')
    expect(await check('IOS', '1.9.9')).toEqual({ supported: false, minimumVersion: '1.10.0' })
    expect(await check('IOS', '1.10.0')).toMatchObject({ supported: true })
    expect(await check('IOS', '2.0.0')).toMatchObject({ supported: true })
    expect(await check('ANDROID', '1.0.0')).toMatchObject({ supported: true })
    // A minimum typed wrong blocks nobody, and the log says so
    const warn = vi.spyOn(logger, 'warn')
    vi.stubEnv('APP_MIN_VERSION_IOS', 'v2')
    expect(await check('IOS', '1.0.0')).toEqual({ supported: true, minimumVersion: null })
    // Once, not at each opening of the app
    await check('IOS', '1.0.0')
    expect(warn).toHaveBeenCalledTimes(1)
  })
})

describe('limpeza', () => {
  it('sessions over for more than 90 days go; the recent and the open ones stay', async () => {
    const { org, clientUser } = await signedIn()
    const base = { clientUserId: clientUser.id, organizationId: org.id, platform: 'ANDROID' as const, model: 'x', appVersion: '1.0.0', sessionVersion: 0 }
    const ago = (days: number) => new Date(Date.now() - days * DAY)
    await prisma.clientDevice.createMany({ data: [
      { ...base, model: 'ended-old', expiresAt: ago(-10), endedAt: ago(91) },
      { ...base, model: 'expired-old', expiresAt: ago(91) },
      { ...base, model: 'ended-recent', expiresAt: ago(-10), endedAt: ago(5) },
    ] })
    expect(await purgeEndedDevices()).toBe(2)
    expect((await prisma.clientDevice.findMany({ select: { model: true } })).map((d) => d.model).sort()).toEqual(['ended-recent', 'iPhone 14'])
  })
})
