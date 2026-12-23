import { randomBytes } from 'node:crypto'
import { vi, type MockInstance } from 'vitest'
import { Resend } from 'resend'
import { prisma } from '@/lib/prisma'
import { createTestClient, createTestClientUser, createTestDepartment, createTestOrg, createTestPlan, createTestUser, grantClientAccess, serveClientDepartment } from '@/test/helpers'
import { sendInvite } from '@/modules/password-links/password-links.service'
import { redis } from '@/lib/redis'
import { resendClientUserInvite } from '@/modules/password-links/password-links.service'
import { cancelRun, currentRun, pauseRun, previewRun, resumeRun, startOrExtendRun } from './invite-runs.service'
import { processRunSlice } from './invite-runs.processor'

const at = (brt: string) => new Date(`${brt}:00-03:00`)
let emailPost: MockInstance<Resend['post']>

beforeEach(() => {
  process.env.INVITE_BATCH_INTERVAL_MS = '0'
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(at('2026-12-22T10:00')) // Tuesday, window open
  emailPost = vi.spyOn(Resend.prototype, 'post').mockResolvedValue({ data: { id: 'x' }, error: null, headers: null })
})
afterEach(() => {
  delete process.env.INVITE_DAILY_LIMIT
  vi.useRealTimers()
  vi.restoreAllMocks()
})

async function setup() {
  const org = await createTestOrg((await createTestPlan()).id)
  const user = await createTestUser(org.id, { role: 'ORG_ADMIN' })
  const department = await createTestDepartment(org.id)
  const client = await createTestClient(org.id)
  await serveClientDepartment(client.id, department.id, user.id)
  const actor = { id: user.id, type: 'user' as const, role: 'ORG_ADMIN' }
  return { org, user, department, client, actor }
}
type Setup = Awaited<ReturnType<typeof setup>>

async function contacts(s: Setup, n: number, clientId = s.client.id) {
  const out = []
  for (let i = 0; i < n; i++) {
    const { clientUser } = await createTestClientUser(s.org.id, { neverSetPassword: true })
    await grantClientAccess(clientUser.id, clientId, s.department.id)
    out.push(clientUser)
  }
  return out
}
const start = (s: Setup, scope = {}) => startOrExtendRun(s.org.id, s.actor, scope)
const recipients = (runId: string) => prisma.portalInviteRunRecipient.findMany({ where: { runId }, orderBy: { position: 'asc' } })
const mailsTo = (email: string) => emailPost.mock.calls.filter(([, body]) => JSON.stringify(body).includes(email)).length
const failFor = (...emails: string[]) => emailPost.mockImplementation(async (_path, body) => {
  if (emails.some((e) => JSON.stringify(body).includes(e))) throw new Error('provider down')
  return { data: { id: 'x' }, error: null, headers: null }
})

describe('starting and extending a run', () => {
  it('takes who never got an invite; a new click adds only the new people, at the end', async () => {
    const s = await setup()
    const [a, b, invited] = await contacts(s, 3)
    await sendInvite({ clientUserId: invited.id })
    const first = await start(s)
    expect(first).toMatchObject({ created: true, added: 2, run: { status: 'RUNNING', total: 2, pending: 2, sent: 0 } })

    const [c] = await contacts(s, 1)
    const second = await start(s)
    expect(second).toMatchObject({ created: false, added: 1, run: { id: first.run?.id, total: 3 } })
    expect((await recipients(first.run!.id)).map((r) => r.clientUserId)).toEqual([a.id, b.id, c.id])
    expect(await prisma.portalInviteRun.count({ where: { organizationId: s.org.id } })).toBe(1)
  })

  it('a paused run takes new people and stays paused', async () => {
    const s = await setup()
    await contacts(s, 1)
    const { run } = await start(s)
    await pauseRun(run!.id, s.org.id)
    await contacts(s, 1)
    expect(await start(s)).toMatchObject({ added: 1, run: { status: 'PAUSED', total: 2 } })
  })

  it('two clicks at once make one run, each person once', async () => {
    const s = await setup()
    await contacts(s, 3)
    const answers = await Promise.all([start(s), start(s)])
    expect(answers.map((x) => x.added).sort()).toEqual([0, 3])
    expect(await prisma.portalInviteRun.count({ where: { organizationId: s.org.id } })).toBe(1)
  })

  it('the database refuses a second open run of the office', async () => {
    const s = await setup()
    const data = { organizationId: s.org.id }
    await prisma.portalInviteRun.create({ data: { ...data, status: 'DONE' } })
    await prisma.portalInviteRun.create({ data })
    await expect(prisma.portalInviteRun.create({ data: { ...data, status: 'PAUSED' } })).rejects.toThrow()
  })

  it('nobody to invite: no run', async () => {
    const s = await setup()
    expect(await start(s)).toEqual({ created: false, added: 0, run: null })
  })

  it('chosen clients and one import narrow it; ids of another office are 404', async () => {
    const s = await setup()
    const other = await createTestClient(s.org.id)
    await serveClientDepartment(other.id, s.department.id, s.user.id)
    await contacts(s, 1)
    const [chosen] = await contacts(s, 1, other.id)
    const imp = (organizationId: string, clientId: string) => prisma.clientImport.create({ data: {
      organizationId, fileName: 'c.xlsx', status: 'DONE', totalRows: 1, readyRows: 1, skippedRows: 0, errorRows: 0, headers: [],
      rows: { create: [{ rowNumber: 2, status: 'CREATED', original: {}, problems: [], clientId }] } } })
    const foreign = await setup()
    await expect(start(s, { clientIds: [other.id, foreign.client.id] })).rejects.toMatchObject({ statusCode: 404 })
    await expect(start(s, { importId: (await imp(foreign.org.id, foreign.client.id)).id })).rejects.toMatchObject({ statusCode: 404 })

    const { run } = await start(s, { clientIds: [other.id] })
    expect((await recipients(run!.id)).map((r) => r.clientUserId)).toEqual([chosen.id])
    expect(await start(s, { importId: (await imp(s.org.id, s.client.id)).id })).toMatchObject({ added: 1, run: { total: 2 } })
  })
})

