import { vi, type MockInstance } from 'vitest'
import { randomBytes } from 'node:crypto'
import { Resend } from 'resend'
import { app } from '@/test/setup'
import { prisma } from '@/lib/prisma'
import {
  createTestClient, createTestClientUser, createTestDepartment, createTestOrg, createTestPlan, createTestUser,
  getAuthHeader, grantClientAccess, serveClientDepartment,
} from '@/test/helpers'
import * as passwordLinks from '@/modules/password-links/password-links.service'
import { countNeverInvited, processPendingInvites } from './pending-invites'
import { pendingInvitesJobId, pendingInvitesQueue, requestPendingInvites } from './pending-invites.queue'

process.env.INVITE_BATCH_INTERVAL_MS = '0'

async function setup(role: 'ORG_ADMIN' | 'ORG_MEMBER' = 'ORG_ADMIN') {
  const plan = await createTestPlan()
  const org = await createTestOrg(plan.id)
  const user = await createTestUser(org.id, { role })
  const department = await createTestDepartment(org.id)
  const client = await createTestClient(org.id)
  await serveClientDepartment(client.id, department.id, user.id)
  const auth = await getAuthHeader(user.email, 'Test@1234')
  return { org, user, department, client, auth }
}

type Setup = Awaited<ReturnType<typeof setup>>

async function contact(s: Setup, opts: { neverSetPassword?: boolean; isActive?: boolean; clientId?: string } = {}) {
  const { clientUser } = await createTestClientUser(s.org.id, { neverSetPassword: opts.neverSetPassword ?? true, isActive: opts.isActive })
  await grantClientAccess(clientUser.id, opts.clientId ?? s.client.id, s.department.id)
  return clientUser
}

async function invited(clientUserId: string, deliveredAt: Date | null = new Date()) {
  await prisma.passwordLink.create({
    data: { kind: 'INVITE', clientUserId, tokenHash: randomBytes(16).toString('hex'), expiresAt: new Date(Date.now() + 3_600_000), deliveredAt },
  })
}

function sendPending(auth: string, payload: Record<string, string> = {}) {
  return app.inject({ method: 'POST', url: '/client-users/invites/send-pending', headers: { authorization: auth }, payload })
}

const orgsWithJobs: string[] = []

// Invites go out by e-mail: the provider is stubbed, so no test waits on the network (with the dummy key
// a real call is refused, and a slow refusal used to blow the 5 s test timeout).
let emailPost: MockInstance<Resend['post']>
beforeEach(() => {
  emailPost = vi.spyOn(Resend.prototype, 'post').mockResolvedValue({ data: { id: 'test-id' }, error: null, headers: null })
})

afterEach(async () => {
  vi.useRealTimers()
  delete process.env.INVITE_DAILY_LIMIT
  vi.restoreAllMocks()
  for (const id of orgsWithJobs.splice(0)) await (await pendingInvitesQueue.getJob(pendingInvitesJobId(id)))?.remove()
})

describe('never-invited contacts', () => {
  it('counts only active, never-invited contacts with at least one active client', async () => {
    const s = await setup()
    const inactiveClient = await createTestClient(s.org.id, { isActive: false })
    await serveClientDepartment(inactiveClient.id, s.department.id, s.user.id)
    await contact(s) // ✓ never invited
    await invited((await contact(s)).id) // invited, not accepted
    await contact(s, { neverSetPassword: false }) // created the password
    await contact(s, { isActive: false }) // deactivated
    await contact(s, { clientId: inactiveClient.id }) // only a deactivated client

    expect(await countNeverInvited(s.org.id)).toBe(1)
  })

  it('importId narrows to contacts of clients created by that import', async () => {
    const s = await setup()
    const imported = await createTestClient(s.org.id)
    await serveClientDepartment(imported.id, s.department.id, s.user.id)
    await contact(s, { clientId: imported.id })
    await contact(s) // client not from the import
    const clientImport = await prisma.clientImport.create({
      data: {
        organizationId: s.org.id, fileName: 'c.xlsx', status: 'DONE', totalRows: 1, readyRows: 1, skippedRows: 0, errorRows: 0, headers: [],
        rows: { create: [{ rowNumber: 2, status: 'CREATED', original: {}, problems: [], clientId: imported.id }] },
      },
    })

    expect(await countNeverInvited(s.org.id)).toBe(2)
    expect(await countNeverInvited(s.org.id, clientImport.id)).toBe(1)
  })
})

