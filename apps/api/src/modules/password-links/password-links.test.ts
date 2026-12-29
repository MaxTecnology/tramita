import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { app } from '@/test/setup'
import { prisma } from '@/lib/prisma'
import { redis } from '@/lib/redis'
import * as mailer from '@/lib/mailer'
import * as maximizebot from '@/lib/maximizebot'
import { deliverPasswordReset, holdInvite, takeInviteTurn } from './password-links.service'
import * as resetQueue from './password-reset.queue'
import { createTestPlan, createTestOrg, createTestUser, createTestClient, createTestDepartment, createTestClientUser, grantClientAccess, serveClientDepartment, getAuthHeader } from '@/test/helpers'

let mails: { to: string; subject: string; text: string }[] = []
let whats: { number: string; body: string }[] = []
beforeEach(() => {
  mails = []
  whats = []
  vi.spyOn(mailer, 'sendEmail').mockImplementation(async (to: string, subject: string, text: string) => { mails.push({ to, subject, text }) })
  vi.spyOn(maximizebot, 'sendWhatsApp').mockImplementation(async (_token: string, payload: { number: string; body: string }) => { whats.push(payload) })
  // No worker in tests: the queued reset is processed right away (the worker runs the same function)
  queued = []
  vi.spyOn(resetQueue, 'enqueuePasswordReset').mockImplementation(async (email: string) => {
    queued.push(email)
    await deliverPasswordReset(email)
  })
})
let queued: string[] = []
afterEach(() => { vi.restoreAllMocks() })

const linkIn = (text: string) => decodeURIComponent(/token=([A-Za-z0-9_-]+)/.exec(text)?.[1] ?? '')
const post = (url: string, payload?: object, auth?: string) => app.inject({ method: 'POST', url, payload, headers: auth ? { authorization: auth } : {} })

async function office() {
  const org = await createTestOrg((await createTestPlan()).id)
  const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
  const dept = await createTestDepartment(org.id)
  return { org, dept, admin, adminAuth: await getAuthHeader(admin.email, 'Test@1234') }
}
// "Forgot my password" sends after answering: wait for the messages to land
const settle = () => new Promise((r) => setTimeout(r, 300))

describe('convite da equipe', () => {
  it('creating with an invite sends the link and no password; the link sets the password and signs in', async () => {
    const o = await office()
    const res = await post('/users', { name: 'Ana Souza', email: 'ana@exemplo.com', role: 'ORG_MEMBER', departmentIds: [o.dept.id] }, o.adminAuth)
    expect(res.statusCode).toBe(201)
    expect(res.json()).not.toHaveProperty('temporaryPassword')
    expect(res.json().invite).toEqual({ email: true, whatsapp: false })
    expect(mails).toHaveLength(1)
    expect(mails[0].to).toBe('ana@exemplo.com')
    const token = linkIn(mails[0].text)

    const look = await post('/auth/password/token/inspect', { token })
    expect(look.statusCode).toBe(200)
    expect(look.json()).toEqual({ kind: 'INVITE', firstName: 'Ana' })

    const use = await post('/auth/password/token', { token, password: 'Nova@Senha1' })
    expect(use.statusCode).toBe(200)
    expect(use.json()).toHaveProperty('accessToken')
    expect((await post('/auth/login', { email: 'ana@exemplo.com', password: 'Nova@Senha1' })).statusCode).toBe(200)
    // single use
    expect((await post('/auth/password/token', { token, password: 'Outra@Senha2' })).statusCode).toBe(410)
  })

  it('"generate password now" still works as before (no link)', async () => {
    const o = await office()
    const res = await post('/users', { name: 'Bia', email: 'bia@exemplo.com', role: 'ORG_MEMBER', departmentIds: [o.dept.id], access: 'password' }, o.adminAuth)
    expect(res.json()).toHaveProperty('temporaryPassword')
    expect(mails).toHaveLength(0)
  })

  it('resending replaces the previous link; the list says the invite is pending until it is used', async () => {
    const o = await office()
    const { id } = (await post('/users', { name: 'Caio', email: 'caio@exemplo.com', role: 'ORG_MEMBER', departmentIds: [o.dept.id] }, o.adminAuth)).json() as { id: string }
    const first = linkIn(mails[0].text)
    expect((await post(`/users/${id}/invite`, {}, o.adminAuth)).statusCode).toBe(200)
    const second = linkIn(mails[1].text)
    expect((await post('/auth/password/token/inspect', { token: first })).statusCode).toBe(410)
    const list = (await app.inject({ method: 'GET', url: '/users', headers: { authorization: o.adminAuth } })).json() as { id: string; invitePending: boolean }[]
    expect(list.find((u) => u.id === id)?.invitePending).toBe(true)
    await post('/auth/password/token', { token: second, password: 'Nova@Senha1' })
    const after = (await app.inject({ method: 'GET', url: '/users', headers: { authorization: o.adminAuth } })).json() as { id: string; invitePending: boolean }[]
    expect(after.find((u) => u.id === id)?.invitePending).toBe(false)
  })

  it('only the admin resends, and only to someone of the office', async () => {
    const o = await office()
    const other = await office()
    const member = await createTestUser(o.org.id, { role: 'ORG_MEMBER' })
    const stranger = await createTestUser(other.org.id, { role: 'ORG_MEMBER' })
    expect((await post(`/users/${member.id}/invite`, {}, await getAuthHeader(member.email, 'Test@1234'))).statusCode).toBe(403)
    expect((await post(`/users/${stranger.id}/invite`, {}, o.adminAuth)).statusCode).toBe(404)
  })
})

