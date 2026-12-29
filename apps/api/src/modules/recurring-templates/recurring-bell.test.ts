import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { prisma } from '@/lib/prisma'
import * as mailer from '@/lib/mailer'
import * as sse from '@/lib/sse'
import * as inboxEvents from '@/modules/inbox/inbox-events'
import { noticeQueue } from '@/lib/queue'
import { processNotice } from '@/workers/notices.worker'
import {
  createTestPlan, createTestOrg, createTestUser, createTestDepartment, createTestClient, createTestRecurringAssignment, createTestClientUser, grantClientAccess, serveClientDepartment,
} from '@/test/helpers'
import { createTemplate, type NewTemplate } from './recurring-templates.service'
import { generateOccurrence } from './generate-occurrence'
import { occurrencesInMonth, parseMonth } from './occurrences'
import { noticeClient } from './recurring-notices'

// The bell of the recurring tasks a client got together: the same moment as the e-mail, and neither waits for
// the other
beforeEach(() => {
  vi.spyOn(mailer, 'sendEmail').mockResolvedValue(undefined)
  vi.spyOn(noticeQueue, 'add').mockResolvedValue({} as never)
})
afterEach(() => { vi.restoreAllMocks() })

async function office(config: Partial<{ taskCreated: boolean; taskBlocked: boolean; emailEnabled: boolean }> = {}) {
  const org = await createTestOrg((await createTestPlan()).id)
  const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
  const [fiscal, folha] = [await createTestDepartment(org.id), await createTestDepartment(org.id)]
  const client = await createTestClient(org.id, { name: 'Padaria Central' })
  for (const d of [fiscal, folha]) await serveClientDepartment(client.id, d.id, admin.id)
  await prisma.notificationConfig.create({ data: { organizationId: org.id, taskCreated: true, taskBlocked: true, whatsappEnabled: false, emailEnabled: true, ...config } })
  await prisma.clientUserAccess.deleteMany({ where: { clientId: client.id } })
  const person = async (name: string, departments: string[]) => {
    const { clientUser } = await createTestClientUser(org.id, { name })
    for (const d of departments) await grantClientAccess(clientUser.id, client.id, d)
    return clientUser
  }
  const ana = await person('Ana', [fiscal.id, folha.id])
  const fin = await person('Financeiro', [fiscal.id])
  const task = async (title: string, over: Partial<NewTemplate> = {}) => {
    const template = await createTemplate(org.id, {
      departmentId: fiscal.id, title, periodicity: 'MONTHLY', priority: 'MEDIUM', dueDayOfPeriod: 10, dueMonthAnchor: 1, dueBusinessDayRoll: 'NONE',
      competenceMonthOffset: 1, targetOffsetDays: 0, targetBusinessDayRoll: 'NONE', generationMonthOffset: 1, generationDayOfPeriod: 20,
      autoCompleteOnAllActivitiesDone: false, notifyViaWhatsapp: true, notifyViaEmail: true, visibleToClient: true, isActive: true,
      documentRequests: [], documentDeliveries: [], ...over,
    })
    await createTestRecurringAssignment(template.id, org.id, { clientId: client.id })
    const r = await generateOccurrence({ organizationId: org.id, templateId: template.id, clientId: client.id, occurrence: occurrencesInMonth(parseMonth('2027-02'), template)[0], allowSkipped: false })
    if (r.status !== 'SUCCESS') throw new Error(JSON.stringify(r))
    return r.taskId
  }
  const waiting = () => prisma.pendingNotice.findMany({ where: { organizationId: org.id }, orderBy: { createdAt: 'asc' } })
  const send = async () => { for (const n of await waiting()) await processNotice(n.id) }
  return { org, client, fiscal, folha, ana, fin, task, waiting, send, tell: (at?: Date) => noticeClient(org.id, client.id, at) }
}
const bell = async (clientUserId: string) =>
  (await prisma.inAppNotification.findMany({ where: { recipientClientUserId: clientUserId } })).map(({ type, title, body, link }) => ({ type, title, body, link }))

