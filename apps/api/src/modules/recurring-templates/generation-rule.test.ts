import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { app } from '@/test/setup'
import { prisma } from '@/lib/prisma'
import { noticeQueue } from '@/lib/queue'
import {
  createTestPlan, createTestOrg, createTestUser, createTestDepartment, createTestClient, createTestRecurringAssignment, getAuthHeader,
} from '@/test/helpers'
import { createTemplate, getFailedGenerations, type NewTemplate } from './recurring-templates.service'
import { getMissingOccurrences, previewGenerationRule, setGenerationDay, skipOccurrences } from './generation-rule'
import { runDailyCheck } from './daily-check'
import { addMonths, monthKey, monthStart, occurrencesInMonth, openMonths, type Occurrence } from './occurrences'
import { generateOccurrence } from './generate-occurrence'
import { startOfTodayInBRT } from '@/lib/date-only'

const day = (s: string) => new Date(`${s}T00:00:00.000Z`)
beforeEach(() => { vi.spyOn(noticeQueue, 'add').mockResolvedValue({} as never) })
afterEach(() => { vi.restoreAllMocks() })

async function office() {
  const org = await createTestOrg((await createTestPlan()).id)
  const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
  const manager = await createTestUser(org.id, { role: 'ORG_MANAGER' })
  const dept = await createTestDepartment(org.id)
  const client = await createTestClient(org.id, { name: 'ACME' })
  const linked = async (startMonth: string, over: Partial<NewTemplate> = {}, clientId = client.id) => {
    const t = await createTemplate(org.id, {
      departmentId: dept.id, title: 'DAS', periodicity: 'MONTHLY', priority: 'MEDIUM', dueDayOfPeriod: 10, dueMonthAnchor: 1, dueBusinessDayRoll: 'NONE',
      competenceMonthOffset: 1, targetOffsetDays: 0, targetBusinessDayRoll: 'NONE', generationMonthOffset: 1, generationDayOfPeriod: 20,
      autoCompleteOnAllActivitiesDone: false, notifyViaWhatsapp: false, notifyViaEmail: false, visibleToClient: true, isActive: true,
      documentRequests: [], documentDeliveries: [], ...over,
    })
    await createTestRecurringAssignment(t.id, org.id, { clientId, startMonth: day(`${startMonth}-01`) })
    return t
  }
  const call = async (who: { email: string }, method: 'GET' | 'PUT' | 'POST' | 'PATCH', url: string, payload?: object) =>
    app.inject({ method, url: `/recurring-templates${url}`, headers: { authorization: await getAuthHeader(who.email, 'Test@1234') }, payload })
  return { org, admin, manager, dept, client, linked, call, actor: { id: admin.id, type: 'user' as const, role: 'ORG_ADMIN' } }
}

interface Event { entity_id: string; actor_id: string; changes: unknown; snapshot: unknown }
const events = (orgId: string, action: string) =>
  prisma.$queryRaw<Event[]>`SELECT entity_id, actor_id, changes, snapshot FROM audit.events WHERE chain_key = ${orgId} AND action = ${action}`

describe('generation day of the office', () => {
  it('starts at 20; the admin changes it and it stays in the audit trail', async () => {
    const o = await office()
    expect((await o.call(o.manager, 'GET', '/generation-rule')).json()).toEqual({ day: 20 })
    const res = await o.call(o.admin, 'PUT', '/generation-rule', { day: 5 })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ day: 5 })
    const [event] = await events(o.org.id, 'recurring.rule_changed')
    expect(event.changes).toEqual({ day: [20, 5] })
    // Saving the same day is not a change
    await o.call(o.admin, 'PUT', '/generation-rule', { day: 5 })
    expect(await events(o.org.id, 'recurring.rule_changed')).toHaveLength(1)
  })

  it.each([0, 29, 1.5, '5'])('day %s → 400', async (value) => {
    const o = await office()
    expect((await o.call(o.admin, 'PUT', '/generation-rule', { day: value })).statusCode).toBe(400)
  })

  it('manager cannot change the rule nor skip → 403', async () => {
    const o = await office()
    const t = await o.linked('2027-01')
    expect((await o.call(o.manager, 'PUT', '/generation-rule', { day: 5 })).statusCode).toBe(403)
    expect((await o.call(o.manager, 'POST', '/occurrences/skip', { templateId: t.id, items: [{ clientId: o.client.id, duePeriod: '2027-01' }] })).statusCode).toBe(403)
  })

  it('extra lead: 0 to 6', async () => {
    const o = await office()
    const t = await o.linked('2027-01')
    expect((await o.call(o.admin, 'PATCH', `/${t.id}`, { extraLeadMonths: 7 })).statusCode).toBe(400)
    const ok = await o.call(o.admin, 'PATCH', `/${t.id}`, { extraLeadMonths: 6 })
    expect(ok.statusCode).toBe(200)
    expect(ok.json()).toMatchObject({ extraLeadMonths: 6 })
  })
})