describe('convite do portal', () => {
  it('a portal user without a password gets the invite by e-mail and WhatsApp (when the office has it on)', async () => {
    const o = await office()
    await prisma.notificationConfig.create({ data: { organizationId: o.org.id, whatsappEnabled: true, maximizebotToken: 'Bearer x' } })
    const client = await createTestClient(o.org.id)
    await serveClientDepartment(client.id, o.dept.id, o.admin.id)
    const res = await post('/client-users', { name: 'Financeiro ACME', email: 'fin@acme.com', phone: '5582999990000', accesses: [{ clientId: client.id, departmentId: o.dept.id }] }, o.adminAuth)
    expect(res.statusCode).toBe(201)
    expect(res.json().invite).toEqual({ email: true, whatsapp: true })
    expect(whats[0].number).toBe('5582999990000')
    expect(linkIn(whats[0].body)).toBe(linkIn(mails[0].text))
    const token = linkIn(mails[0].text)
    expect((await post('/auth/password/token/inspect', { token })).json()).toEqual({ kind: 'INVITE', firstName: 'Financeiro' })
    const session = (await post('/auth/password/token', { token, password: 'Portal@2026' })).json() as { user: { role: string } }
    expect(session.user.role).toBe('CLIENT')
  })

  it('a name that looks like a link (or is not a name) never goes into the message: the greeting drops it', async () => {
    const o = await office()
    await prisma.notificationConfig.create({ data: { organizationId: o.org.id, whatsappEnabled: true, maximizebotToken: 'Bearer x' } })
    const client = await createTestClient(o.org.id)
    await serveClientDepartment(client.id, o.dept.id, o.admin.id)
    const people = [
      { name: 'golpe.com/pix Ana', email: 'a@acme.com' },
      { name: 'https://x.co', email: 'b@acme.com' },
      { name: 'Ação-Ü D\'Ávila', email: 'c@acme.com' },
    ]
    for (const p of people) {
      const res = await post('/client-users', { ...p, phone: '5582999990000', accesses: [{ clientId: client.id, departmentId: o.dept.id }] }, o.adminAuth)
      expect(res.statusCode).toBe(201)
    }
    expect(mails.map((m) => m.text.split('\n')[0])).toEqual(['Olá!', 'Olá!', 'Olá, Ação-Ü!'])
    expect(whats.map((w) => w.body)).not.toContainEqual(expect.stringContaining('golpe.com'))
    const token = linkIn(mails[0].text)
    expect((await post('/auth/password/token/inspect', { token })).json()).toEqual({ kind: 'INVITE', firstName: '' })
  })

  it('a portal user added in the client form without a password gets the invite', async () => {
    const o = await office()
    const res = await post('/clients', {
      name: 'Fulano', codigo: 'C-1', clientType: 'PF', cpf: '529.982.247-25', estado: 'SE', ibgeCityCode: 2800308,
      departments: [{ departmentId: o.dept.id, responsibleUserId: o.admin.id }],
      clientUsers: [{ name: 'Contato Fulano', email: 'contato@fulano.com', departmentIds: [o.dept.id] }],
    }, o.adminAuth)
    expect(res.statusCode).toBe(201)
    expect(mails.map((m) => m.to)).toEqual(['contato@fulano.com'])
    expect((await post('/auth/password/token/inspect', { token: linkIn(mails[0].text) })).json().firstName).toBe('Contato')
  })

  it('a manager resends a portal invite', async () => {
    const o = await office()
    const manager = await createTestUser(o.org.id, { role: 'ORG_MANAGER' })
    const { clientUser } = await createTestClientUser(o.org.id, { neverSetPassword: true })
    await holdInvite({ clientUserId: clientUser.id })
    const res = await post(`/client-users/${clientUser.id}/invite`, {}, await getAuthHeader(manager.email, 'Test@1234'))
    expect(res.statusCode).toBe(200)
    expect(mails[0].to).toBe(clientUser.email)
  })
})