describe('sino das tarefas recorrentes', () => {
  it('one notice per person, with what each may see', async () => {
    const o = await office()
    await o.task('DAS')
    await o.task('Folha', { departmentId: o.folha.id, documentRequests: [{ name: 'Ponto' }] })
    await o.tell()
    await o.send()
    expect(await bell(o.ana.id)).toEqual([{ type: 'DOCUMENT_REQUESTED', title: '2 tarefas novas, 1 com documento a enviar', body: 'Padaria Central: DAS, Folha', link: '/portal/send?competence=2027-01' }])
    expect(await bell(o.fin.id)).toEqual([{ type: 'TASK_CREATED', title: 'Nova tarefa: "DAS"', body: 'Padaria Central', link: '/portal/home' }])
  })

  it('waits for the hour of the e-mail: nobody is called at dawn', async () => {
    const o = await office()
    await o.task('DAS')
    await o.tell(new Date(Date.now() + 3 * 3_600_000))
    await o.send()
    expect(await bell(o.fin.id)).toEqual([])
    const times = (await o.waiting()).map((n) => n.nextAttemptAt.getTime())
    expect(times).toHaveLength(2)
    expect(times[0]).toBe(times[1])
  })

  it('rings with every message of the office turned off', async () => {
    const o = await office({ taskCreated: false, taskBlocked: false, emailEnabled: false })
    await o.task('DAS', { notifyViaEmail: false, notifyViaWhatsapp: false })
    await o.tell()
    await o.send()
    expect(mailer.sendEmail).not.toHaveBeenCalled()
    expect(await bell(o.fin.id)).toHaveLength(1)
  })

  it('the e-mail that fails does not hold the bell, and trying it again does not ring twice', async () => {
    const o = await office()
    await o.task('DAS')
    vi.mocked(mailer.sendEmail).mockRejectedValue(new Error('provider down'))
    await o.tell()
    await o.send()
    expect(await bell(o.fin.id)).toHaveLength(1)
    await prisma.pendingNotice.updateMany({ data: { nextAttemptAt: new Date() } })
    await o.send()
    expect(await bell(o.fin.id)).toHaveLength(1)
  })

  it('the bell that fails does not hold the e-mail, and is tried again', async () => {
    const o = await office()
    await o.task('DAS')
    await o.tell()
    const broken = vi.spyOn(inboxEvents, 'taskNotices').mockRejectedValue(new Error('database gone'))
    await o.send()
    expect(mailer.sendEmail).toHaveBeenCalled()
    expect(await bell(o.fin.id)).toEqual([])
    broken.mockRestore()
    await prisma.pendingNotice.updateMany({ data: { nextAttemptAt: new Date() } })
    await o.send()
    expect(await bell(o.fin.id)).toHaveLength(1)
  })

  it('leaves out what was hidden, disregarded or finished meanwhile', async () => {
    const o = await office()
    const [hidden, dropped, done] = [await o.task('A'), await o.task('B'), await o.task('C')]
    await o.tell()
    await prisma.task.update({ where: { id: hidden }, data: { visibleToClient: false } })
    await prisma.task.update({ where: { id: dropped }, data: { status: 'DISREGARDED' } })
    await prisma.task.update({ where: { id: done }, data: { status: 'DONE' } })
    await o.send()
    expect(await bell(o.fin.id)).toEqual([])
    expect(await o.waiting()).toEqual([])
  })

  it('tasks adjusted to a template say they were updated', async () => {
    const o = await office()
    const taskIds = [await o.task('DAS'), await o.task('ISS')]
    await prisma.recurringGenerationLog.updateMany({ data: { noticeDueAt: null } })
    await prisma.pendingNotice.create({ data: { organizationId: o.org.id, payload: { event: 'RECURRING_TASKS_BELL', organizationId: o.org.id, clientId: o.client.id, taskIds, metadata: { adjusted: 'true' } } } })
    await o.send()
    expect((await bell(o.fin.id)).map((n) => n.title)).toEqual(['2 tarefas atualizadas'])
  })

  it('reaches whoever has the portal open', async () => {
    const o = await office()
    const live = vi.spyOn(sse, 'publishInboxEvent').mockResolvedValue(undefined)
    await o.task('DAS')
    await o.tell()
    await o.send()
    expect(live).toHaveBeenCalledWith({ kind: 'clientUser', id: o.fin.id }, expect.objectContaining({ title: 'Nova tarefa: "DAS"' }))
  })

  it('taken over by another worker meanwhile: the slow one writes nothing', async () => {
    const o = await office({ emailEnabled: false })
    await o.task('DAS')
    await o.tell()
    const real = inboxEvents.taskNotices
    vi.spyOn(inboxEvents, 'taskNotices').mockImplementation(async (...args) => {
      const notices = await real(...args)
      await prisma.pendingNotice.updateMany({ data: { attempts: { increment: 1 } } })
      return notices
    })
    await o.send()
    expect(await bell(o.fin.id)).toEqual([])
    expect(await o.waiting()).not.toEqual([])
  })
})