describe('preview of a rule change', () => {
  it('says the months it opens and how many tasks, the same the daily check then creates', async () => {
    const o = await office()
    await o.linked('2027-01')
    await o.linked('2027-01', { title: 'DCTF' })
    await runDailyCheck(day('2027-01-10'))
    const preview = await previewGenerationRule(o.org.id, { day: 5 }, day('2027-01-10'))
    expect(preview).toEqual({ months: ['2027-02'], tasks: 2, firstUnopenedMonth: '2027-02' })
    await setGenerationDay(o.org.id, 5, o.actor)
    expect(await runDailyCheck(day('2027-01-10'))).toEqual({ generated: 2, failed: 0 })
  })

  it('a later day opens nothing', async () => {
    const o = await office()
    await o.linked('2027-01')
    expect(await previewGenerationRule(o.org.id, { day: 28 }, day('2027-01-22'))).toMatchObject({ months: [], tasks: 0 })
  })

  it('extra lead of one template', async () => {
    const o = await office()
    const t = await o.linked('2027-01')
    await o.linked('2027-01', { title: 'DCTF' })
    await runDailyCheck(day('2027-01-10'))
    expect(await previewGenerationRule(o.org.id, { templateId: t.id, extraLeadMonths: 2 }, day('2027-01-10'))).toMatchObject({ months: ['2027-02', '2027-03'], tasks: 2 })
  })

  it('new periodicity starts at the first month not open: nothing at once', async () => {
    const o = await office()
    const t = await o.linked('2027-01')
    await runDailyCheck(day('2027-01-22'))
    expect(await previewGenerationRule(o.org.id, { templateId: t.id, periodicity: 'WEEKLY', dueDayOfPeriod: 5 }, day('2027-01-22')))
      .toEqual({ months: [], tasks: 0, firstUnopenedMonth: '2027-03' })
  })

  it('template of another office → 404', async () => {
    const [a, b] = [await office(), await office()]
    const t = await b.linked('2027-01')
    expect((await a.call(a.admin, 'POST', '/generation-rule/preview', { templateId: t.id, extraLeadMonths: 1 })).statusCode).toBe(404)
  })
})

describe('what is missing', () => {
  it('lists the open months left out of the automatic control, until created or skipped', async () => {
    const o = await office()
    const t = await o.linked('2027-03') // as the deploy leaves the existing links
    const missing = await getMissingOccurrences(o.org.id, day('2027-01-22'))
    expect(missing).toEqual([
      expect.objectContaining({ templateId: t.id, templateTitle: 'DAS', clientId: o.client.id, clientName: 'ACME', duePeriod: '2027-01' }),
      expect.objectContaining({ duePeriod: '2027-02' }),
    ])
    await skipOccurrences(o.org.id, { templateId: t.id, items: [{ clientId: o.client.id, duePeriod: '2027-01' }] }, o.actor)
    expect((await getMissingOccurrences(o.org.id, day('2027-01-22'))).map((m) => m.duePeriod)).toEqual(['2027-02'])
  })

  it('what the daily check will do on its own is not missing; other offices are not listed', async () => {
    const [a, b] = [await office(), await office()]
    await a.linked('2027-01')
    await b.linked('2027-03')
    expect(await getMissingOccurrences(a.org.id, day('2027-01-22'))).toEqual([])
    expect((await a.call(a.manager, 'GET', '/missing')).statusCode).toBe(200)
  })
})