describe('cliente desativado não recebe convite', () => {
  async function deactivated() {
    const o = await office()
    const client = await createTestClient(o.org.id)
    await serveClientDepartment(client.id, o.dept.id, o.admin.id)
    await createTestClientUser(o.org.id).then(({ clientUser }) => grantClientAccess(clientUser.id, client.id, o.dept.id))
    await prisma.client.update({ where: { id: client.id }, data: { isActive: false } })
    const accesses = [{ clientId: client.id, departmentId: o.dept.id }]
    const added = await post('/client-users', { name: 'Bruno', email: 'bruno@acme.com', accesses }, o.adminAuth)
    return { ...o, client, accesses, added }
  }

  it('someone added meanwhile waits (pending, and not as a failure), and gets it when the client is reactivated', async () => {
    const c = await deactivated()
    const bruno = c.added.json() as { id: string }
    expect(c.added.statusCode).toBe(201)
    expect(bruno).toMatchObject({ invitePending: true, inviteSent: false })
    expect(bruno).not.toHaveProperty('invite')
    await app.inject({ method: 'PATCH', url: `/client-users/${bruno.id}`, headers: { authorization: c.adminAuth }, payload: { email: 'novo@acme.com' } })
    const resent = await post(`/client-users/${bruno.id}/invite`, undefined, c.adminAuth)
    expect(resent.statusCode).toBe(409)
    expect(resent.json()).toMatchObject({ message: expect.stringContaining('Cliente desativado') as string })
    expect([mails, whats]).toEqual([[], []])

    expect((await post(`/clients/${c.client.id}/reactivate`, undefined, c.adminAuth)).statusCode).toBe(200)
    expect(mails.map((m) => m.to)).toEqual(['novo@acme.com'])
  })

  it('someone else is inviting the person at that moment: one invite, not two', async () => {
    const c = await deactivated()
    await takeInviteTurn({ clientUserId: (c.added.json() as { id: string }).id })
    await post(`/clients/${c.client.id}/reactivate`, undefined, c.adminAuth)
    expect(mails).toEqual([])
  })

  it('who also follows an active client is invited as always, and not again when the other one comes back', async () => {
    const c = await deactivated()
    const other = await createTestClient(c.org.id)
    await serveClientDepartment(other.id, c.dept.id, c.admin.id)
    await post('/client-users', { name: 'Carla', email: 'carla@acme.com', accesses: [...c.accesses, { clientId: other.id, departmentId: c.dept.id }] }, c.adminAuth)
    expect(mails.map((m) => m.to)).toEqual(['carla@acme.com'])
    await post(`/clients/${c.client.id}/reactivate`, undefined, c.adminAuth)
    expect(mails.filter((m) => m.to === 'carla@acme.com')).toHaveLength(1)
  })
})