describe('pause, resume, cancel', () => {
  it('only the office that owns it, and only valid changes', async () => {
    const s = await setup()
    const other = await setup()
    await contacts(s, 1)
    const id = (await start(s)).run!.id
    for (const change of [pauseRun, resumeRun]) await expect(change(id, other.org.id)).rejects.toMatchObject({ statusCode: 404 })
    await expect(cancelRun(id, other.org.id, other.actor)).rejects.toMatchObject({ statusCode: 404 })
    expect(await currentRun(other.org.id)).toBeNull()

    await expect(resumeRun(id, s.org.id)).rejects.toMatchObject({ statusCode: 409 })
    expect(await pauseRun(id, s.org.id)).toMatchObject({ status: 'PAUSED' })
    expect(await processRunSlice(id)).toBe(0)
    expect(await resumeRun(id, s.org.id)).toMatchObject({ status: 'RUNNING' })
    await cancelRun(id, s.org.id, s.actor)
    await expect(resumeRun(id, s.org.id)).rejects.toMatchObject({ statusCode: 409 })
    expect(await currentRun(s.org.id)).toBeNull()
    expect(emailPost).not.toHaveBeenCalled()
  })
})

describe('sending', () => {
  it('sends in order, ends the run, and shows it done', async () => {
    const s = await setup()
    await contacts(s, 3)
    const id = (await start(s)).run!.id
    expect(await processRunSlice(id)).toBe(3)
    expect(await currentRun(s.org.id)).toMatchObject({ id, status: 'DONE', sent: 3, pending: 0, estimatedEnd: null })
    expect(emailPost).toHaveBeenCalledTimes(3)
  })

  it.each(['2026-12-22T08:59', '2026-12-22T18:00', '2026-12-26T10:00', '2026-12-25T10:00'])('nothing goes out at %s', async (when) => {
    const s = await setup()
    await contacts(s, 1)
    const id = (await start(s)).run!.id
    vi.setSystemTime(at(when))
    expect(await processRunSlice(id)).toBe(0)
    expect((await currentRun(s.org.id))?.waitingNextWindow).not.toBeNull()
  })

  it('an office holiday is respected', async () => {
    const s = await setup()
    await prisma.holiday.create({ data: { organizationId: s.org.id, date: new Date('2026-12-22'), name: 'Recesso' } })
    await contacts(s, 1)
    const id = (await start(s)).run!.id
    expect(await processRunSlice(id)).toBe(0)
    expect((await currentRun(s.org.id))?.waitingNextWindow).toBe(at('2026-12-23T09:00').toISOString())
  })

  it('stops at the daily limit and goes on by itself on the next business days', async () => {
    process.env.INVITE_DAILY_LIMIT = '2'
    const s = await setup()
    await contacts(s, 5)
    const id = (await start(s)).run!.id
    expect(await processRunSlice(id)).toBe(2)
    expect(await currentRun(s.org.id)).toMatchObject({ sent: 2, pending: 3, waitingNextWindow: at('2026-12-23T09:00').toISOString() })
    vi.setSystemTime(at('2026-12-23T09:00'))
    expect(await processRunSlice(id)).toBe(2)
    vi.setSystemTime(at('2026-12-24T09:00'))
    expect(await processRunSlice(id)).toBe(1)
    expect((await currentRun(s.org.id))?.status).toBe('DONE')
  })

  it('skips who no longer needs it: invited one by one, with a password, deactivated', async () => {
    const s = await setup()
    const [invited, withPassword, inactive, ok] = await contacts(s, 4)
    const id = (await start(s)).run!.id
    await sendInvite({ clientUserId: invited.id })
    await prisma.clientUser.update({ where: { id: withPassword.id }, data: { passwordSetAt: new Date() } })
    await prisma.clientUser.update({ where: { id: inactive.id }, data: { isActive: false } })
    expect(await processRunSlice(id)).toBe(1)
    expect((await recipients(id)).map((r) => r.status)).toEqual(['SKIPPED', 'SKIPPED', 'SKIPPED', 'SENT'])
    expect(mailsTo(invited.email)).toBe(1)
    expect(mailsTo(ok.email)).toBe(1)
  })

  it('a contact that fails goes to the end, tries on three days and then is listed as not delivered', async () => {
    const s = await setup()
    const [bad, good] = await contacts(s, 2)
    failFor(bad.email)
    const id = (await start(s)).run!.id
    expect(await processRunSlice(id)).toBe(1)
    expect(await processRunSlice(id)).toBe(0) // not again on the same day
    expect(mailsTo(bad.email)).toBe(1)
    expect(mailsTo(good.email)).toBe(1)
    for (const day of ['2026-12-23T09:00', '2026-12-24T09:00']) { vi.setSystemTime(at(day)); await processRunSlice(id) }
    expect(mailsTo(bad.email)).toBe(3)
    expect(await currentRun(s.org.id)).toMatchObject({ status: 'DONE', sent: 1, failed: 1, failures: [{ id: bad.id, name: bad.name, email: bad.email }] })
  })

  it('two workers on the same run: one invite per person', async () => {
    const s = await setup()
    await contacts(s, 6)
    const id = (await start(s)).run!.id
    const sent = await Promise.all([processRunSlice(id), processRunSlice(id)])
    expect(sent[0] + sent[1]).toBe(6)
    expect(emailPost).toHaveBeenCalledTimes(6)
  })

  it('a crash after the invite went out does not send it twice', async () => {
    const s = await setup()
    const [person] = await contacts(s, 1)
    const id = (await start(s)).run!.id
    await prisma.portalInviteRunRecipient.updateMany({ where: { runId: id }, data: { attempts: 1, lastAttemptAt: new Date() } })
    await prisma.passwordLink.create({ data: { kind: 'INVITE', clientUserId: person.id, tokenHash: randomBytes(16).toString('hex'), expiresAt: new Date(Date.now() + 1e8), deliveredAt: new Date() } })
    vi.setSystemTime(at('2026-12-23T09:00'))
    expect(await processRunSlice(id)).toBe(0)
    expect((await recipients(id))[0].status).toBe('SENT')
    expect(emailPost).not.toHaveBeenCalled()
  })

  it('a suspended office sends nothing, says so, and goes on when it is active again', async () => {
    const s = await setup()
    await contacts(s, 1)
    const id = (await start(s)).run!.id
    await prisma.organization.update({ where: { id: s.org.id }, data: { subscriptionStatus: 'SUSPENDED' } })
    expect(await processRunSlice(id)).toBe(0)
    expect(await currentRun(s.org.id)).toMatchObject({ status: 'RUNNING', subscriptionStopped: true })
    await prisma.organization.update({ where: { id: s.org.id }, data: { subscriptionStatus: 'ACTIVE' } })
    expect(await processRunSlice(id)).toBe(1)
  })

  it('the worker stopping ends the slice after the current person, without waiting the pause', async () => {
    process.env.INVITE_BATCH_INTERVAL_MS = '60000'
    const s = await setup()
    await contacts(s, 3)
    const id = (await start(s)).run!.id
    const stop = new AbortController()
    emailPost.mockImplementationOnce(async () => { stop.abort(); return { data: { id: 'x' }, error: null, headers: null } })
    expect(await processRunSlice(id, { signal: stop.signal })).toBe(1)
    expect(await currentRun(s.org.id)).toMatchObject({ status: 'RUNNING', sent: 1, pending: 2 })
  })

  it('the last invite just before 18h ends the run right away, not on the next business day', async () => {
    const s = await setup()
    await contacts(s, 1)
    const id = (await start(s)).run!.id
    vi.setSystemTime(at('2026-12-22T17:59'))
    emailPost.mockImplementationOnce(async () => { vi.setSystemTime(at('2026-12-22T18:01')); return { data: { id: 'x' }, error: null, headers: null } })
    expect(await processRunSlice(id)).toBe(1)
    expect((await currentRun(s.org.id))?.status).toBe('DONE')
  })

  it('the provider down does not burn the whole list: it stops after three failures and waits', async () => {
    const s = await setup()
    await contacts(s, 6)
    const id = (await start(s)).run!.id
    emailPost.mockRejectedValue(new Error('down'))
    expect(await processRunSlice(id)).toBe(0)
    expect(await processRunSlice(id)).toBe(0)
    expect((await recipients(id)).filter((r) => r.attempts > 0)).toHaveLength(3)
    await redis.del(`invite-run-hold:${id}`)
    emailPost.mockResolvedValue({ data: { id: 'x' }, error: null, headers: null })
    expect(await processRunSlice(id)).toBe(3)
  })

  it('the provider hanging (one or two people per slice) also puts the run on hold, and the screen knows until when', async () => {
    const s = await setup()
    await contacts(s, 6)
    const id = (await start(s)).run!.id
    let clock = at('2026-12-22T10:00').getTime()
    emailPost.mockImplementation(async () => { clock += 60_000; vi.setSystemTime(clock); throw new Error('timeout') })
    for (let i = 0; i < 6; i++) await processRunSlice(id)
    expect((await recipients(id)).filter((r) => r.attempts > 0)).toHaveLength(3)
    const view = await currentRun(s.org.id)
    expect(view?.waitingNextWindow).toBeNull()
    expect(new Date(view!.heldUntil!).getTime() - clock).toBeGreaterThan(29 * 60_000)
  })

  it('a hold that ends after 18h says the next opening, not an hour when nothing goes', async () => {
    const s = await setup()
    await contacts(s, 4)
    const id = (await start(s)).run!.id
    vi.setSystemTime(at('2026-12-22T17:50'))
    emailPost.mockRejectedValue(new Error('down'))
    await processRunSlice(id)
    expect((await currentRun(s.org.id))?.heldUntil).toBe(at('2026-12-23T09:00').toISOString())
  })

  it('continuing after a pause tries again at once, without the rest of the hold', async () => {
    const s = await setup()
    await contacts(s, 4)
    const id = (await start(s)).run!.id
    emailPost.mockRejectedValue(new Error('down'))
    await processRunSlice(id)
    emailPost.mockResolvedValue({ data: { id: 'x' }, error: null, headers: null })
    await pauseRun(id, s.org.id)
    expect(await resumeRun(id, s.org.id)).toMatchObject({ heldUntil: null })
    expect(await processRunSlice(id)).toBe(1)
  })

  it('a run whose last people failed for good ends at once, not after the hold', async () => {
    const s = await setup()
    await contacts(s, 3)
    const id = (await start(s)).run!.id
    await prisma.portalInviteRunRecipient.updateMany({ where: { runId: id }, data: { attempts: 2 } })
    emailPost.mockRejectedValue(new Error('down'))
    await processRunSlice(id)
    await processRunSlice(id)
    expect(await currentRun(s.org.id)).toMatchObject({ status: 'DONE', failed: 3 })
  })

  it('paused while it writes to the last person: nothing left, so it ends', async () => {
    const s = await setup()
    await contacts(s, 1)
    const id = (await start(s)).run!.id
    emailPost.mockImplementationOnce(async () => { await pauseRun(id, s.org.id); return { data: { id: 'x' }, error: null, headers: null } })
    await processRunSlice(id)
    expect(await currentRun(s.org.id)).toMatchObject({ status: 'DONE', sent: 1 })
  })

  it('cancelled while it writes to someone, then started again: that person gets one invite', async () => {
    const s = await setup()
    const [person] = await contacts(s, 1)
    const first = (await start(s)).run!.id
    let second = ''
    emailPost.mockImplementationOnce(async () => {
      await cancelRun(first, s.org.id, s.actor)
      second = (await start(s)).run!.id
      expect(await processRunSlice(second)).toBe(0)
      return { data: { id: 'x' }, error: null, headers: null }
    })
    await processRunSlice(first)
    expect(await processRunSlice(second)).toBe(0)
    expect(mailsTo(person.email)).toBe(1)
    expect((await recipients(second))[0].status).toBe('SKIPPED')
  })

  it('a skipped contact that needs the invite again enters with a new click', async () => {
    const s = await setup()
    const [back] = await contacts(s, 2)
    process.env.INVITE_DAILY_LIMIT = '1'
    const id = (await start(s)).run!.id
    await prisma.clientUser.update({ where: { id: back.id }, data: { isActive: false } })
    await processRunSlice(id)
    await contacts(s, 1) // keeps the run open
    await start(s)
    await prisma.clientUser.update({ where: { id: back.id }, data: { isActive: true } })
    if ((await currentRun(s.org.id))?.status === 'RUNNING') {
      const open = (await currentRun(s.org.id))!.id
      expect((await start(s)).added).toBe(1)
      expect((await recipients(open)).find((r) => r.clientUserId === back.id)).toMatchObject({ status: 'PENDING', attempts: 0 })
    } else throw new Error('run should be open')
  })

  it('a not delivered contact is tried again with a new click', async () => {
    const s = await setup()
    const [bad] = await contacts(s, 2)
    const id = (await start(s)).run!.id
    await prisma.portalInviteRunRecipient.updateMany({ where: { runId: id, clientUserId: bad.id }, data: { status: 'FAILED', attempts: 3 } })
    expect(await start(s)).toMatchObject({ created: false, added: 1, run: { pending: 2, failed: 0 } })
    expect((await recipients(id)).find((r) => r.clientUserId === bad.id)).toMatchObject({ status: 'PENDING', attempts: 0 })
  })

  it('a not delivered contact reached by the individual resend leaves the list', async () => {
    const s = await setup()
    const [person] = await contacts(s, 1)
    const id = (await start(s)).run!.id
    await prisma.portalInviteRunRecipient.updateMany({ where: { runId: id }, data: { status: 'FAILED', attempts: 3 } })
    await resendClientUserInvite(person.id, s.org.id)
    expect(await currentRun(s.org.id)).toMatchObject({ sent: 1, failed: 0, failures: [] })
  })

  it('without Redis the progress still answers', async () => {
    const s = await setup()
    await contacts(s, 1)
    const id = (await start(s)).run!.id
    vi.spyOn(redis, 'get').mockRejectedValue(new Error('down'))
    expect(await pauseRun(id, s.org.id)).toMatchObject({ status: 'PAUSED' })
    expect(await resumeRun(id, s.org.id)).toMatchObject({ status: 'RUNNING', pending: 1 })
  })

  it('pausing while it sends stops before the next person', async () => {
    const s = await setup()
    await contacts(s, 3)
    const id = (await start(s)).run!.id
    emailPost.mockImplementationOnce(async () => { await pauseRun(id, s.org.id); return { data: { id: 'x' }, error: null, headers: null } })
    expect(await processRunSlice(id)).toBe(1)
    expect(await currentRun(s.org.id)).toMatchObject({ status: 'PAUSED', sent: 1, pending: 2, estimatedEnd: null })
  })
})