describe('periodicity changed', () => {
  const today = startOfTodayInBRT(new Date())
  const thisMonth = monthStart(today)

  it('the open months already answered are not offered again under the new periodicity', async () => {
    const o = await office()
    const t = await o.linked(monthKey(thisMonth))
    await runDailyCheck(today)
    const before = await prisma.task.count()
    expect((await o.call(o.admin, 'PATCH', `/${t.id}`, { periodicity: 'WEEKLY', dueDayOfPeriod: 5 })).statusCode).toBe(200)
    expect(await getMissingOccurrences(o.org.id, today)).toEqual([])
    await runDailyCheck(today)
    expect(await prisma.task.count()).toBe(before)
  })

  it('nor doubled in a month created ahead, when it opens', async () => {
    const o = await office()
    const t = await o.linked(monthKey(thisMonth))
    await runDailyCheck(today)
    const link = await prisma.recurringTaskAssignment.findFirstOrThrow({ where: { templateId: t.id } })
    const ahead = addMonths(thisMonth, 4)
    await o.call(o.admin, 'POST', `/${t.id}/assignments/bulk-generate`, { dueMonth: ahead.toISOString(), assignmentIds: [link.id] })
    await o.call(o.admin, 'PATCH', `/${t.id}`, { periodicity: 'WEEKLY', dueDayOfPeriod: 5 })
    const before = await prisma.task.count()
    await runDailyCheck(ahead)
    expect(await prisma.task.count()).toBe(before)
  })

  it('nor in a past month asked for later, even for a client unlinked and linked again', async () => {
    const o = await office()
    const past = addMonths(thisMonth, -2)
    const t = await o.linked(monthKey(thisMonth))
    const link = await prisma.recurringTaskAssignment.findFirstOrThrow({ where: { templateId: t.id } })
    await o.call(o.admin, 'POST', `/${t.id}/assignments/bulk-generate`, { dueMonth: past.toISOString(), assignmentIds: [link.id] })
    await prisma.recurringTaskAssignment.delete({ where: { id: link.id } })
    await o.call(o.admin, 'PATCH', `/${t.id}`, { periodicity: 'WEEKLY', dueDayOfPeriod: 5 })
    await createTestRecurringAssignment(t.id, o.org.id, { clientId: o.client.id, startMonth: thisMonth })
    const preview = await o.call(o.admin, 'POST', '/batches/preview', { templateIds: [t.id], clientIds: [o.client.id], months: [monthKey(past)] })
    expect(preview.json()).toMatchObject({ toCreate: 0 })
  })

  it('an open month that had no answer yet is offered, not hidden', async () => {
    const o = await office()
    const t = await o.linked(monthKey(thisMonth)) // linked, and the daily check has not run
    await o.call(o.admin, 'PATCH', `/${t.id}`, { periodicity: 'WEEKLY', dueDayOfPeriod: 5 })
    expect((await getMissingOccurrences(o.org.id, today)).map((m) => m.dueMonth.slice(0, 7))).toContain(monthKey(thisMonth))
  })

  it('nor the ones created by hand before the control of the link started', async () => {
    const o = await office()
    const t = await o.linked(monthKey(addMonths(thisMonth, 3)))
    const link = await prisma.recurringTaskAssignment.findFirstOrThrow({ where: { templateId: t.id } })
    await o.call(o.admin, 'POST', `/${t.id}/assignments/bulk-generate`, { dueMonth: thisMonth.toISOString(), assignmentIds: [link.id] })
    await o.call(o.admin, 'PATCH', `/${t.id}`, { periodicity: 'WEEKLY', dueDayOfPeriod: 5 })
    const months = (await getMissingOccurrences(o.org.id, today)).map((m) => m.dueMonth.slice(0, 7))
    expect(months).not.toContain(monthKey(thisMonth))
    // An open month nobody ever answered is still missing
    expect(new Set(months)).toEqual(new Set(openMonths(today, 20, 0).slice(1).map(monthKey)))
  })

  const change = (o: Awaited<ReturnType<typeof office>>, id: string, to: object) => o.call(o.admin, 'PATCH', `/${id}`, to)
  const WEEKLY = { periodicity: 'WEEKLY', dueDayOfPeriod: 5 }
  const MONTHLY = { periodicity: 'MONTHLY', dueDayOfPeriod: 10 }
  // Created by hand in a past month, whatever the periodicity is now
  const create = async (o: Awaited<ReturnType<typeof office>>, id: string, month: Date, duePeriod?: string) => {
    const link = await prisma.recurringTaskAssignment.findFirstOrThrow({ where: { templateId: id } })
    return (await o.call(o.admin, 'POST', `/${id}/assignments/bulk-generate`, { dueMonth: month.toISOString(), duePeriod, assignmentIds: [link.id] })).json()
  }
  const previewOf = async (o: Awaited<ReturnType<typeof office>>, id: string, month: Date) =>
    (await o.call(o.admin, 'POST', '/batches/preview', { templateIds: [id], clientIds: [o.client.id], months: [monthKey(month)] })).json()

  it('two changes in a row, the one between not due in the month: still not doubled', async () => {
    const o = await office()
    const past = addMonths(thisMonth, -2)
    const t = await o.linked(monthKey(thisMonth), WEEKLY as Partial<NewTemplate>)
    await create(o, t.id, past)
    await change(o, t.id, { periodicity: 'ANNUAL', dueDayOfPeriod: 10, dueMonthAnchor: thisMonth.getUTCMonth() + 1 })
    await change(o, t.id, MONTHLY)
    expect(await previewOf(o, t.id, past)).toMatchObject({ toCreate: 0, exists: 1, skipped: 0 })
    expect(await create(o, t.id, past)).toMatchObject({ generated: 0, alreadyExists: 1 })
  })

  it('a month that has its task counts as existing, not as skipped; asking for the skipped ones does not double it', async () => {
    const o = await office()
    const past = addMonths(thisMonth, -2)
    const t = await o.linked(monthKey(thisMonth))
    await create(o, t.id, past)
    await change(o, t.id, WEEKLY)
    expect(await previewOf(o, t.id, past)).toMatchObject({ toCreate: 0, skipped: 0 })
    const all = await o.call(o.admin, 'POST', '/batches/preview', { templateIds: [t.id], clientIds: [o.client.id], months: [monthKey(past)], includeSkipped: true })
    expect(all.json()).toMatchObject({ toCreate: 0 })
    // Nobody skipped anything: the history does not say so
    expect((await o.call(o.admin, 'GET', `/${t.id}/generation-log`)).json()).toEqual([expect.objectContaining({ status: 'SUCCESS', dueMonth: monthKey(past) })])
  })

  it('its task deleted, the month can be asked for again', async () => {
    const o = await office()
    const past = addMonths(thisMonth, -2)
    const t = await o.linked(monthKey(thisMonth))
    await create(o, t.id, past)
    await change(o, t.id, WEEKLY)
    const task = await prisma.task.findFirstOrThrow({ where: { recurringTemplateId: t.id } })
    await app.inject({ method: 'DELETE', url: `/tasks/${task.id}`, headers: { authorization: await getAuthHeader(o.admin.email, 'Test@1234') } })
    const preview = await previewOf(o, t.id, past)
    expect(preview).toMatchObject({ toCreate: 0, exists: 0 })
    expect(preview.skipped).toBeGreaterThanOrEqual(4)
  })

  it('a failure of the old periodicity: trying again creates the month as it is now, and it leaves the list', async () => {
    const o = await office()
    const past = addMonths(thisMonth, -2)
    const t = await o.linked(monthKey(thisMonth))
    const served = await prisma.clientAssignment.findFirstOrThrow({ where: { clientId: o.client.id } })
    await prisma.clientAssignment.delete({ where: { id: served.id } })
    await create(o, t.id, past)
    await prisma.clientAssignment.create({ data: served })
    await change(o, t.id, WEEKLY)
    const [failure] = await getFailedGenerations(o.org.id)
    expect(failure).toMatchObject({ duePeriod: monthKey(past), dueMonth: past.toISOString() })
    const result = await create(o, t.id, past, monthKey(past))
    expect(result.failed).toEqual([])
    expect(result.generated).toBeGreaterThanOrEqual(4)
    expect(await getFailedGenerations(o.org.id)).toEqual([])
  })

  it('one skipped week does not skip the month: it is offered; all of them skipped do', async () => {
    const o = await office()
    const past = addMonths(thisMonth, -2)
    const t = await o.linked(monthKey(thisMonth), WEEKLY as Partial<NewTemplate>)
    const weeks = occurrencesInMonth(past, { ...t, ...WEEKLY, periodicity: 'WEEKLY' }).map((w) => ({ clientId: o.client.id, duePeriod: w.duePeriod }))
    await skipOccurrences(o.org.id, { templateId: t.id, items: weeks.slice(0, 1) }, o.actor)
    await change(o, t.id, MONTHLY)
    expect(await previewOf(o, t.id, past)).toMatchObject({ toCreate: 1, skipped: 0 })
    await change(o, t.id, WEEKLY)
    await skipOccurrences(o.org.id, { templateId: t.id, items: weeks }, o.actor)
    await change(o, t.id, MONTHLY)
    expect(await previewOf(o, t.id, past)).toMatchObject({ toCreate: 0, skipped: 1 })
  })

  it('skipping the month as it is now takes the old failure off the list too', async () => {
    const o = await office()
    const t = await o.linked(monthKey(thisMonth))
    await prisma.recurringGenerationLog.create({ data: { templateId: t.id, clientId: o.client.id, duePeriod: monthKey(thisMonth), dueMonth: thisMonth, competence: thisMonth, status: 'FAILED', errorMessage: 'x' } })
    await change(o, t.id, WEEKLY)
    const items = (await getMissingOccurrences(o.org.id, today)).filter((m) => m.dueMonth === thisMonth.toISOString()).map(({ clientId, duePeriod }) => ({ clientId, duePeriod }))
    await skipOccurrences(o.org.id, { templateId: t.id, items }, o.actor)
    expect(await getFailedGenerations(o.org.id)).toEqual([])
  })

  it('an old failure whose month is partly skipped: the rest is created, with no failure in the answer', async () => {
    const o = await office()
    const past = addMonths(thisMonth, -2)
    const t = await o.linked(monthKey(thisMonth))
    await change(o, t.id, WEEKLY)
    const [first] = occurrencesInMonth(past, { ...t, ...WEEKLY, periodicity: 'WEEKLY' })
    await skipOccurrences(o.org.id, { templateId: t.id, items: [{ clientId: o.client.id, duePeriod: first.duePeriod }] }, o.actor)
    await prisma.recurringGenerationLog.create({ data: { templateId: t.id, clientId: o.client.id, duePeriod: monthKey(past), dueMonth: past, competence: past, status: 'FAILED', errorMessage: 'x' } })
    const result = await create(o, t.id, past, monthKey(past))
    expect(result.failed).toEqual([])
    expect(result.generated).toBeGreaterThanOrEqual(3)
  })

  it('weekly and monthly at the same time for the same month: only one of them creates', async () => {
    const o = await office()
    const t = await o.linked(monthKey(thisMonth))
    const one = (occurrence: Occurrence) => generateOccurrence({ organizationId: o.org.id, templateId: t.id, clientId: o.client.id, occurrence, allowSkipped: false })
    // The first one also creates the board; the rest really run together
    await one(occurrencesInMonth(thisMonth, t)[0])
    for (let n = 1; n <= 6; n++) {
      const month = addMonths(thisMonth, n)
      const both = await Promise.all([occurrencesInMonth(month, { ...t, ...WEEKLY, periodicity: 'WEEKLY' })[0], occurrencesInMonth(month, t)[0]].map(one))
      expect(both.map((r) => r.status).sort()).toEqual(['ALREADY_EXISTS', 'SUCCESS'])
    }
    expect(await prisma.task.count()).toBe(7)
  })

  it('a failed week of a month that has other weeks: says why it is not created', async () => {
    const o = await office()
    const past = addMonths(thisMonth, -2)
    const t = await o.linked(monthKey(thisMonth), WEEKLY as Partial<NewTemplate>)
    await create(o, t.id, past)
    const log = await prisma.recurringGenerationLog.findFirstOrThrow({ where: { templateId: t.id } })
    await prisma.recurringGenerationLog.update({ where: { id: log.id }, data: { status: 'FAILED', taskId: null, errorMessage: 'x' } })
    await change(o, t.id, MONTHLY)
    const result = await create(o, t.id, past, log.duePeriod!)
    expect(result).toMatchObject({ generated: 0, failed: [{ errorMessage: expect.stringContaining('já tem tarefa') }] })
    expect(await getFailedGenerations(o.org.id)).toHaveLength(1)
  })
})