describe('esqueci minha senha', () => {
  it('always answers the same; a known e-mail gets a reset link that ends the old sessions', async () => {
    const o = await office()
    const client = await createTestClient(o.org.id)
    const { clientUser, password } = await createTestClientUser(o.org.id)
    await grantClientAccess(clientUser.id, client.id, o.dept.id)
    const old = (await post('/auth/login', { email: clientUser.email, password })).json() as { refreshToken: string }

    const unknown = await post('/auth/password/forgot', { email: 'ninguem@nada.com' })
    const known = await post('/auth/password/forgot', { email: clientUser.email.toUpperCase() })
    expect(unknown.statusCode).toBe(202)
    expect(known.statusCode).toBe(202)
    expect(known.json()).toEqual(unknown.json())
    await vi.waitFor(() => expect(mails).toHaveLength(1))
    await settle()
    expect(mails).toHaveLength(1)
    const token = linkIn(mails[0].text)
    expect((await post('/auth/password/token/inspect', { token })).json().kind).toBe('RESET')

    const used = await post('/auth/password/token', { token, password: 'Nova@Senha1' })
    expect(used.statusCode).toBe(200)
    expect((await post('/auth/refresh', { refreshToken: old.refreshToken })).statusCode).toBe(401)
    expect((await post('/auth/refresh', { refreshToken: used.json().refreshToken })).statusCode).toBe(200)
    expect((await post('/auth/login', { email: clientUser.email, password })).statusCode).toBe(401)
  })

  it.each([
    ['deactivated', { isActive: false }],
    ['sessions ended by another change', { sessionVersion: { increment: 1 } }],
  ])('%s right after the password is saved: no session is given', async (_case, data) => {
    const o = await office()
    const { clientUser } = await createTestClientUser(o.org.id)
    await post('/auth/password/forgot', { email: clientUser.email })
    await vi.waitFor(() => expect(mails).toHaveLength(1))
    const token = linkIn(mails[0].text)
    // The office changes the person while the old sessions are being ended
    const smembers = redis.smembers.bind(redis)
    vi.spyOn(redis, 'smembers').mockImplementationOnce(async (key) => {
      await prisma.clientUser.update({ where: { id: clientUser.id }, data })
      return smembers(key)
    })
    const res = await post('/auth/password/token', { token, password: 'Nova@Senha1' })
    expect(res.statusCode).toBe(401)
    expect(res.json().accessToken).toBeUndefined()
  })

  it('a deactivated person gets nothing, and a link of someone deactivated meanwhile stops working', async () => {
    const o = await office()
    const gone = await createTestUser(o.org.id, { role: 'ORG_MEMBER' })
    await prisma.user.update({ where: { id: gone.id }, data: { isActive: false } })
    await post('/auth/password/forgot', { email: gone.email })
    await settle()
    expect(mails).toHaveLength(0)

    const ana = await createTestUser(o.org.id, { role: 'ORG_MEMBER' })
    await post('/auth/password/forgot', { email: ana.email })
    await vi.waitFor(() => expect(mails).toHaveLength(1))
    const token = linkIn(mails[0].text)
    await prisma.user.update({ where: { id: ana.id }, data: { isActive: false } })
    expect((await post('/auth/password/token', { token, password: 'Nova@Senha1' })).statusCode).toBe(410)
  })

  it('an expired link and a weak password are refused, saying why', async () => {
    const o = await office()
    const ana = await createTestUser(o.org.id, { role: 'ORG_MEMBER' })
    await post('/auth/password/forgot', { email: ana.email })
    await vi.waitFor(() => expect(mails).toHaveLength(1))
    const token = linkIn(mails[0].text)
    const weak = await post('/auth/password/token', { token, password: 'fraca' })
    expect(weak.statusCode).toBe(400)
    expect(weak.json().message).toBe('Use pelo menos 8 caracteres')
    await prisma.passwordLink.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } })
    const expired = await post('/auth/password/token', { token, password: 'Nova@Senha1' })
    expect(expired.statusCode).toBe(410)
    expect(expired.json().message).toMatch(/não vale mais/)
  })

  it('the same e-mail cannot be flooded with reset messages', async () => {
    const o = await office()
    const ana = await createTestUser(o.org.id, { role: 'ORG_MEMBER' })
    for (let i = 0; i < 6; i++) await post('/auth/password/forgot', { email: ana.email })
    await vi.waitFor(() => expect(mails).toHaveLength(3))
    await settle()
    expect(mails).toHaveLength(3)
  })
})

