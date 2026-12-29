import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { prisma } from '@/lib/prisma'
import { noticeQueue } from '@/lib/queue'
import * as subscription from '@/lib/subscription'
import { deleteTask } from '@/modules/tasks/tasks.service'
import { deleteClient, reactivateClient } from '@/modules/clients/clients.service'
import {
  createTestPlan, createTestOrg, createTestUser, createTestDepartment, createTestClient, createTestRecurringAssignment, ONLY_BELL,
} from '@/test/helpers'
import { createTemplate, updateAssignment, updateTemplate, type NewTemplate } from './recurring-templates.service'
import { runDailyCheck } from './daily-check'
import { addMonths, monthKey, monthStart } from './occurrences'

const day = (s: string) => new Date(`${s}T00:00:00.000Z`)

beforeEach(() => { vi.spyOn(noticeQueue, 'add').mockResolvedValue({} as never) })
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

async function office() {
  const org = await createTestOrg((await createTestPlan()).id)
  const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
  const dept = await createTestDepartment(org.id)
  const client = await createTestClient(org.id)
  const template = (over: Partial<NewTemplate> = {}) => createTemplate(org.id, {
    departmentId: dept.id, title: 'DAS', periodicity: 'MONTHLY', priority: 'MEDIUM', dueDayOfPeriod: 10, dueMonthAnchor: 1, dueBusinessDayRoll: 'NONE',
    competenceMonthOffset: 1, targetOffsetDays: 0, targetBusinessDayRoll: 'NONE', generationMonthOffset: 1, generationDayOfPeriod: 20,
    autoCompleteOnAllActivitiesDone: false, notifyViaWhatsapp: false, notifyViaEmail: false, visibleToClient: true, isActive: true,
    documentRequests: [], documentDeliveries: [], ...over,
  })
  const linked = async (startMonth: string, over: Partial<NewTemplate> = {}) => {
    const t = await template(over)
    const link = await createTestRecurringAssignment(t.id, org.id, { clientId: client.id, startMonth: day(`${startMonth}-01`) })
    return { ...t, linkId: link.id }
  }
  const dues = async (templateId: string) =>
    (await prisma.task.findMany({ where: { recurringTemplateId: templateId }, orderBy: { dueDate: 'asc' } })).map((t) => t.dueDate?.toISOString().slice(0, 10))
  return { org, client, template, linked, dues, actor: { id: admin.id, type: 'user' as const, role: 'ORG_ADMIN' } }
}
const startOf = async (id: string) => monthKey((await prisma.recurringTaskAssignment.findUniqueOrThrow({ where: { id } })).startMonth)

