import bcrypt from 'bcryptjs'
import type { Prisma } from '@prisma/client'
import { afterEach, describe, it, expect, vi } from 'vitest'
import { prisma } from '@/lib/prisma'
import { redis } from '@/lib/redis'
import { verifyAccessToken } from '@/lib/jwt'
import { app } from '@/test/setup'
import { createTestPlan, createTestOrg, createTestUser, createTestClientUser } from '@/test/helpers'
import { deleteUser, updateUser, resetUserPassword } from '@/modules/users/users.service'
import { updateClientUser, deleteClientUser } from '@/modules/client-users/client-users.service'

const login = (email: string, password: string) => app.inject({ method: 'POST', url: '/auth/login', payload: { email, password } })
const refresh = (refreshToken: string) => app.inject({ method: 'POST', url: '/auth/refresh', payload: { refreshToken } })
const session = async (email: string, password = 'Test@1234') => JSON.parse((await login(email, password)).body) as { accessToken: string; refreshToken: string }

async function office() {
  const org = await createTestOrg((await createTestPlan()).id)
  const member = await createTestUser(org.id, { role: 'ORG_MANAGER' })
  return { org, member }
}

describe('sessão de quem foi desativado, rebaixado ou teve a senha trocada', () => {
  it('a deactivated staff member cannot log in', async () => {
    const { member } = await office()
    await prisma.user.update({ where: { id: member.id }, data: { isActive: false } })
    expect((await login(member.email, 'Test@1234')).statusCode).toBe(401)
  })

  it('deactivating a staff member ends the sessions already open', async () => {
    const { org, member } = await office()
    const s = await session(member.email)
    await deleteUser(member.id, org.id)
    expect((await refresh(s.refreshToken)).statusCode).toBe(401)
  })

  it('a staff member deactivated straight in the database cannot refresh either', async () => {
    const { member } = await office()
    const s = await session(member.email)
    await prisma.user.update({ where: { id: member.id }, data: { isActive: false } })
    expect((await refresh(s.refreshToken)).statusCode).toBe(401)
  })

  it('a demoted manager loses the old role: the session ends and the next one carries the new role', async () => {
    const { org, member } = await office()
    const s = await session(member.email)
    await updateUser(member.id, org.id, { role: 'ORG_MEMBER' })
    expect((await refresh(s.refreshToken)).statusCode).toBe(401)
    const again = await session(member.email)
    expect(verifyAccessToken(again.accessToken).role).toBe('ORG_MEMBER')
  })

  it('the refreshed token always carries the role saved in the database', async () => {
    const { member } = await office()
    const s = await session(member.email)
    await prisma.user.update({ where: { id: member.id }, data: { role: 'ORG_MEMBER' } })
    const res = await refresh(s.refreshToken)
    expect(res.statusCode).toBe(200)
    expect(verifyAccessToken(JSON.parse(res.body).accessToken).role).toBe('ORG_MEMBER')
  })

  it('a password reset by the admin ends the open sessions', async () => {
    const { org, member } = await office()
    const s = await session(member.email)
    await resetUserPassword(member.id, org.id)
    expect((await refresh(s.refreshToken)).statusCode).toBe(401)
  })

  it('changing my own password ends my other sessions and keeps the one I am using', async () => {
    const { member } = await office()
    const here = await session(member.email)
    const elsewhere = await session(member.email)
    const res = await app.inject({
      method: 'POST', url: '/auth/change-password', headers: { authorization: `Bearer ${here.accessToken}` },
      payload: { currentPassword: 'Test@1234', newPassword: 'Nova@12345', keepRefreshToken: here.refreshToken },
    })
    expect(res.statusCode).toBe(204)
    expect((await refresh(elsewhere.refreshToken)).statusCode).toBe(401)
    expect((await refresh(here.refreshToken)).statusCode).toBe(200)
  })

  it('a portal user deactivated or with a new password set by the office loses the open sessions', async () => {
    const { org } = await office()
    const a = await createTestClientUser(org.id)
    const sa = await session(a.clientUser.email, a.password)
    await updateClientUser(a.clientUser.id, org.id, { password: 'Outra@12345' })
    expect((await refresh(sa.refreshToken)).statusCode).toBe(401)

    const b = await createTestClientUser(org.id)
    const sb = await session(b.clientUser.email, b.password)
    await deleteClientUser(b.clientUser.id, org.id)
    expect((await refresh(sb.refreshToken)).statusCode).toBe(401)
  })

  it('logging out removes only that session', async () => {
    const { member } = await office()
    const one = await session(member.email)
    const two = await session(member.email)
    await app.inject({ method: 'POST', url: '/auth/logout', payload: { refreshToken: one.refreshToken } })
    expect((await refresh(one.refreshToken)).statusCode).toBe(401)
    expect((await refresh(two.refreshToken)).statusCode).toBe(200)
  })
})

