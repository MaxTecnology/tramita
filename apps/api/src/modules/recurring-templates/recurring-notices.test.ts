import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { AxiosError } from 'axios'
import { prisma } from '@/lib/prisma'
import * as maximizebot from '@/lib/maximizebot'
import * as mailer from '@/lib/mailer'
import { noticeQueue } from '@/lib/queue'
import { processNotice } from '@/workers/notices.worker'
import { isTaskPristine } from '@/modules/tasks/task-pristine'
import { deleteTask, updateTask } from '@/modules/tasks/tasks.service'
import {
  createTestPlan, createTestOrg, createTestUser, createTestDepartment, createTestClient, createTestRecurringAssignment, createTestClientUser, grantClientAccess,
} from '@/test/helpers'
import { createTemplate, regenerateTask, type NewTemplate } from './recurring-templates.service'
import { generateOccurrence } from './generate-occurrence'
import { occurrencesInMonth, parseMonth } from './occurrences'
import { noticeAbandoned, noticeClient } from './recurring-notices'
import * as subscription from '@/lib/subscription'

beforeEach(() => {
  vi.spyOn(maximizebot, 'sendWhatsApp').mockResolvedValue(undefined)
  vi.spyOn(mailer, 'sendEmail').mockResolvedValue(undefined)
  vi.spyOn(noticeQueue, 'add').mockResolvedValue({} as never)
})
afterEach(() => { vi.restoreAllMocks() })

type Config = Partial<{ taskCreated: boolean; taskBlocked: boolean; whatsappEnabled: boolean; emailEnabled: boolean }>
async function office(config: Config = {}) {
  const org = await createTestOrg((await createTestPlan()).id)
  const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
  const [fiscal, folha] = [await createTestDepartment(org.id), await createTestDepartment(org.id)]
  const client = await createTestClient(org.id, { name: 'ACME' })
  await prisma.notificationConfig.create({
    data: { organizationId: org.id, maximizebotToken: 'Bearer token', taskCreated: true, taskBlocked: true, whatsappEnabled: true, emailEnabled: false, ...config },
  })
  // The helper gives each served department a portal user of its own; these tests decide who receives
  const only = async (people: { phone: string; departments: string[] }[]) => {
    await prisma.clientUserAccess.deleteMany({ where: { clientId: client.id } })
    for (const { phone, departments } of people) {
      const { clientUser } = await createTestClientUser(org.id)
      await prisma.clientUser.update({ where: { id: clientUser.id }, data: { phone } })
      for (const d of departments) await grantClientAccess(clientUser.id, client.id, d)
    }
  }
  const task = async (title: string, over: Partial<NewTemplate> = {}, forClient = client.id) => {
    const template = await createTemplate(org.id, {
      departmentId: fiscal.id, title, periodicity: 'MONTHLY', priority: 'MEDIUM', dueDayOfPeriod: 10, dueMonthAnchor: 1, dueBusinessDayRoll: 'NONE',
      competenceMonthOffset: 1, targetOffsetDays: 0, targetBusinessDayRoll: 'NONE', generationMonthOffset: 1, generationDayOfPeriod: 20,
      autoCompleteOnAllActivitiesDone: false, notifyViaWhatsapp: true, notifyViaEmail: false, visibleToClient: true, isActive: true,
      documentRequests: [], documentDeliveries: [], ...over,
    })
    await createTestRecurringAssignment(template.id, org.id, { clientId: forClient })
    const r = await generateOccurrence({ organizationId: org.id, templateId: template.id, clientId: forClient, occurrence: occurrencesInMonth(parseMonth('2027-02'), template)[0], allowSkipped: false })
    if (r.status !== 'SUCCESS') throw new Error(JSON.stringify(r))
    return r.taskId
  }
  const notices = () => prisma.pendingNotice.findMany({ where: { organizationId: org.id }, orderBy: { nextAttemptAt: 'asc' } })
  const send = async () => { for (const n of await notices()) await processNotice(n.id) }
  return { org, client, fiscal, folha, only, task, notices, send, actor: { id: admin.id, type: 'user' as const, role: 'ORG_ADMIN' } }
}
const whats = () => vi.mocked(maximizebot.sendWhatsApp).mock.calls.map(([, m]) => ({ to: m.number, body: m.body }))