describe('what the daily check creates', () => {
  it('before the office day only the current month; from it on, the next one too', async () => {
    const o = await office()
    const t = await o.linked('2027-01')
    await runDailyCheck(day('2027-01-19'))
    expect(await o.dues(t.id)).toEqual(['2027-01-10'])
    await runDailyCheck(day('2027-01-20'))
    expect(await o.dues(t.id)).toEqual(['2027-01-10', '2027-02-10'])
  })

  it('worker stopped on the 20th: created on the 21st; a second run creates nothing', async () => {
    const o = await office()
    const t = await o.linked('2027-02')
    expect(await runDailyCheck(day('2027-01-21'))).toEqual({ generated: 1, failed: 0 })
    expect(await runDailyCheck(day('2027-01-21'))).toEqual({ generated: 0, failed: 0 })
    expect(await o.dues(t.id)).toEqual(['2027-02-10'])
  })

  it('linked on the 25th: the open months from the start on, nothing before it', async () => {
    const o = await office()
    const [both, next] = [await o.linked('2027-01'), await o.linked('2027-02')]
    await runDailyCheck(day('2027-01-25'))
    expect(await o.dues(both.id)).toEqual(['2027-01-10', '2027-02-10'])
    expect(await o.dues(next.id)).toEqual(['2027-02-10'])
  })

  it('a month that ended is not created on its own', async () => {
    const o = await office()
    const t = await o.linked('2026-10')
    await runDailyCheck(day('2027-01-05'))
    expect(await o.dues(t.id)).toEqual(['2027-01-10'])
  })

  it('extra lead opens months further ahead; the office day is its own', async () => {
    const o = await office()
    const t = await o.linked('2027-01')
    await prisma.recurringTaskTemplate.update({ where: { id: t.id }, data: { extraLeadMonths: 2 } })
    await prisma.organization.update({ where: { id: o.org.id }, data: { recurringGenerationDay: 5 } })
    await runDailyCheck(day('2027-01-05'))
    expect(await o.dues(t.id)).toEqual(['2027-01-10', '2027-02-10', '2027-03-10', '2027-04-10'])
  })

  it('weekly at the turn of the month: each week once, in the month it is due', async () => {
    const o = await office()
    const t = await o.linked('2027-01', { periodicity: 'WEEKLY', dueDayOfPeriod: 5, competenceMonthOffset: 0 })
    await runDailyCheck(day('2027-01-19'))
    await runDailyCheck(day('2027-01-20'))
    await runDailyCheck(day('2027-02-01'))
    expect(await o.dues(t.id)).toEqual([
      '2027-01-01', '2027-01-08', '2027-01-15', '2027-01-22', '2027-01-29', '2027-02-05', '2027-02-12', '2027-02-19', '2027-02-26',
    ])
  })

  it('a deleted task does not come back', async () => {
    const o = await office()
    const t = await o.linked('2027-02')
    await runDailyCheck(day('2027-02-02'))
    const task = await prisma.task.findFirstOrThrow({ where: { recurringTemplateId: t.id } })
    await deleteTask(task.id, o.org.id, o.actor)
    await runDailyCheck(day('2027-02-03'))
    expect(await o.dues(t.id)).toEqual([])
  })

  it('a failure is tried again the next day', async () => {
    const o = await office()
    const t = await o.linked('2027-02')
    const served = await prisma.clientAssignment.findFirstOrThrow({ where: { clientId: o.client.id } })
    await prisma.clientAssignment.delete({ where: { id: served.id } })
    expect(await runDailyCheck(day('2027-02-02'))).toEqual({ generated: 0, failed: 1 })
    await prisma.clientAssignment.create({ data: { clientId: served.clientId, departmentId: served.departmentId, userId: served.userId } })
    expect(await runDailyCheck(day('2027-02-03'))).toEqual({ generated: 1, failed: 0 })
    expect(await o.dues(t.id)).toEqual(['2027-02-10'])
  })

  it('"today" is the day in Brasília', async () => {
    const o = await office()
    const t = await o.linked('2027-02')
    // 01:00 UTC on the 20th is still the 19th there
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-20T01:00:00Z') })
    await runDailyCheck()
    expect(await o.dues(t.id)).toEqual([])
    vi.setSystemTime(new Date('2027-01-20T09:00:00Z'))
    await runDailyCheck()
    expect(await o.dues(t.id)).toEqual(['2027-02-10'])
  })

  it('one notice per client, from 8 a.m. in Brasília', async () => {
    const o = await office()
    await o.linked('2027-02')
    await o.linked('2027-02', { title: 'DCTF' })
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-20T09:00:00Z') })
    await runDailyCheck()
    const notices = await prisma.pendingNotice.findMany({ where: { organizationId: o.org.id, NOT: ONLY_BELL } })
    expect(notices.map((n) => n.nextAttemptAt.toISOString())).toEqual(['2027-01-20T11:00:00.000Z'])
    expect(notices[0].payload).toMatchObject({ event: 'RECURRING_TASKS_CREATED', clientId: o.client.id })
  })
})