// The access token lives 15 minutes and is not looked up in the database: ending the sessions only stopped
// the refresh. Now the token issued before the change is refused right away.
describe('access token emitido antes da troca de senha ou desativação', () => {
  const me = (accessToken: string) => app.inject({ method: 'GET', url: '/auth/me', headers: { authorization: `Bearer ${accessToken}` } })

  it('a password reset by the admin refuses the access token already in hand', async () => {
    const { org, member } = await office()
    const s = await session(member.email)
    expect((await me(s.accessToken)).statusCode).toBe(200)
    await resetUserPassword(member.id, org.id)
    expect((await me(s.accessToken)).statusCode).toBe(401)
  })

  it('changing my own password: the old access token stops, the kept session renews and works', async () => {
    const { member } = await office()
    const s = await session(member.email)
    const res = await app.inject({
      method: 'POST', url: '/auth/change-password', headers: { authorization: `Bearer ${s.accessToken}` },
      payload: { currentPassword: 'Test@1234', newPassword: 'Nova@Senha2026', keepRefreshToken: s.refreshToken },
    })
    expect(res.statusCode).toBeLessThan(300)
    expect((await me(s.accessToken)).statusCode).toBe(401)
    const renewed = JSON.parse((await refresh(s.refreshToken)).body) as { accessToken: string }
    expect((await me(renewed.accessToken)).statusCode).toBe(200)
  })

  it('a new login right after the change works (same second included)', async () => {
    const { org, member } = await office()
    const { temporaryPassword } = await resetUserPassword(member.id, org.id)
    const s = await session(member.email, temporaryPassword)
    expect((await me(s.accessToken)).statusCode).toBe(200)
  })

  it('a portal user deactivated by the office loses the access token too', async () => {
    const org = await createTestOrg((await createTestPlan()).id)
    const { clientUser: cu, password } = await createTestClientUser(org.id)
    const s = await session(cu.email, password)
    expect((await me(s.accessToken)).statusCode).toBe(200)
    await updateClientUser(cu.id, org.id, { isActive: false })
    expect((await me(s.accessToken)).statusCode).toBe(401)
  })

  it('the password change is recorded on the person', async () => {
    const { org, member } = await office()
    const before = new Date()
    await resetUserPassword(member.id, org.id)
    const saved = await prisma.user.findUniqueOrThrow({ where: { id: member.id } })
    expect(saved.passwordChangedAt!.getTime()).toBeGreaterThanOrEqual(before.getTime())
    expect(saved.passwordSetAt).not.toBeNull()
  })
})