describe('what a manager sees of the missing', () => {
  it('only clients served by the departments of the manager', async () => {
    const o = await office()
    await o.linked('2020-01')
    const t = await prisma.recurringTaskTemplate.findFirstOrThrow({ where: { organizationId: o.org.id } })
    await prisma.recurringTaskAssignment.updateMany({ where: { templateId: t.id }, data: { startMonth: addMonths(monthStart(new Date()), 3) } })
    const seen = async (who: { email: string }) => ((await o.call(who, 'GET', '/missing')).json() as unknown[]).length
    expect(await seen(o.admin)).toBeGreaterThan(0)
    expect(await seen(o.manager)).toBe(0)
    await prisma.userDepartment.create({ data: { userId: o.manager.id, departmentId: o.dept.id } })
    expect(await seen(o.manager)).toBe(await seen(o.admin))
  })
})

describe('what a manager sees of a recurrence', () => {
  it('a repeated search parameter is refused, not an error of the server', async () => {
    const o = await office()
    const t = await o.linked('2027-01')
    expect((await o.call(o.admin, 'GET', `/${t.id}/assignments?q=a&q=b`)).statusCode).toBe(400)
  })

  it('failures, links and history only of the clients of their departments; the admin sees all', async () => {
    const o = await office()
    const t = await o.linked('2027-01')
    await prisma.recurringGenerationLog.create({ data: { templateId: t.id, clientId: o.client.id, duePeriod: '2027-01', dueMonth: day('2027-01-01'), competence: day('2026-12-01'), status: 'FAILED', errorMessage: 'x' } })
    const seen = async (who: { email: string }) => Promise.all(['/failed-generations', `/${t.id}/assignments`, `/${t.id}/generation-log`].map(async (url) => (await o.call(who, 'GET', url)).json().length))
    expect(await seen(o.admin)).toEqual([1, 1, 1])
    expect(await seen(o.manager)).toEqual([0, 0, 0])
    await prisma.userDepartment.create({ data: { userId: o.manager.id, departmentId: o.dept.id } })
    expect(await seen(o.manager)).toEqual([1, 1, 1])
  })
})