describe('revisão de segurança', () => {
  it('a new reset request does not kill the link already sent (nobody can invalidate yours by asking again)', async () => {
    const o = await office()
    const ana = await createTestUser(o.org.id, { role: 'ORG_MEMBER' })
    await post('/auth/password/forgot', { email: ana.email })
    await vi.waitFor(() => expect(mails).toHaveLength(1))
    await post('/auth/password/forgot', { email: ana.email })
    await vi.waitFor(() => expect(mails).toHaveLength(2))
    expect((await post('/auth/password/token/inspect', { token: linkIn(mails[0].text) })).statusCode).toBe(200)
  })

  it('requests from other addresses do not use up the budget of the person asking', async () => {
    const o = await office()
    const ana = await createTestUser(o.org.id, { role: 'ORG_MEMBER' })
    for (let i = 0; i < 3; i++) await app.inject({ method: 'POST', url: '/auth/password/forgot', payload: { email: ana.email }, remoteAddress: '10.0.0.9' })
    await vi.waitFor(() => expect(mails).toHaveLength(3))
    await post('/auth/password/forgot', { email: ana.email })
    await vi.waitFor(() => expect(mails).toHaveLength(4))
  })

  it('changing the e-mail closes the open invite and sends a new one to the new address', async () => {
    const o = await office()
    const { id } = (await post('/users', { name: 'Caio', email: 'errado@exemplo.com', role: 'ORG_MEMBER', departmentIds: [o.dept.id] }, o.adminAuth)).json() as { id: string }
    const old = linkIn(mails[0].text)
    const res = await app.inject({ method: 'PATCH', url: `/users/${id}`, headers: { authorization: o.adminAuth }, payload: { email: 'certo@exemplo.com' } })
    expect(res.statusCode).toBe(200)
    expect((await post('/auth/password/token/inspect', { token: old })).statusCode).toBe(410)
    expect(mails.at(-1)?.to).toBe('certo@exemplo.com')
  })

  it('the same for a portal user', async () => {
    const o = await office()
    const { clientUser } = await createTestClientUser(o.org.id, { neverSetPassword: true })
    await holdInvite({ clientUserId: clientUser.id })
    await post(`/client-users/${clientUser.id}/invite`, {}, o.adminAuth)
    const old = linkIn(mails[0].text)
    await app.inject({ method: 'PATCH', url: `/client-users/${clientUser.id}`, headers: { authorization: o.adminAuth }, payload: { email: 'novo-portal@exemplo.com' } })
    expect((await post('/auth/password/token/inspect', { token: old })).statusCode).toBe(410)
    expect(mails.at(-1)?.to).toBe('novo-portal@exemplo.com')
  })

  it('resending to someone who already has a password is refused', async () => {
    const o = await office()
    const ana = await createTestUser(o.org.id, { role: 'ORG_MEMBER' })
    const res = await post(`/users/${ana.id}/invite`, {}, o.adminAuth)
    expect(res.statusCode).toBe(409)
    expect(mails).toHaveLength(0)
  })

  it('someone created deactivated shows the invite pending and gets it when reactivated', async () => {
    const o = await office()
    const client = await createTestClient(o.org.id)
    await serveClientDepartment(client.id, o.dept.id, o.admin.id)
    await createTestClientUser(o.org.id).then(({ clientUser }) => grantClientAccess(clientUser.id, client.id, o.dept.id))
    const { id } = (await post('/client-users', { name: 'Depois', email: 'depois@acme.com', isActive: false, accesses: [{ clientId: client.id, departmentId: o.dept.id }] }, o.adminAuth)).json() as { id: string }
    expect(mails).toHaveLength(0)
    const list = (await app.inject({ method: 'GET', url: '/client-users', headers: { authorization: o.adminAuth } })).json() as { id: string; invitePending: boolean }[]
    expect(list.find((u) => u.id === id)?.invitePending).toBe(true)
    await app.inject({ method: 'PATCH', url: `/client-users/${id}`, headers: { authorization: o.adminAuth }, payload: { isActive: true } })
    expect(mails.map((m) => m.to)).toEqual(['depois@acme.com'])
  })

  it('changing your own password closes a reset link still open', async () => {
    const o = await office()
    const ana = await createTestUser(o.org.id, { role: 'ORG_MEMBER' })
    await post('/auth/password/forgot', { email: ana.email })
    await vi.waitFor(() => expect(mails).toHaveLength(1))
    const auth = await getAuthHeader(ana.email, 'Test@1234')
    expect((await post('/auth/change-password', { currentPassword: 'Test@1234', newPassword: 'Nova@Senha9' }, auth)).statusCode).toBe(204)
    expect((await post('/auth/password/token/inspect', { token: linkIn(mails[0].text) })).statusCode).toBe(410)
  })

  it('the admin resetting the password closes the pending invite', async () => {
    const o = await office()
    const { id } = (await post('/users', { name: 'Caio', email: 'caio3@exemplo.com', role: 'ORG_MEMBER', departmentIds: [o.dept.id] }, o.adminAuth)).json() as { id: string }
    await post(`/users/${id}/reset-password`, {}, o.adminAuth)
    const list = (await app.inject({ method: 'GET', url: '/users', headers: { authorization: o.adminAuth } })).json() as { id: string; invitePending: boolean }[]
    expect(list.find((u) => u.id === id)?.invitePending).toBe(false)
  })

  it('a staff phone typed with punctuation reaches WhatsApp as digits', async () => {
    const o = await office()
    await prisma.notificationConfig.create({ data: { organizationId: o.org.id, whatsappEnabled: true, maximizebotToken: 'Bearer x' } })
    await post('/users', { name: 'Fone', email: 'fone@exemplo.com', phone: '(82) 99999-1234', role: 'ORG_MEMBER', departmentIds: [o.dept.id] }, o.adminAuth)
    expect(whats[0]?.number).toBe('5582999991234')
  })

  it('resending the same invite right away waits a minute', async () => {
    const o = await office()
    const { id } = (await post('/users', { name: 'Caio', email: 'caio2@exemplo.com', role: 'ORG_MEMBER', departmentIds: [o.dept.id] }, o.adminAuth)).json() as { id: string }
    expect((await post(`/users/${id}/invite`, {}, o.adminAuth)).statusCode).toBe(200)
    const again = await post(`/users/${id}/invite`, {}, o.adminAuth)
    expect(again.statusCode).toBe(429)
    expect(again.json().message).toMatch(/Aguarde/)
  })

  it('a WhatsApp failure is logged without the link nor the office token', async () => {
    const o = await office()
    await prisma.notificationConfig.create({ data: { organizationId: o.org.id, whatsappEnabled: true, maximizebotToken: 'Bearer segredo-do-escritorio' } })
    vi.mocked(maximizebot.sendWhatsApp).mockRejectedValue(Object.assign(new Error('Request failed'), { config: { headers: { Authorization: 'Bearer segredo-do-escritorio' }, data: 'token=abc' }, response: { status: 500 } }))
    const logged: unknown[] = []
    const { logger } = await import('@/lib/logger')
    vi.spyOn(logger, 'error').mockImplementation(((obj: unknown) => { logged.push(obj) }) as typeof logger.error)
    const client = await createTestClient(o.org.id)
    await serveClientDepartment(client.id, o.dept.id, o.admin.id)
    const res = await post('/client-users', { name: 'Fin', email: 'fin2@acme.com', phone: '5582999990000', accesses: [{ clientId: client.id, departmentId: o.dept.id }] }, o.adminAuth)
    expect(res.json().invite).toEqual({ email: true, whatsapp: false })
    expect(logged).toHaveLength(1)
    expect(JSON.stringify(logged)).not.toMatch(/segredo|token=/)
  })
})