// The change lands while a login or a refresh is still being answered: what comes out of it must not work
describe('troca de senha ou desativação no meio de um login ou refresh', () => {
  afterEach(() => { vi.restoreAllMocks() })
  const me = (accessToken: string) => app.inject({ method: 'GET', url: '/auth/me', headers: { authorization: `Bearer ${accessToken}` } })
  const pause = () => new Promise((resolve) => setTimeout(resolve, 5))

  // Runs `change` after the row was read and the old password was accepted
  function duringPasswordCheck(change: () => Promise<unknown>) {
    const compare = bcrypt.compare.bind(bcrypt)
    vi.spyOn(bcrypt, 'compare').mockImplementationOnce(async (password: string, hash: string) => {
      const ok = await compare(password, hash)
      await pause()
      await change()
      await pause()
      return ok
    })
  }

  it('a login with the old password that finishes after the reset gives nothing usable', async () => {
    const { org, member } = await office()
    duringPasswordCheck(() => resetUserPassword(member.id, org.id))
    const s = await session(member.email)
    expect((await me(s.accessToken)).statusCode).toBe(401)
    expect((await refresh(s.refreshToken)).statusCode).toBe(401)
  })

  it('the same for a portal user', async () => {
    const { org } = await office()
    const { clientUser: cu, password } = await createTestClientUser(org.id)
    duringPasswordCheck(() => updateClientUser(cu.id, org.id, { password: 'Outra@12345' }))
    const s = await session(cu.email, password)
    expect((await me(s.accessToken)).statusCode).toBe(401)
    expect((await refresh(s.refreshToken)).statusCode).toBe(401)
  })

  it('a login that finishes after the deactivation gives nothing usable', async () => {
    const { org, member } = await office()
    duringPasswordCheck(() => deleteUser(member.id, org.id))
    const s = await session(member.email)
    expect((await me(s.accessToken)).statusCode).toBe(401)
    expect((await refresh(s.refreshToken)).statusCode).toBe(401)
  })

  // Whatever changes after the refresh starts reading has a later cutoff, so it refuses this token
  it('the token given by a refresh is dated from before the reads', async () => {
    const { member } = await office()
    const s = await session(member.email)
    const get = redis.get.bind(redis)
    let readAt = 0
    vi.spyOn(redis, 'get').mockImplementationOnce(async (key) => {
      const stored = await get(key)
      await pause()
      readAt = Date.now()
      return stored
    })
    const res = await refresh(s.refreshToken)
    expect(verifyAccessToken(JSON.parse(res.body).accessToken).iatMs).toBeLessThan(readAt)
  })
})

// The password is saved in the database and the sessions end in Redis, one after the other: if Redis fails
// in between, the version saved with the password still refuses the sessions opened before it
describe('senha trocada com o Redis falhando na hora de encerrar as sessões', () => {
  it('the refresh of a staff session opened with the old password is refused', async () => {
    const { member } = await office()
    const s = await session(member.email)
    await prisma.user.update({ where: { id: member.id }, data: { sessionVersion: { increment: 1 } } })
    expect((await refresh(s.refreshToken)).statusCode).toBe(401)
  })

  it('the same for a portal session', async () => {
    const { org } = await office()
    const { clientUser: cu, password } = await createTestClientUser(org.id)
    const s = await session(cu.email, password)
    await prisma.clientUser.update({ where: { id: cu.id }, data: { sessionVersion: { increment: 1 } } })
    expect((await refresh(s.refreshToken)).statusCode).toBe(401)
  })

  it('a session saved before this check existed goes on until it expires', async () => {
    const { member, org } = await office()
    await prisma.user.update({ where: { id: member.id }, data: { sessionVersion: { increment: 1 } } })
    await redis.set('refresh:older-session', JSON.stringify({ sub: member.id, role: 'ORG_MANAGER', organizationId: org.id }), 'EX', 60)
    expect((await refresh('older-session')).statusCode).toBe(200)
  })

  it('the session kept in a password change keeps its original expiry', async () => {
    const { member } = await office()
    const s = await session(member.email)
    await redis.expire(`refresh:${s.refreshToken}`, 1000)
    await app.inject({
      method: 'POST', url: '/auth/change-password', headers: { authorization: `Bearer ${s.accessToken}` },
      payload: { currentPassword: 'Test@1234', newPassword: 'Nova@12345', keepRefreshToken: s.refreshToken },
    })
    expect((await refresh(s.refreshToken)).statusCode).toBe(200)
    const ttl = await redis.ttl(`refresh:${s.refreshToken}`)
    expect(ttl).toBeGreaterThan(900)
    expect(ttl).toBeLessThanOrEqual(1000)
  })
})