describe('POST /client-users/invites/send-pending', () => {
  it('answers how many will go and queues one job; 0 → no job', async () => {
    const add = vi.spyOn(pendingInvitesQueue, 'add').mockResolvedValue({} as never)
    const empty = await setup()
    const none = await sendPending(empty.auth)
    expect(none.statusCode).toBe(200)
    expect(none.json()).toEqual({ queued: 0, waiting: 0, dailyLimit: 500 })
    expect(add).not.toHaveBeenCalled()

    const s = await setup()
    await contact(s)
    await contact(s)
    const res = await sendPending(s.auth)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ queued: 2, waiting: 0, dailyLimit: 500 })
    expect(add).toHaveBeenCalledTimes(1)
    expect(add.mock.calls[0][1]).toEqual({ organizationId: s.org.id })
    expect(add.mock.calls[0][2]).toMatchObject({ jobId: `send-pending-${s.org.id}`, attempts: 3 })
  })

  it('a second request while the job waits is 409', async () => {
    const s = await setup()
    await contact(s)
    orgsWithJobs.push(s.org.id)

    expect((await sendPending(s.auth)).statusCode).toBe(200)
    const again = await sendPending(s.auth)
    expect(again.statusCode).toBe(409)
    expect(again.json().message).toBe('Os convites já estão sendo enviados. Aguarde terminar.')
  })

  it('requestPendingInvites adds a real job to the BullMQ queue (id without ":")', async () => {
    const s = await setup()
    await contact(s)
    orgsWithJobs.push(s.org.id)

    expect(await requestPendingInvites(s.org.id)).toEqual({ queued: 1, waiting: 0, dailyLimit: 500 })

    const job = await pendingInvitesQueue.getJob(pendingInvitesJobId(s.org.id))
    expect(job?.data).toEqual({ organizationId: s.org.id })
    expect(pendingInvitesJobId(s.org.id)).not.toContain(':')
  })

  it('ORG_MEMBER gets 403', async () => {
    const s = await setup('ORG_MEMBER')
    expect((await sendPending(s.auth)).statusCode).toBe(403)
  })
})

describe('processPendingInvites', () => {
  it('processing sends one invite per person and a rerun sends nobody again', async () => {
    const s = await setup()
    const a = await contact(s)
    const b = await contact(s)
    await invited((await contact(s)).id) // already invited: not part of the batch
    const send = vi.spyOn(passwordLinks, 'sendInvite')

    expect(await processPendingInvites({ organizationId: s.org.id })).toBe(2)
    expect(send.mock.calls.map(([subject]) => subject).sort((x, y) => JSON.stringify(x).localeCompare(JSON.stringify(y))))
      .toEqual([{ clientUserId: a.id }, { clientUserId: b.id }].sort((x, y) => JSON.stringify(x).localeCompare(JSON.stringify(y))))
    expect(await prisma.passwordLink.count({ where: { clientUserId: { in: [a.id, b.id] }, kind: 'INVITE' } })).toBe(2)

    expect(await processPendingInvites({ organizationId: s.org.id })).toBe(0)
    expect(send).toHaveBeenCalledTimes(2)
    expect(emailPost).toHaveBeenCalledTimes(2)
  })
})

describe('inviteSent in the portal users list', () => {
  it('the list response has inviteSent and no _count', async () => {
    const s = await setup()
    await contact(s)
    const res = await app.inject({ method: 'GET', url: '/client-users', headers: { authorization: s.auth } })
    expect(res.statusCode).toBe(200)
    const [person] = res.json()
    expect(person).toHaveProperty('inviteSent', false)
    expect(person).toHaveProperty('invitePending', true)
    expect(person).not.toHaveProperty('_count')
  })

  it('the portal users list says inviteSent false before and true after', async () => {
    const s = await setup()
    const person = await contact(s)
    const list = async () => (await app.inject({ method: 'GET', url: '/client-users', headers: { authorization: s.auth } })).json()

    expect((await list()).find((p: { id: string }) => p.id === person.id).inviteSent).toBe(false)
    await processPendingInvites({ organizationId: s.org.id })
    expect((await list()).find((p: { id: string }) => p.id === person.id).inviteSent).toBe(true)
  })
})

describe('convite que não chegou (os dois canais falharam)', () => {
  it('a delivered invite marks the link; one whose e-mail failed (and no WhatsApp) stays "not sent" and in the batch', async () => {
    const s = await setup()
    const ok = await contact(s)
    const failed = await contact(s)
    emailPost.mockImplementation(async (_path, body) => {
      if (JSON.stringify(body).includes(failed.email)) throw new Error('provider down')
      return { data: { id: 'test-id' }, error: null, headers: null }
    })

    expect(await processPendingInvites({ organizationId: s.org.id })).toBe(2)

    const link = (clientUserId: string) => prisma.passwordLink.findFirstOrThrow({ where: { clientUserId, kind: 'INVITE' } })
    expect((await link(ok.id)).deliveredAt).not.toBeNull()
    expect((await link(failed.id)).deliveredAt).toBeNull()
    const list = (await app.inject({ method: 'GET', url: '/client-users', headers: { authorization: s.auth } })).json() as { id: string; inviteSent: boolean }[]
    expect(list.find((p) => p.id === failed.id)?.inviteSent).toBe(false)
    expect(list.find((p) => p.id === ok.id)?.inviteSent).toBe(true)
    expect(await countNeverInvited(s.org.id)).toBe(1)

    emailPost.mockResolvedValue({ data: { id: 'test-id' }, error: null, headers: null })
    expect(await processPendingInvites({ organizationId: s.org.id })).toBe(1)
    expect((await link(failed.id)).deliveredAt).not.toBeNull()
    expect(await countNeverInvited(s.org.id)).toBe(0)
  })
})