describe('what is turned off', () => {
  it.each([
    ['suspended', { subscriptionStatus: 'SUSPENDED' as const }],
    ['cancelled', { subscriptionStatus: 'CANCELLED' as const }],
    ['past the grace period', { subscriptionStatus: 'GRACE_PERIOD' as const, gracePeriodEndsAt: new Date(Date.now() - 1000) }],
  ])('office %s creates nothing; back to active, the open months are covered', async (_name, data) => {
    const o = await office()
    const t = await o.linked('2027-01')
    await prisma.organization.update({ where: { id: o.org.id }, data })
    await runDailyCheck(day('2027-01-20'))
    expect(await o.dues(t.id)).toEqual([])
    await prisma.organization.update({ where: { id: o.org.id }, data: { subscriptionStatus: 'ACTIVE', gracePeriodEndsAt: null } })
    await runDailyCheck(day('2027-01-24'))
    expect(await o.dues(t.id)).toEqual(['2027-01-10', '2027-02-10'])
  })

  it('client, link or template off: nothing, and no failure either', async () => {
    const o = await office()
    const [a, b] = [await o.linked('2027-01'), await o.linked('2027-01', { title: 'DCTF' })]
    await prisma.recurringTaskAssignment.update({ where: { id: a.linkId }, data: { isActive: false } })
    await prisma.recurringTaskTemplate.update({ where: { id: b.id }, data: { isActive: false } })
    expect(await runDailyCheck(day('2027-01-20'))).toEqual({ generated: 0, failed: 0 })
    await prisma.recurringTaskAssignment.update({ where: { id: a.linkId }, data: { isActive: true } })
    await deleteClient(o.client.id, o.org.id)
    expect(await runDailyCheck(day('2027-01-20'))).toEqual({ generated: 0, failed: 0 })
    expect(await prisma.recurringGenerationLog.count({ where: { clientId: o.client.id } })).toBe(0)
  })

  it('an error in one office does not stop the next', async () => {
    const [a, b] = [await office(), await office()]
    const [ta, tb] = [await a.linked('2027-02'), await b.linked('2027-02')]
    const check = subscription.subscriptionStopped
    const spy = vi.spyOn(subscription, 'subscriptionStopped').mockImplementation(async (id) => {
      if (id === a.org.id) throw new Error('database blinked')
      return check(id)
    })
    await runDailyCheck(day('2027-02-02'))
    spy.mockRestore()
    expect(await a.dues(ta.id)).toEqual([])
    expect(await b.dues(tb.id)).toEqual(['2027-02-10'])
  })
})

describe('where the control starts', () => {
  const now = monthStart(new Date())

  it('client, link and template turned back on start again in the current month', async () => {
    const o = await office()
    const old = '2026-01'
    const [byClient, byLink, byTemplate] = [await o.linked(old), await o.linked(old, { title: 'B' }), await o.linked(old, { title: 'C' })]

    await updateAssignment(byLink.id, byLink.linkId, o.org.id, { isActive: false })
    await updateAssignment(byLink.id, byLink.linkId, o.org.id, { isActive: true })
    expect(await startOf(byLink.linkId)).toBe(monthKey(now))

    await updateTemplate(byTemplate.id, o.org.id, { isActive: false })
    await updateTemplate(byTemplate.id, o.org.id, { isActive: true })
    expect(await startOf(byTemplate.linkId)).toBe(monthKey(now))

    expect(await startOf(byClient.linkId)).toBe(old)
    await deleteClient(o.client.id, o.org.id)
    await reactivateClient(o.client.id, o.org.id)
    expect(await startOf(byClient.linkId)).toBe(monthKey(now))
  })

  it('a start still in the future stays where it is', async () => {
    const o = await office()
    const future = monthKey(addMonths(now, 5))
    const t = await o.linked(future)
    await updateTemplate(t.id, o.org.id, { isActive: false })
    await updateTemplate(t.id, o.org.id, { isActive: true })
    expect(await startOf(t.linkId)).toBe(future)
  })

  it('monthly → weekly: no weeks in the months already open', async () => {
    const o = await office()
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-20T12:00:00Z') })
    const t = await o.linked('2027-01')
    await runDailyCheck()
    await updateTemplate(t.id, o.org.id, { periodicity: 'WEEKLY', dueDayOfPeriod: 5 })
    expect(await startOf(t.linkId)).toBe('2027-03')
    await runDailyCheck()
    expect(await o.dues(t.id)).toEqual(['2027-01-10', '2027-02-10'])
    vi.setSystemTime(new Date('2027-02-20T12:00:00Z'))
    await runDailyCheck()
    expect(await o.dues(t.id)).toEqual(['2027-01-10', '2027-02-10', '2027-03-05', '2027-03-12', '2027-03-19', '2027-03-26'])
  })

  it('saving without changing the periodicity moves nothing', async () => {
    const o = await office()
    const t = await o.linked('2026-01')
    await updateTemplate(t.id, o.org.id, { title: 'DAS mensal', periodicity: 'MONTHLY', isActive: true })
    expect(await startOf(t.linkId)).toBe('2026-01')
  })
})