describe('troca de e-mail, reativação e trocas de senha simultâneas', () => {
  afterEach(() => { vi.restoreAllMocks() })
  const me = (accessToken: string) => app.inject({ method: 'GET', url: '/auth/me', headers: { authorization: `Bearer ${accessToken}` } })
  const pause = () => new Promise((resolve) => setTimeout(resolve, 5))
  function during(method: 'compare' | 'hash', change: () => Promise<unknown>) {
    if (method === 'compare') {
      const compare = bcrypt.compare.bind(bcrypt)
      vi.spyOn(bcrypt, 'compare').mockImplementationOnce(async (password: string, hash: string) => {
        const ok = await compare(password, hash)
        await pause(); await change(); await pause()
        return ok
      })
    } else {
      const hash = bcrypt.hash.bind(bcrypt)
      vi.spyOn(bcrypt, 'hash').mockImplementationOnce(async (password: string, salt: number | string) => {
        const value = await hash(password, salt)
        await pause(); await change(); await pause()
        return value
      })
    }
  }

  it('a login that finishes after the e-mail changed gives nothing usable (staff and portal)', async () => {
    const { org, member } = await office()
    during('compare', () => updateUser(member.id, org.id, { email: `novo-${member.email}` }))
    const s = await session(member.email)
    expect((await me(s.accessToken)).statusCode).toBe(401)
    expect((await refresh(s.refreshToken)).statusCode).toBe(401)

    const { clientUser: cu, password } = await createTestClientUser(org.id)
    during('compare', () => updateClientUser(cu.id, org.id, { email: `novo-${cu.email}` }))
    const p = await session(cu.email, password)
    expect((await refresh(p.refreshToken)).statusCode).toBe(401)
  })

  it('a session opened during the deactivation does not come back with the reactivation', async () => {
    const { org } = await office()
    const { clientUser: cu, password } = await createTestClientUser(org.id)
    during('compare', () => deleteClientUser(cu.id, org.id))
    const s = await session(cu.email, password)
    await updateClientUser(cu.id, org.id, { isActive: true })
    expect((await refresh(s.refreshToken)).statusCode).toBe(401)
  })

  it('a password change under way does not overwrite the reset made by the admin', async () => {
    const { org, member } = await office()
    const s = await session(member.email)
    let temporary = ''
    during('compare', async () => { temporary = (await resetUserPassword(member.id, org.id)).temporaryPassword })
    const res = await app.inject({
      method: 'POST', url: '/auth/change-password', headers: { authorization: `Bearer ${s.accessToken}` },
      payload: { currentPassword: 'Test@1234', newPassword: 'Invasor@123', keepRefreshToken: s.refreshToken },
    })
    expect(res.statusCode).toBe(400)
    expect((await login(member.email, 'Invasor@123')).statusCode).toBe(401)
    expect((await login(member.email, temporary)).statusCode).toBe(200)
    expect((await refresh(s.refreshToken)).statusCode).toBe(401)
  })

  it('the same for a portal user whose password the office set', async () => {
    const { org } = await office()
    const { clientUser: cu, password } = await createTestClientUser(org.id)
    const s = await session(cu.email, password)
    during('compare', () => updateClientUser(cu.id, org.id, { password: 'Outra@12345' }))
    const res = await app.inject({
      method: 'POST', url: '/auth/change-password', headers: { authorization: `Bearer ${s.accessToken}` },
      payload: { currentPassword: password, newPassword: 'Invasor@123' },
    })
    expect(res.statusCode).toBe(400)
    expect((await login(cu.email, 'Outra@12345')).statusCode).toBe(200)
  })

  it('a login after a reset renews normally', async () => {
    const { org, member } = await office()
    const { temporaryPassword } = await resetUserPassword(member.id, org.id)
    const s = await session(member.email, temporaryPassword)
    expect((await refresh(s.refreshToken)).statusCode).toBe(200)
  })

  it('Redis down before the reset: nothing changes, so trying again works', async () => {
    const { org, member } = await office()
    vi.spyOn(redis, 'set').mockRejectedValueOnce(new Error('down'))
    await expect(resetUserPassword(member.id, org.id)).rejects.toThrow('down')
    expect((await login(member.email, 'Test@1234')).statusCode).toBe(200)
  })

  it('Redis failing right after the reset is saved: the old tokens stop anyway', async () => {
    const { org, member } = await office()
    const s = await session(member.email)
    vi.spyOn(redis, 'smembers').mockRejectedValueOnce(new Error('down'))
    await expect(resetUserPassword(member.id, org.id)).rejects.toThrow('down')
    expect((await me(s.accessToken)).statusCode).toBe(401)
    expect((await refresh(s.refreshToken)).statusCode).toBe(401)
  })

  // Redis cannot remove the open sessions, so only the version saved in the database refuses them
  it('a new role ends the sessions even with Redis failing after it is saved', async () => {
    const { org, member } = await office()
    const s = await session(member.email)
    vi.spyOn(redis, 'smembers').mockRejectedValueOnce(new Error('down'))
    await expect(updateUser(member.id, org.id, { role: 'ORG_MEMBER' })).rejects.toThrow('down')
    expect((await refresh(s.refreshToken)).statusCode).toBe(401)
  })

  it('a staff member deactivated with Redis failing and reactivated later does not get the old session back', async () => {
    const { org, member } = await office()
    const s = await session(member.email)
    vi.spyOn(redis, 'smembers').mockRejectedValueOnce(new Error('down'))
    await expect(deleteUser(member.id, org.id)).rejects.toThrow('down')
    await prisma.user.update({ where: { id: member.id }, data: { isActive: true } })
    expect((await refresh(s.refreshToken)).statusCode).toBe(401)
  })

  it('another tab renewing between the password saved and the session updated is not signed out', async () => {
    const { member } = await office()
    const s = await session(member.email)
    const set = redis.set.bind(redis) as (...args: unknown[]) => Promise<'OK' | null>
    let otherTab: ReturnType<typeof refresh> | undefined
    let versionSaved: number | undefined
    vi.spyOn(redis, 'set').mockImplementation(async (...args: unknown[]) => {
      if (args[0] === `refresh:${s.refreshToken}`) {
        versionSaved = (await prisma.user.findUniqueOrThrow({ where: { id: member.id } })).sessionVersion
        otherTab = refresh(s.refreshToken)
        otherTab.then(() => undefined, () => undefined)
        // Long enough for the other tab to have read the session before this update
        await new Promise((resolve) => setTimeout(resolve, 80))
      }
      return set(...args)
    })
    const res = await app.inject({
      method: 'POST', url: '/auth/change-password', headers: { authorization: `Bearer ${s.accessToken}` },
      payload: { currentPassword: 'Test@1234', newPassword: 'Nova@12345', keepRefreshToken: s.refreshToken },
    })
    expect(res.statusCode).toBe(204)
    expect(versionSaved).toBe(1)
    expect((await otherTab)?.statusCode).toBe(200)
  })

  it('a stream ticket is as old as the token that asked for it', async () => {
    const { member } = await office()
    const s = await session(member.email)
    await pause()
    const res = await app.inject({ method: 'POST', url: '/stream/ticket', headers: { authorization: `Bearer ${s.accessToken}` } })
    const stored = JSON.parse((await redis.get(`sse-ticket:${res.json().ticket}`))!) as { issuedAt: number }
    expect(stored.issuedAt).toBe(verifyAccessToken(s.accessToken).iatMs)
  })
})