describe('notice of adjusted tasks: someone asked for it', () => {
  const adjusted = async (o: Awaited<ReturnType<typeof office>>, taskIds: string[]) => {
    await o.only([{ phone: '5511', departments: [o.fiscal.id] }])
    await prisma.pendingNotice.create({ data: { organizationId: o.org.id, payload: { event: 'RECURRING_TASKS_ADJUSTED', organizationId: o.org.id, clientId: o.client.id, taskIds, metadata: {} }, nextAttemptAt: new Date() } })
    await o.send()
  }

  it('goes out on WhatsApp with "task created" and "task blocked" off, with every task', async () => {
    const o = await office({ taskCreated: false, taskBlocked: false })
    await adjusted(o, [await o.task('DAS'), await o.task('Folha', { documentRequests: [{ name: 'Ponto' }] })])
    expect(whats()).toHaveLength(1)
    expect(whats()[0].body).toContain('- DAS — vence 10/02/2027\n- Folha — vence 10/02/2027')
  })

  it('goes out by e-mail too', async () => {
    const o = await office({ taskCreated: false, taskBlocked: false, whatsappEnabled: false, emailEnabled: true })
    await adjusted(o, [await o.task('DAS', { notifyViaEmail: true })])
    expect(whats()).toEqual([])
    expect(mailer.sendEmail).toHaveBeenCalledTimes(1)
  })

  it('not on a channel off in the office, even on in the template', async () => {
    const o = await office({ taskCreated: false, taskBlocked: false, whatsappEnabled: false })
    await adjusted(o, [await o.task('DAS', { notifyViaEmail: true })])
    expect(whats()).toEqual([])
    expect(mailer.sendEmail).not.toHaveBeenCalled()
  })

  it('not on a channel off in the template, even on in the office', async () => {
    const o = await office({ taskCreated: false, taskBlocked: false, emailEnabled: true })
    await adjusted(o, [await o.task('DAS', { notifyViaWhatsapp: false })])
    expect(whats()).toEqual([])
    expect(mailer.sendEmail).not.toHaveBeenCalled()
  })

  it('the one of new tasks keeps following "task created"', async () => {
    const o = await office({ taskCreated: false })
    await o.task('DAS')
    await o.only([{ phone: '5511', departments: [o.fiscal.id] }])
    await noticeClient(o.org.id, o.client.id)
    await o.send()
    expect(whats()).toEqual([])
  })
})

describe('one notice per client', () => {
  it('three tasks → one message per person, with the tasks, due dates and documents', async () => {
    const o = await office()
    await o.task('DAS')
    await o.task('Fechamento', { documentRequests: [{ name: 'Extrato' }, { name: 'Notas' }] })
    await o.task('DCTF')
    await o.only([{ phone: '5511', departments: [o.fiscal.id] }, { phone: '5522', departments: [o.fiscal.id] }])

    expect(await noticeClient(o.org.id, o.client.id)).toBe(true)
    await o.send()

    expect(whats().map((w) => w.to).sort()).toEqual(['5511', '5522'])
    expect(whats()[0].body).toContain('- DAS — vence 10/02/2027\n- DCTF — vence 10/02/2027\n- Fechamento — vence 10/02/2027\n  Enviar: Extrato, Notas')
    expect(await o.notices()).toEqual([])
  })

  it('each person hears only about their departments; who has none of them hears nothing', async () => {
    const o = await office()
    await o.task('DAS')
    await o.task('Folha mensal', { departmentId: o.folha.id })
    const other = await createTestDepartment(o.org.id)
    await o.only([{ phone: '5511', departments: [o.fiscal.id] }, { phone: '5522', departments: [o.folha.id] }, { phone: '5533', departments: [other.id] }])
    await noticeClient(o.org.id, o.client.id)
    await o.send()
    const by = Object.fromEntries(whats().map((w) => [w.to, w.body]))
    expect(Object.keys(by).sort()).toEqual(['5511', '5522'])
    expect(by['5511']).toContain('DAS')
    expect(by['5511']).not.toContain('Folha mensal')
    expect(by['5522']).toContain('Folha mensal')
    expect(by['5522']).not.toContain('DAS')
  })

  it('two people on the same phone: one message with what either may see', async () => {
    const o = await office()
    await o.task('DAS')
    await o.task('Folha mensal', { departmentId: o.folha.id })
    await o.only([{ phone: '5511', departments: [o.fiscal.id] }, { phone: '5511', departments: [o.folha.id] }])
    await noticeClient(o.org.id, o.client.id)
    await o.send()
    expect(whats()).toHaveLength(1)
    expect(whats()[0].body).toContain('DAS')
    expect(whats()[0].body).toContain('Folha mensal')
  })
})