describe('esqueci minha senha pela fila', () => {
  it('the request only queues the e-mail (the worker sends it), within the budget', async () => {
    const o = await office()
    const ana = await createTestUser(o.org.id, { role: 'ORG_MEMBER' })
    await post('/auth/password/forgot', { email: ana.email })
    // A fresh address: the per-e-mail budget lives in Redis and other tests use "ninguem@nada.com"
    const unknown = `ninguem-${Date.now()}@nada.com`
    await post('/auth/password/forgot', { email: unknown })
    expect(queued).toEqual([ana.email, unknown])
  })

  it('a failed e-mail makes the job fail, so the queue tries again', async () => {
    const o = await office()
    const ana = await createTestUser(o.org.id, { role: 'ORG_MEMBER' })
    vi.mocked(mailer.sendEmail).mockRejectedValueOnce(new Error('Resend fora do ar'))
    await expect(deliverPasswordReset(ana.email)).rejects.toThrow()
    await deliverPasswordReset(ana.email)
    expect(mails.map((m) => m.to)).toEqual([ana.email])
  })

  it('an unknown e-mail is a job that does nothing (no error, no retry)', async () => {
    await expect(deliverPasswordReset('ninguem@nada.com')).resolves.toBeUndefined()
    expect(mails).toHaveLength(0)
  })

  it('the queue keeps the job and retries with backoff', async () => {
    vi.mocked(resetQueue.enqueuePasswordReset).mockRestore()
    const add = vi.spyOn(resetQueue.passwordResetQueue, 'add').mockResolvedValue({} as never)
    await resetQueue.enqueuePasswordReset('ana@exemplo.com')
    expect(add).toHaveBeenCalledWith('reset', { email: 'ana@exemplo.com' }, expect.objectContaining({ attempts: 5, backoff: { type: 'exponential', delay: 30_000 } }))
  })
})

