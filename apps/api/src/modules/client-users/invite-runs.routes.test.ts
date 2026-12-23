import { vi } from 'vitest'
import { Resend } from 'resend'
import { app } from '@/test/setup'
import { prisma } from '@/lib/prisma'
import {
  createTestClient, createTestClientUser, createTestDepartment, createTestOrg, createTestPlan, createTestUser,
  getAuthHeader, grantClientAccess, serveClientDepartment,
} from '@/test/helpers'
import { sendInvite } from '@/modules/password-links/password-links.service'
import { inviteDailyLimit, invitesLeftToday } from '@/modules/password-links/portal-invite-budget'
import { adoptLegacyBatch, enqueueOpenRuns, inviteRunJobId, inviteRunsQueue, startInviteRunsTicker } from './pending-invites.queue'

const jobs: string[] = []
beforeEach(() => { vi.spyOn(Resend.prototype, 'post').mockResolvedValue({ data: { id: 'x' }, error: null, headers: null }) })
afterEach(async () => {
  vi.restoreAllMocks()
  delete process.env.INVITE_DAILY_LIMIT
  for (const id of jobs.splice(0)) await inviteRunsQueue.remove(id)
})

async function setup(role: 'ORG_ADMIN' | 'ORG_MANAGER' | 'ORG_MEMBER' = 'ORG_ADMIN') {
  const org = await createTestOrg((await createTestPlan()).id)
  const user = await createTestUser(org.id, { role })
  const department = await createTestDepartment(org.id)
  const client = await createTestClient(org.id)
  await serveClientDepartment(client.id, department.id, user.id)
  return { org, user, department, client, auth: await getAuthHeader(user.email, 'Test@1234') }
}
type Setup = Awaited<ReturnType<typeof setup>>
async function contact(s: Setup) {
  const { clientUser } = await createTestClientUser(s.org.id, { neverSetPassword: true })
  await grantClientAccess(clientUser.id, s.client.id, s.department.id)
  return clientUser
}
const call = (s: Setup, method: 'GET' | 'POST', path: string, payload?: object) =>
  app.inject({ method, url: `/client-users/invites/${path}`, headers: { authorization: s.auth }, ...(payload && { payload }) })
async function started(s: Setup) {
  const res = await call(s, 'POST', 'runs', {})
  const id: string = res.json().run.id
  jobs.push(inviteRunJobId(id))
  return { res, id }
}

describe('/client-users/invites/runs', () => {
  it('creates (201) and queues it at once; again: adds (200); shows the progress', async () => {
    const s = await setup('ORG_MANAGER')
    await contact(s)
    const { res, id } = await started(s)
    expect(res.statusCode).toBe(201)
    expect(res.json()).toMatchObject({ created: true, added: 1 })
    expect((await inviteRunsQueue.getJob(inviteRunJobId(id)))?.data).toEqual({ runId: id })

    await contact(s)
    const again = await call(s, 'POST', 'runs')
    expect(again.statusCode).toBe(200)
    expect(again.json()).toMatchObject({ created: false, added: 1, run: { id, total: 2 } })
    expect((await call(s, 'GET', 'runs/current')).json()).toMatchObject({ run: { id, pending: 2 } })
  })

  it('no run: current is null; nobody to invite: 200 with added 0', async () => {
    const s = await setup()
    expect((await call(s, 'GET', 'runs/current')).json()).toEqual({ run: null })
    const res = await call(s, 'POST', 'runs', {})
    expect([res.statusCode, res.json()]).toEqual([200, { created: false, added: 0, run: null }])
  })

  it('preview answers the count and creates nothing', async () => {
    const s = await setup()
    await contact(s)
    const res = await call(s, 'POST', 'runs/preview', {})
    expect([res.statusCode, res.json().people]).toEqual([200, 1])
    expect((await call(s, 'POST', 'runs/preview', { clientIds: [] })).statusCode).toBe(400)
    expect((await call(s, 'GET', 'runs/current')).json()).toEqual({ run: null })
  })

  it('pause, resume and cancel; another office gets 404', async () => {
    const s = await setup()
    await contact(s)
    const { id } = await started(s)
    const other = await setup()
    for (const action of ['pause', 'resume', 'cancel']) expect((await call(other, 'POST', `runs/${id}/${action}`)).statusCode).toBe(404)
    expect((await call(s, 'POST', `runs/${id}/pause`)).json().status).toBe('PAUSED')
    expect((await call(s, 'POST', `runs/${id}/pause`)).statusCode).toBe(409)
    expect((await call(s, 'POST', `runs/${id}/resume`)).json().status).toBe('RUNNING')
    expect((await call(s, 'POST', `runs/${id}/cancel`)).json().status).toBe('CANCELLED')
    expect((await call(s, 'POST', 'runs/x/pause')).statusCode).toBe(404)
  })

  it('refuses a member, a bad body, and a start with the subscription suspended (pausing still works)', async () => {
    const member = await setup('ORG_MEMBER')
    expect((await call(member, 'POST', 'runs', {})).statusCode).toBe(403)
    expect((await call(member, 'GET', 'runs/current')).statusCode).toBe(403)
    const s = await setup()
    expect((await call(s, 'POST', 'runs', { clientIds: [] })).statusCode).toBe(400)
    expect((await call(s, 'POST', 'runs', { clientIds: [s.client.id], importId: s.client.id })).statusCode).toBe(400)
    await contact(s)
    const { id } = await started(s)
    await prisma.organization.update({ where: { id: s.org.id }, data: { subscriptionStatus: 'SUSPENDED' } })
    expect((await call(s, 'POST', 'runs', {})).statusCode).toBe(403)
    expect((await call(s, 'POST', `runs/${id}/pause`)).statusCode).toBe(200)
  })

  it('the queue failing does not fail the click: the tick picks the run up', async () => {
    const s = await setup()
    await contact(s)
    vi.spyOn(inviteRunsQueue, 'add').mockRejectedValueOnce(new Error('redis'))
    const { res, id } = await started(s)
    expect(res.statusCode).toBe(201)
    await enqueueOpenRuns()
    expect(await inviteRunsQueue.getJob(inviteRunJobId(id))).toBeTruthy()
  })

  it('the timer picks the open runs up by itself, also after Redis lost everything', async () => {
    const s = await setup()
    await contact(s)
    const { id } = await started(s)
    await inviteRunsQueue.remove(inviteRunJobId(id))
    const ticker = startInviteRunsTicker(50)
    try {
      await vi.waitFor(async () => expect(await inviteRunsQueue.getJob(inviteRunJobId(id))).toBeTruthy())
      await inviteRunsQueue.remove(inviteRunJobId(id))
      await vi.waitFor(async () => expect(await inviteRunsQueue.getJob(inviteRunJobId(id))).toBeTruthy())
    } finally { await ticker.close() }
  })

  it('the trail records who started and who cancelled', async () => {
    const s = await setup()
    await contact(s)
    const { id } = await started(s)
    await call(s, 'POST', `runs/${id}/cancel`)
    const rows = await prisma.$queryRaw<{ action: string; actor_id: string }[]>`SELECT action, actor_id FROM audit.events WHERE entity_id = ${id} ORDER BY seq`
    expect(rows).toEqual([{ action: 'portal_invites.started', actor_id: s.user.id }, { action: 'portal_invites.cancelled', actor_id: s.user.id }])
  })
})