describe('one failed week', () => {
  it('comes with the month it is due for that client (state rule)', async () => {
    const o = await office()
    await prisma.client.update({ where: { id: o.client.id }, data: { estado: 'SP' } })
    // Monday by default, Friday in SP: the week of 29/03/2027 is due on 02/04 there
    const t = await o.linked('2027-01', { periodicity: 'WEEKLY', dueDayOfPeriod: 1, dueScope: 'STATE', dueRules: [{ uf: 'SP', dueDayOfPeriod: 5, dueBusinessDayRoll: 'NONE' }] })
    await prisma.clientAssignment.deleteMany({ where: { clientId: o.client.id } })
    const link = await prisma.recurringTaskAssignment.findFirstOrThrow({ where: { templateId: t.id } })
    await o.call(o.admin, 'POST', `/${t.id}/assignments/bulk-generate`, { dueMonth: '2027-04-01T00:00:00.000Z', duePeriod: '2027-W13', assignmentIds: [link.id] })
    expect((await getFailedGenerations(o.org.id))[0]).toMatchObject({ duePeriod: '2027-W13', dueMonth: '2027-04-01T00:00:00.000Z' })
  })

  it('that moved to the next month when the client was fixed is still created', async () => {
    const o = await office()
    // Monday by default, Friday in SP. Without a state the failure is kept under March; in SP it is due on 02/04
    const t = await o.linked('2027-01', { periodicity: 'WEEKLY', dueDayOfPeriod: 1, dueScope: 'STATE', dueRules: [{ uf: 'SP', dueDayOfPeriod: 5, dueBusinessDayRoll: 'NONE' }] })
    await prisma.client.update({ where: { id: o.client.id }, data: { estado: null } })
    const link = await prisma.recurringTaskAssignment.findFirstOrThrow({ where: { templateId: t.id } })
    const retry = async (dueMonth: string) => (await o.call(o.admin, 'POST', `/${t.id}/assignments/bulk-generate`, { dueMonth, duePeriod: '2027-W13', assignmentIds: [link.id] })).json()
    await retry('2027-03-01T00:00:00.000Z')
    const [failure] = await getFailedGenerations(o.org.id)
    expect(failure.dueMonth).toBe('2027-03-01T00:00:00.000Z')
    await prisma.client.update({ where: { id: o.client.id }, data: { estado: 'SP' } })
    expect(await retry(failure.dueMonth)).toMatchObject({ generated: 1, failed: [] })
    expect(await getFailedGenerations(o.org.id)).toEqual([])
  })

  it('is tried again alone, not the whole month', async () => {
    const o = await office()
    const t = await o.linked('2027-01', { periodicity: 'WEEKLY', dueDayOfPeriod: 5 })
    const link = await prisma.recurringTaskAssignment.findFirstOrThrow({ where: { templateId: t.id } })
    const res = await o.call(o.admin, 'POST', `/${t.id}/assignments/bulk-generate`, { dueMonth: '2027-02-01T00:00:00.000Z', duePeriod: '2027-W05', assignmentIds: [link.id] })
    expect(res.json()).toMatchObject({ generated: 1, failed: [] })
    const log = (await o.call(o.admin, 'GET', `/${t.id}/generation-log`)).json()
    // The week of 01/02, due on Friday 05/02
    expect(log).toEqual([expect.objectContaining({ duePeriod: '2027-W05', dueMonth: '2027-02' })])
  })
})