describe('nova tentativa do esqueci minha senha', () => {
  it('a retry sends only to whoever did not get it yet (one e-mail per person, not per attempt)', async () => {
    const o = await office()
    const email = `mesmo-${Date.now()}@exemplo.com`
    await createTestUser(o.org.id, { role: 'ORG_MEMBER', email })
    await createTestClientUser(o.org.id, { email })
    // The first attempt: one of the two sends fails
    vi.mocked(mailer.sendEmail)
      .mockImplementationOnce(async (to: string, subject: string, text: string) => { mails.push({ to, subject, text }) })
      .mockRejectedValueOnce(new Error('Resend oscilou'))
    const job = { data: { email } as { email: string; sent?: string[] }, updateData: async (d: { email: string; sent?: string[] }) => { job.data = d } }
    await expect(resetQueue.processPasswordResetJob(job)).rejects.toThrow()
    expect(mails).toHaveLength(1)
    // The retry: only the one that failed
    await resetQueue.processPasswordResetJob(job)
    expect(mails).toHaveLength(2)
    expect(job.data.sent).toHaveLength(2)
  })
})

describe('validade dos links (texto das telas)', () => {
  it('is public and follows the env, so the screens never promise a different time', async () => {
    vi.stubEnv('INVITE_LINK_TTL_HOURS', '72')
    vi.stubEnv('RESET_LINK_TTL_MINUTES', '30')
    try {
      const res = await app.inject({ method: 'GET', url: '/auth/password/link-validity' })
      expect(res.statusCode).toBe(200)
      expect(res.json()).toEqual({ inviteHours: 72, resetMinutes: 30 })
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('falls back to 48 hours and 60 minutes', async () => {
    const res = await app.inject({ method: 'GET', url: '/auth/password/link-validity' })
    expect(res.json()).toEqual({ inviteHours: 48, resetMinutes: 60 })
  })
})

describe('novas tentativas do "esqueci minha senha"', () => {
  it('spread over minutes, not seconds: a mail server down for a few minutes still gets the e-mail out', () => {
    const { attempts, backoff } = resetQueue.PASSWORD_RESET_JOB_OPTIONS
    expect(attempts).toBe(5)
    expect(backoff).toEqual({ type: 'exponential', delay: 30_000 })
    // Waits between the 5 attempts: 30s, 1min, 2min, 4min
    const totalWait = [0, 1, 2, 3].reduce((sum, i) => sum + backoff.delay * 2 ** i, 0)
    expect(totalWait).toBe(7.5 * 60_000)
  })
})

describe('quem nunca criou senha', () => {
  it('stays "invite pending" and can be resent even if the old invite link is gone', async () => {
    const o = await office()
    const { clientUser } = await createTestClientUser(o.org.id, { neverSetPassword: true })
    const list = await app.inject({ method: 'GET', url: `/client-users/${clientUser.id}`, headers: { authorization: o.adminAuth } })
    expect(list.json().invitePending).toBe(true)
    const res = await post(`/client-users/${clientUser.id}/invite`, {}, o.adminAuth)
    expect(res.statusCode).toBe(200)
    expect(mails[0].to).toBe(clientUser.email)
  })

  it('creating the password through the link records it: no longer pending, no resend', async () => {
    const o = await office()
    const { clientUser } = await createTestClientUser(o.org.id, { neverSetPassword: true })
    await post(`/client-users/${clientUser.id}/invite`, {}, o.adminAuth)
    expect((await post('/auth/password/token', { token: linkIn(mails[0].text), password: 'Nova@Senha2026' })).statusCode).toBe(200)
    const saved = await prisma.clientUser.findUniqueOrThrow({ where: { id: clientUser.id } })
    expect(saved.passwordSetAt).not.toBeNull()
    expect((await post(`/client-users/${clientUser.id}/invite`, {}, o.adminAuth)).statusCode).toBe(409)
  })

  it('a person created with a password typed by the office is not pending', async () => {
    const o = await office()
    const { clientUser } = await createTestClientUser(o.org.id)
    const res = await app.inject({ method: 'GET', url: `/client-users/${clientUser.id}`, headers: { authorization: o.adminAuth } })
    expect(res.json().invitePending).toBe(false)
  })
})

// Both touch the person and their links: in opposite orders, the two would lock each other out
it('someone editing the person while they set the password through the link: one waits, none breaks', async () => {
  const { adminAuth: auth, dept } = await office()
  const created = (await post('/users', { name: 'Carla Dias', email: 'carla@esc.com', role: 'ORG_MEMBER', departmentIds: [dept.id] }, auth)).json() as { id: string }
  await settle()
  const token = linkIn(mails[0].text)
  let use: ReturnType<typeof post> | undefined
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${created.id} FOR UPDATE`
    use = post('/auth/password/token', { token, password: 'Nova@Senha1' })
    use.catch(() => undefined)
    await vi.waitFor(async () => {
      const [{ n }] = await prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`
      expect(Number(n)).toBeGreaterThan(0)
    }, { timeout: 4_000, interval: 25 })
    await tx.passwordLink.deleteMany({ where: { userId: created.id, usedAt: null } })
  }, { timeout: 10_000 })
  expect((await use!).statusCode).toBe(410)
})