describe('preview', () => {
  it('says how many would enter and when, without writing anything', async () => {
    process.env.INVITE_DAILY_LIMIT = '2'
    process.env.INVITE_BATCH_INTERVAL_MS = '10000'
    const s = await setup()
    await contacts(s, 3)
    vi.setSystemTime(at('2026-12-22T19:00'))
    expect(await previewRun(s.org.id)).toEqual({
      people: 3, paused: false, startsAt: at('2026-12-23T09:00').toISOString(), endsAt: new Date(at('2026-12-24T09:00').getTime() + 12_000).toISOString(),
    })
    expect(await prisma.portalInviteRun.count({ where: { organizationId: s.org.id } })).toBe(0)
  })

  it('with a run open counts only the new people, after the ones waiting; paused has no date', async () => {
    process.env.INVITE_DAILY_LIMIT = '1'
    const s = await setup()
    await contacts(s, 1)
    const id = (await start(s)).run!.id
    expect(await previewRun(s.org.id)).toEqual({ people: 0, paused: false, startsAt: null, endsAt: null })
    await contacts(s, 1)
    expect(await previewRun(s.org.id)).toMatchObject({ people: 1, startsAt: at('2026-12-22T10:00').toISOString(), endsAt: at('2026-12-23T09:00').toISOString() })
    await pauseRun(id, s.org.id)
    expect(await previewRun(s.org.id)).toEqual({ people: 1, paused: true, startsAt: null, endsAt: null })
    const foreign = await setup()
    await expect(previewRun(s.org.id, { clientIds: [foreign.client.id] })).rejects.toMatchObject({ statusCode: 404 })
  })
})