describe('skipping', () => {
  it('only around today: 12 months to each side', async () => {
    const o = await office()
    const t = await o.linked('2027-01')
    expect((await o.call(o.admin, 'POST', '/occurrences/skip', { templateId: t.id, items: [{ clientId: o.client.id, duePeriod: '9999-01' }] })).statusCode).toBe(400)
  })

  it('a skipped failure leaves the alert, does not come back and is in the audit trail', async () => {
    const o = await office()
    const t = await o.linked('2027-01')
    await prisma.clientAssignment.deleteMany({ where: { clientId: o.client.id } })
    await runDailyCheck(day('2027-01-05'))
    expect(await getFailedGenerations(o.org.id)).toHaveLength(1)
    const res = await o.call(o.admin, 'POST', '/occurrences/skip', { templateId: t.id, items: [{ clientId: o.client.id, duePeriod: '2027-01' }] })
    expect(res.json()).toEqual({ skipped: 1 })
    expect(await getFailedGenerations(o.org.id)).toEqual([])
    expect(await runDailyCheck(day('2027-01-06'))).toEqual({ generated: 0, failed: 0 })
    const [event] = await events(o.org.id, 'recurring.occurrence_skipped')
    expect(event).toMatchObject({ entity_id: t.id, actor_id: o.admin.id })
    expect(event.snapshot).toEqual({ items: [{ clientId: o.client.id, duePeriod: '2027-01' }] })
  })

  it('an occurrence that has its task is left alone', async () => {
    const o = await office()
    const t = await o.linked('2027-01')
    await runDailyCheck(day('2027-01-05'))
    expect(await skipOccurrences(o.org.id, { templateId: t.id, items: [{ clientId: o.client.id, duePeriod: '2027-01' }] }, o.actor)).toEqual({ skipped: 0 })
    expect(await prisma.recurringGenerationLog.findFirstOrThrow({ where: { templateId: t.id } })).toMatchObject({ status: 'SUCCESS' })
    expect(await events(o.org.id, 'recurring.occurrence_skipped')).toEqual([])
  })

  it('template or client of another office is refused; a period the recurrence does not have too', async () => {
    const [a, b] = [await office(), await office()]
    const [ta, tb] = [await a.linked('2027-01'), await b.linked('2027-01')]
    const skip = (templateId: string, clientId: string, duePeriod = '2027-01') => a.call(a.admin, 'POST', '/occurrences/skip', { templateId, items: [{ clientId, duePeriod }] })
    expect((await skip(tb.id, b.client.id)).statusCode).toBe(404)
    expect((await skip(ta.id, b.client.id)).statusCode).toBe(404)
    expect((await skip(ta.id, a.client.id, '2027-W05')).statusCode).toBe(400)
    expect((await skip(ta.id, a.client.id, '2027-13')).statusCode).toBe(400)
    expect(await prisma.recurringGenerationLog.count()).toBe(0)
  })
})