// Sending the invite again drops the open link and writes a new one, which points to the person
it('the invite sent again while the person sets the password through the old link: one waits, none breaks', async () => {
  const { adminAuth: auth, dept } = await office()
  const created = (await post('/users', { name: 'Carla Dias', email: 'carla@esc.com', role: 'ORG_MEMBER', departmentIds: [dept.id] }, auth)).json() as { id: string }
  await settle()
  const token = linkIn(mails[0].text)
  let use: ReturnType<typeof post> | undefined
  await prisma.$transaction(async (tx) => {
    await tx.passwordLink.deleteMany({ where: { userId: created.id, usedAt: null } })
    use = post('/auth/password/token', { token, password: 'Nova@Senha1' })
    use.catch(() => undefined)
    await vi.waitFor(async () => {
      const [{ n }] = await prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`
      expect(Number(n)).toBeGreaterThan(0)
    }, { timeout: 4_000, interval: 25 })
    await tx.passwordLink.create({ data: { userId: created.id, kind: 'INVITE', tokenHash: 'new-invite', expiresAt: new Date(Date.now() + 60_000) } })
  }, { timeout: 10_000 })
  expect((await use!).statusCode).toBe(410)
  expect(await prisma.passwordLink.count({ where: { tokenHash: 'new-invite', usedAt: null } })).toBe(1)
})