describe('previous version still around during the deploy', () => {
  it('send-pending creates a run and keeps its answer', async () => {
    const s = await setup()
    await contact(s)
    const res = await call(s, 'POST', 'send-pending', {})
    expect([res.statusCode, res.json()]).toEqual([200, { queued: 1, waiting: 0, dailyLimit: 500 }])
    const run = await prisma.portalInviteRun.findFirstOrThrow({ where: { organizationId: s.org.id } })
    jobs.push(inviteRunJobId(run.id))
  })

  it('a batch still queued by it becomes a run of that office only; a job without office does nothing', async () => {
    const [s, other] = [await setup(), await setup()]
    await contact(s)
    await contact(other)
    await adoptLegacyBatch({ organizationId: s.org.id })
    await adoptLegacyBatch({})
    expect(await prisma.portalInviteRun.count({ where: { organizationId: s.org.id } })).toBe(1)
    expect(await prisma.portalInviteRun.count({ where: { organizationId: other.org.id } })).toBe(0)
  })
})

describe('portal users list', () => {
  it('says who is sent, who waits in the open batch, and leaks no internal field', async () => {
    const s = await setup()
    const [sent, queued] = [await contact(s), await contact(s)]
    await sendInvite({ clientUserId: sent.id })
    await started(s)
    const outside = await contact(s)
    const list = (await app.inject({ method: 'GET', url: '/client-users', headers: { authorization: s.auth } })).json() as Record<string, unknown>[]
    const of = (id: string) => list.find((p) => p.id === id)
    expect(of(sent.id)).toMatchObject({ inviteSent: true, inviteQueued: false })
    expect(of(queued.id)).toMatchObject({ inviteSent: false, inviteQueued: true })
    expect(of(outside.id)).toMatchObject({ inviteSent: false, inviteQueued: false })
    expect(of(queued.id)).not.toHaveProperty('inviteRunRecipients')
    expect(of(queued.id)).not.toHaveProperty('_count')
  })
})

describe('daily limit', () => {
  it('counts each invite delivered, also to the same person, per office; a failed one does not count', async () => {
    const [s, other] = [await setup(), await setup()]
    const person = await contact(s)
    await sendInvite({ clientUserId: person.id })
    await sendInvite({ clientUserId: person.id })
    expect(await prisma.passwordLink.count({ where: { clientUserId: person.id } })).toBe(1)
    vi.spyOn(Resend.prototype, 'post').mockRejectedValueOnce(new Error('down'))
    await sendInvite({ clientUserId: person.id })
    expect(await invitesLeftToday(s.org.id)).toBe(498)
    expect(await invitesLeftToday(other.org.id)).toBe(500)
  })

  it('the day is the Brasília day, and the links are the floor when Redis lost the counter', async () => {
    const s = await setup()
    const link = async (deliveredAt: string) => prisma.passwordLink.create({ data: { kind: 'INVITE', clientUserId: (await contact(s)).id, tokenHash: `${deliveredAt}-${s.org.id}`, expiresAt: new Date(deliveredAt), deliveredAt: new Date(deliveredAt) } })
    await link('2026-12-22T02:59:00Z') // 23:59 of the 21st
    await link('2026-12-22T03:00:00Z')
    expect(await invitesLeftToday(s.org.id, new Date('2026-12-22T12:00:00Z'))).toBe(499)
  })

  it('an invalid INVITE_DAILY_LIMIT falls back to 500', () => {
    process.env.INVITE_DAILY_LIMIT = 'abc'
    expect(inviteDailyLimit()).toBe(500)
    process.env.INVITE_DAILY_LIMIT = '100'
    expect(inviteDailyLimit()).toBe(100)
  })
})