describe('which tasks and channels', () => {
  it('asking for documents follows the office only: e-mail goes out with the template e-mail off', async () => {
    const o = await office({ emailEnabled: true, taskCreated: false })
    await o.task('Fechamento', { documentRequests: [{ name: 'Extrato' }], notifyViaWhatsapp: false, notifyViaEmail: false })
    await o.task('DAS')
    await o.only([{ phone: '5511', departments: [o.fiscal.id] }])
    await noticeClient(o.org.id, o.client.id)
    await o.send()
    expect(mailer.sendEmail).toHaveBeenCalledTimes(1)
    expect(vi.mocked(mailer.sendEmail).mock.calls[0][2]).toContain('Fechamento')
    expect(whats()).toHaveLength(1)
    expect(whats()[0].body).not.toContain('DAS')
  })

  it('"task created" follows the office and the template', async () => {
    const o = await office({ emailEnabled: true, taskBlocked: false })
    await o.task('Só WhatsApp', { documentRequests: [{ name: 'Extrato' }] })
    await o.task('Só e-mail', { notifyViaWhatsapp: false, notifyViaEmail: true })
    await o.only([{ phone: '5511', departments: [o.fiscal.id] }])
    await noticeClient(o.org.id, o.client.id)
    await o.send()
    expect(whats()[0].body).toContain('Só WhatsApp')
    expect(whats()[0].body).not.toContain('Extrato') // documents are not asked with that switch off
    expect(whats()[0].body).not.toContain('Só e-mail')
    expect(vi.mocked(mailer.sendEmail).mock.calls[0][2]).toContain('Só e-mail')
    expect(vi.mocked(mailer.sendEmail).mock.calls[0][2]).not.toContain('Só WhatsApp')
  })

  it('internal, deleted, disregarded and finished tasks are not in it; nothing left, nothing sent', async () => {
    const o = await office()
    await o.task('Interna', { visibleToClient: false })
    const [gone, disregarded, done] = [await o.task('Excluída'), await o.task('Desconsiderada'), await o.task('Concluída')]
    await o.only([{ phone: '5511', departments: [o.fiscal.id] }])
    await noticeClient(o.org.id, o.client.id)
    await deleteTask(gone, o.org.id, o.actor)
    await updateTask(disregarded, o.org.id, { status: 'DISREGARDED', reason: 'cliente dispensou' }, o.actor)
    await prisma.task.update({ where: { id: done }, data: { status: 'DONE' } })
    await o.send()
    expect(whats()).toEqual([])
    expect(await o.notices()).toEqual([])
  })

  it('regenerated before the notice: the client hears about the new task only', async () => {
    const o = await office()
    const old = await o.task('DAS')
    await o.only([{ phone: '5511', departments: [o.fiscal.id] }])
    await regenerateTask(old, o.org.id, o.actor)
    await o.send()
    expect(whats()).toHaveLength(1)
    expect(whats()[0].body.match(/DAS/g)).toHaveLength(1)
  })

  it('client turned off meanwhile: nothing', async () => {
    const o = await office()
    await o.task('DAS')
    await o.only([{ phone: '5511', departments: [o.fiscal.id] }])
    await noticeClient(o.org.id, o.client.id)
    await prisma.client.update({ where: { id: o.client.id }, data: { isActive: false } })
    await o.send()
    expect(whats()).toEqual([])
  })
})