describe('teto diário de convites por escritório', () => {
  it('the batch takes only what fits in the day; the rest stays "never invited" for tomorrow', async () => {
    process.env.INVITE_DAILY_LIMIT = '3'
    const add = vi.spyOn(pendingInvitesQueue, 'add').mockResolvedValue({} as never)
    const s = await setup()
    await invited((await contact(s)).id) // delivered today: counts toward the limit
    for (let i = 0; i < 4; i++) await contact(s)

    expect(await requestPendingInvites(s.org.id)).toEqual({ queued: 2, waiting: 2, dailyLimit: 3 })
    expect(add).toHaveBeenCalledTimes(1)

    expect(await processPendingInvites({ organizationId: s.org.id })).toBe(2)
    expect(await countNeverInvited(s.org.id)).toBe(2)
    expect(await processPendingInvites({ organizationId: s.org.id })).toBe(0)
    expect(emailPost).toHaveBeenCalledTimes(2)
  })

  it('with the day used up nothing is queued and the answer says how many wait', async () => {
    process.env.INVITE_DAILY_LIMIT = '1'
    const add = vi.spyOn(pendingInvitesQueue, 'add').mockResolvedValue({} as never)
    const s = await setup()
    await invited((await contact(s)).id)
    await contact(s)

    const res = await sendPending(s.auth)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ queued: 0, waiting: 1, dailyLimit: 1 })
    expect(add).not.toHaveBeenCalled()
  })

  it('the day is the Brasília day; undelivered invites and other offices do not count', async () => {
    process.env.INVITE_DAILY_LIMIT = '2'
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-22T12:00:00Z'))
    const s = await setup()
    const other = await setup()
    await invited((await contact(s)).id, new Date('2026-12-22T02:59:00Z')) // 23:59 of the 21st in Brasília
    await invited((await contact(s)).id, new Date('2026-12-22T03:00:00Z')) // 00:00 of the 22nd: counts
    await invited((await contact(other)).id, new Date('2026-12-22T11:00:00Z')) // another office
    const failed = await contact(s)
    await invited(failed.id, null) // written, not delivered: still "never invited", not counted

    const add = vi.spyOn(pendingInvitesQueue, 'add').mockResolvedValue({} as never)
    await contact(s)
    expect(await requestPendingInvites(s.org.id)).toEqual({ queued: 1, waiting: 1, dailyLimit: 2 })
    expect(add).toHaveBeenCalledTimes(1)
  })

  it('an invite sent again to the same person counts again, although it replaces the earlier link', async () => {
    process.env.INVITE_DAILY_LIMIT = '3'
    vi.spyOn(pendingInvitesQueue, 'add').mockResolvedValue({} as never)
    const s = await setup()
    const person = await contact(s)
    await passwordLinks.sendInvite({ clientUserId: person.id })
    await passwordLinks.sendInvite({ clientUserId: person.id })
    await contact(s)
    await contact(s)

    expect(await prisma.passwordLink.count({ where: { clientUserId: person.id } })).toBe(1)
    expect(await requestPendingInvites(s.org.id)).toEqual({ queued: 1, waiting: 1, dailyLimit: 3 })
  })

  it('an invite that reached nobody does not count', async () => {
    process.env.INVITE_DAILY_LIMIT = '1'
    vi.spyOn(pendingInvitesQueue, 'add').mockResolvedValue({} as never)
    const s = await setup()
    const person = await contact(s)
    emailPost.mockRejectedValueOnce(new Error('provider down'))
    await passwordLinks.sendInvite({ clientUserId: person.id })

    expect(await requestPendingInvites(s.org.id)).toEqual({ queued: 1, waiting: 0, dailyLimit: 1 })
  })

  it('individual invites sent while the batch runs take its room: the day never passes the limit', async () => {
    process.env.INVITE_DAILY_LIMIT = '3'
    const s = await setup()
    const resent = await contact(s)
    await invited(resent.id)
    for (let i = 0; i < 3; i++) await contact(s)
    const real = passwordLinks.sendInvite
    let first = true
    vi.spyOn(passwordLinks, 'sendInvite').mockImplementation(async (subject) => {
      const result = await real(subject)
      if (first) {
        first = false
        await real({ clientUserId: resent.id })
        await real({ clientUserId: resent.id })
      }
      return result
    })

    expect(await processPendingInvites({ organizationId: s.org.id })).toBe(1)
    expect(emailPost).toHaveBeenCalledTimes(3)
    expect(await countNeverInvited(s.org.id)).toBe(2)
  })

  it('an invalid INVITE_DAILY_LIMIT falls back to 500', async () => {
    process.env.INVITE_DAILY_LIMIT = 'abc'
    vi.spyOn(pendingInvitesQueue, 'add').mockResolvedValue({} as never)
    const s = await setup()
    await contact(s)
    expect(await requestPendingInvites(s.org.id)).toEqual({ queued: 1, waiting: 0, dailyLimit: 500 })
  })
})