// Two edits of the same person at once: the second one waits for the first and decides with what it saved,
// not with what it had read before
describe('duas edições ao mesmo tempo', () => {
  async function whileAnotherEdits(change: (tx: Prisma.TransactionClient) => Promise<unknown>, edit: () => Promise<unknown>) {
    let done: Promise<unknown> = Promise.resolve()
    await prisma.$transaction(async (tx) => {
      await change(tx)
      done = edit()
      done.catch(() => undefined)
      await vi.waitFor(async () => {
        const [{ n }] = await prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`
        expect(Number(n)).toBeGreaterThan(0)
      }, { timeout: 4_000, interval: 25 })
    }, { timeout: 10_000 })
    await done
  }

  it('putting back the role another admin just changed ends the sessions of the role in between', async () => {
    const { org, member } = await office()
    await whileAnotherEdits(
      (tx) => tx.user.update({ where: { id: member.id }, data: { role: 'ORG_MEMBER', sessionVersion: { increment: 1 } } }),
      () => updateUser(member.id, org.id, { role: 'ORG_MANAGER' }),
    )
    const after = await prisma.user.findUniqueOrThrow({ where: { id: member.id } })
    expect(after).toMatchObject({ role: 'ORG_MANAGER', sessionVersion: member.sessionVersion + 2 })
  })

  it('the same for the e-mail of a portal access', async () => {
    const { org } = await office()
    const { clientUser: cu } = await createTestClientUser(org.id)
    await whileAnotherEdits(
      (tx) => tx.clientUser.update({ where: { id: cu.id }, data: { email: 'outro@cliente.com', sessionVersion: { increment: 1 } } }),
      () => updateClientUser(cu.id, org.id, { email: cu.email }),
    )
    const after = await prisma.clientUser.findUniqueOrThrow({ where: { id: cu.id } })
    expect(after).toMatchObject({ email: cu.email, sessionVersion: cu.sessionVersion + 2 })
  })

  it('someone deactivated meanwhile is not edited', async () => {
    const { org, member } = await office()
    await expect(whileAnotherEdits(
      (tx) => tx.user.update({ where: { id: member.id }, data: { isActive: false } }),
      () => updateUser(member.id, org.id, { name: 'Outro nome' }),
    )).rejects.toMatchObject({ statusCode: 404 })
  })
})

describe('PATCH /auth/me', () => {
  const save = (accessToken: string, payload: object) => app.inject({ method: 'PATCH', url: '/auth/me', headers: { authorization: `Bearer ${accessToken}` }, payload })

  it('the phone is kept as everywhere else, and an empty one is removed', async () => {
    const { member } = await office()
    const { accessToken } = await session(member.email)
    expect((await save(accessToken, { name: '  Ana Ribeiro ', phone: '(82) 99999-1234' })).json()).toMatchObject({ name: 'Ana Ribeiro', phone: '5582999991234' })
    // Not sent: not touched
    expect((await save(accessToken, { name: 'Ana' })).json()).toMatchObject({ name: 'Ana', phone: '5582999991234' })
    expect((await save(accessToken, { phone: '' })).json()).toMatchObject({ phone: null })
    const nothing = await save(accessToken, { name: 'Ana Ribeiro', phone: null })
    expect(nothing.statusCode).toBe(200)
    expect(nothing.json()).toMatchObject({ name: 'Ana Ribeiro', phone: null })
  })

  it('an old phone that would not be accepted today does not hold the name', async () => {
    const { member } = await office()
    await prisma.user.update({ where: { id: member.id }, data: { phone: ' 9999-1234' } })
    const { accessToken } = await session(member.email)
    const res = await save(accessToken, { name: 'Ana Ribeiro', phone: ' 9999-1234' })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ name: 'Ana Ribeiro', phone: ' 9999-1234' })
    expect((await save(accessToken, { phone: '9999-1235' })).statusCode).toBe(400)
  })

  it('refuses what is not a phone, a blank name and texts without end', async () => {
    const { member } = await office()
    const { accessToken } = await session(member.email)
    for (const wrong of [{ phone: '1234' }, { phone: 'ligar depois' }, { name: '   ' }, { name: 'a'.repeat(201) }, { phone: '8'.repeat(41) }]) {
      expect((await save(accessToken, wrong)).statusCode).toBe(400)
    }
  })
})