describe('proof and repetition', () => {
  it('is recorded on every task it told about: none can be deleted any more', async () => {
    const o = await office()
    const ids = [await o.task('DAS'), await o.task('DCTF')]
    await o.only([{ phone: '5511', departments: [o.fiscal.id] }])
    for (const id of ids) expect(await isTaskPristine(prisma, id)).toBe(true)
    await noticeClient(o.org.id, o.client.id)
    await o.send()
    for (const id of ids) expect(await isTaskPristine(prisma, id)).toBe(false)
    const logs = await prisma.notificationLog.findMany({ where: { organizationId: o.org.id }, include: { tasks: true } })
    expect(logs).toHaveLength(1)
    expect(logs[0].tasks.map((t) => t.taskId).sort()).toEqual([...ids].sort())
  })

  it('a refused message counts nothing; tried again it reaches only who is left', async () => {
    const o = await office()
    const id = await o.task('DAS')
    await o.only([{ phone: '5511', departments: [o.fiscal.id] }, { phone: '5522', departments: [o.fiscal.id] }])
    await noticeClient(o.org.id, o.client.id)
    vi.mocked(maximizebot.sendWhatsApp).mockRejectedValue(new AxiosError('connect ECONNREFUSED', 'ECONNREFUSED'))
    await o.send()
    expect(await isTaskPristine(prisma, id)).toBe(true)
    vi.mocked(maximizebot.sendWhatsApp).mockReset().mockResolvedValue(undefined)
    await prisma.pendingNotice.updateMany({ data: { nextAttemptAt: new Date(Date.now() - 1000) } })
    await o.send()
    expect(whats().map((w) => w.to).sort()).toEqual(['5511', '5522'])
  })

  it('asked twice, or by two workers: one notice', async () => {
    const o = await office()
    await o.task('DAS')
    expect((await Promise.all([noticeClient(o.org.id, o.client.id), noticeClient(o.org.id, o.client.id)])).sort()).toEqual([false, true])
    expect(await noticeClient(o.org.id, o.client.id)).toBe(false)
    expect(await o.notices()).toHaveLength(1)
  })

  it('the run stopped before the notice: found later; a client a batch still works on waits', async () => {
    const o = await office()
    await o.task('DAS')
    expect(await noticeAbandoned()).toBe(0) // too recent: may still be running
    const later = new Date(Date.now() + 11 * 60_000)
    const template = await prisma.recurringTaskTemplate.findFirstOrThrow({ where: { organizationId: o.org.id } })
    const batch = await prisma.recurringBatch.create({
      data: { organizationId: o.org.id, items: { create: { templateId: template.id, clientId: o.client.id, duePeriod: '2027-03' } } },
    })
    expect(await noticeAbandoned(later)).toBe(0)
    await prisma.recurringBatch.update({ where: { id: batch.id }, data: { status: 'DONE' } })
    expect(await noticeAbandoned(later)).toBe(1)
    expect(await noticeAbandoned(later)).toBe(0)
  })

  it('tried again after a task was hidden from the client: the message no longer has it', async () => {
    const o = await office()
    await o.task('DAS')
    const hidden = await o.task('Interna')
    await o.only([{ phone: '5511', departments: [o.fiscal.id] }])
    await noticeClient(o.org.id, o.client.id)
    vi.mocked(maximizebot.sendWhatsApp).mockRejectedValue(new AxiosError('connect ECONNREFUSED', 'ECONNREFUSED'))
    await o.send()
    vi.mocked(maximizebot.sendWhatsApp).mockReset().mockResolvedValue(undefined)
    await prisma.task.update({ where: { id: hidden }, data: { visibleToClient: false } })
    await prisma.pendingNotice.updateMany({ data: { nextAttemptAt: new Date(Date.now() - 1000) } })
    await o.send()
    expect(whats()).toHaveLength(1)
    expect(whats()[0].body).toContain('DAS')
    expect(whats()[0].body).not.toContain('Interna')
    // The history shows what was sent
    const log = await prisma.notificationLog.findFirstOrThrow({ where: { organizationId: o.org.id }, include: { tasks: true } })
    expect(log.message).not.toContain('Interna')
    expect(log.tasks.map((t) => t.taskId)).not.toContain(hidden)
  })

  it('abandoned: one client that errors does not hold the others; a stopped office waits', async () => {
    const [a, b, c] = [await office(), await office(), await office()]
    for (const o of [a, b, c]) await o.task('DAS')
    await prisma.organization.update({ where: { id: c.org.id }, data: { subscriptionStatus: 'SUSPENDED' } })
    const real = subscription.subscriptionStopped
    vi.spyOn(subscription, 'subscriptionStopped').mockImplementation(async (id) => {
      if (id === a.org.id) throw new Error('boom')
      return real(id)
    })
    expect(await noticeAbandoned(new Date(Date.now() + 11 * 60_000))).toBe(1)
    expect(await b.notices()).toHaveLength(1)
    expect(await c.notices()).toHaveLength(0)
  })

  it('another office cannot take the notice of this one', async () => {
    const [a, b] = [await office(), await office()]
    await a.task('DAS')
    expect(await noticeClient(b.org.id, a.client.id)).toBe(false)
    expect(await noticeClient(a.org.id, a.client.id)).toBe(true)
  })
})

describe('who generates asks for the notice', () => {
  it('regenerate: one notice for the client', async () => {
    const o = await office()
    const id = await o.task('DAS')
    await o.task('DCTF')
    await regenerateTask(id, o.org.id, o.actor)
    expect(await o.notices()).toHaveLength(1)
  })
})

describe('when it goes out', () => {
  it('not before the time asked, 5 seconds between clients of the same office', async () => {
    const o = await office()
    const others = [await createTestClient(o.org.id), await createTestClient(o.org.id)]
    await o.task('DAS')
    for (const c of others) await o.task(`DAS ${c.id}`, {}, c.id)
    const at = new Date(Date.now() + 2 * 3_600_000)
    for (const id of [o.client.id, ...others.map((c) => c.id)]) await noticeClient(o.org.id, id, at)
    expect((await o.notices()).map((n) => n.nextAttemptAt.getTime() - at.getTime())).toEqual([0, 5_000, 10_000])
    // Each job carries its own wait: the search by the minute would send them together
    const waits = vi.mocked(noticeQueue.add).mock.calls.map(([, , opts]) => Math.round((opts?.delay ?? 0) / 5_000) * 5_000)
    expect(waits.map((w) => w - waits[0])).toEqual([0, 5_000, 10_000])
  })

  it('keeps the 5 seconds after a notice already sent, and does not wait for one far ahead', async () => {
    const o = await office()
    const [b, c] = [await createTestClient(o.org.id), await createTestClient(o.org.id)]
    await o.task('DAS')
    for (const x of [b, c]) await o.task(`DAS ${x.id}`, {}, x.id)
    const now = Date.now()
    await noticeClient(o.org.id, o.client.id)
    await prisma.pendingNotice.deleteMany() // sent
    await noticeClient(o.org.id, b.id)
    const [second] = await o.notices()
    expect(second.nextAttemptAt.getTime() - now).toBeGreaterThanOrEqual(5_000)
    // A retry an hour from now is not in the way
    await prisma.pendingNotice.update({ where: { id: second.id }, data: { nextAttemptAt: new Date(now + 3_600_000) } })
    await noticeClient(o.org.id, c.id)
    const [third] = await o.notices()
    expect(third.nextAttemptAt.getTime() - now).toBeLessThan(60_000)
  })

  it('asked by a person: right away', async () => {
    const o = await office()
    await o.task('DAS')
    await noticeClient(o.org.id, o.client.id)
    expect(noticeQueue.add).toHaveBeenCalledTimes(1)
    expect(vi.mocked(noticeQueue.add).mock.calls[0][2]?.delay ?? 0).toBeLessThan(1_000)
  })
})
