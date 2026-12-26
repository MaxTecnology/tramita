import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import * as queue from '@/lib/queue'
import { prisma } from '@/lib/prisma'
import {
  createTestPlan, createTestOrg, createTestUser, createTestDepartment, createTestClient, createTestRecurringAssignment,
} from '@/test/helpers'
import { deleteTask, updateTask } from '@/modules/tasks/tasks.service'
import { createTemplate, type NewTemplate } from './recurring-templates.service'
import { generateOccurrence } from './generate-occurrence'
import { occurrencesInMonth, parseMonth } from './occurrences'

const FEB = '2027-02'

async function setup(over: Partial<NewTemplate> = {}) {
  const org = await createTestOrg((await createTestPlan()).id)
  const dept = await createTestDepartment(org.id)
  const client = await createTestClient(org.id)
  const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
  const template = await createTemplate(org.id, {
    departmentId: dept.id, title: 'DAS', periodicity: 'MONTHLY', priority: 'MEDIUM', dueDayOfPeriod: 10, dueMonthAnchor: 1,
    dueBusinessDayRoll: 'NONE', competenceMonthOffset: 1, targetOffsetDays: 0, targetBusinessDayRoll: 'NONE',
    generationMonthOffset: 1, generationDayOfPeriod: 20, autoCompleteOnAllActivitiesDone: false, notifyViaWhatsapp: true,
    notifyViaEmail: false, visibleToClient: true, isActive: true, documentRequests: [], documentDeliveries: [], ...over,
  })
  const link = await createTestRecurringAssignment(template.id, org.id, { clientId: client.id })
  const generate = async (month = FEB, allowSkipped = false) => {
    const now = await prisma.recurringTaskTemplate.findUniqueOrThrow({ where: { id: template.id } })
    return generateOccurrence({
      organizationId: org.id, templateId: template.id, clientId: client.id, occurrence: occurrencesInMonth(parseMonth(month), now)[0], allowSkipped,
    })
  }
  const tasks = () => prisma.task.count({ where: { recurringTemplateId: template.id } })
  const logs = () => prisma.recurringGenerationLog.findMany({ where: { templateId: template.id } })
  return { org, dept, client, template, link, generate, tasks, logs, actor: { id: admin.id, type: 'user' as const, role: 'ORG_ADMIN' } }
}
async function created(s: Awaited<ReturnType<typeof setup>>) {
  const r = await s.generate()
  if (r.status !== 'SUCCESS') throw new Error(`setup: ${r.status}`)
  return r.taskId
}

const spyNotify = () => vi.spyOn(queue, 'enqueueNotification').mockResolvedValue()
let notify: ReturnType<typeof spyNotify>
beforeEach(() => { notify = spyNotify() })
afterEach(() => { vi.restoreAllMocks() })
const failureNotices = () => notify.mock.calls.filter((c) => c[0].event === 'RECURRING_GENERATION_FAILED').length

describe('generateOccurrence: one task per template, client and due period', () => {
  it('changing "Refere-se a" does not create a second task for the same due month', async () => {
    const s = await setup()
    await created(s)
    await prisma.recurringTaskTemplate.update({ where: { id: s.template.id }, data: { competenceMonthOffset: 0 } })
    expect((await s.generate()).status).toBe('ALREADY_EXISTS')
    expect(await s.tasks()).toBe(1)
  })

  it('two due months that refer to the same competence both exist', async () => {
    const s = await setup({ competenceMonthOffset: 0 })
    await created(s) // February, competence February
    await prisma.recurringTaskTemplate.update({ where: { id: s.template.id }, data: { competenceMonthOffset: 1 } })
    expect((await s.generate('2027-03')).status).toBe('SUCCESS') // March, competence February
    expect(await s.tasks()).toBe(2)
  })

  it('at the same time: one creates, the other finds it', async () => {
    const s = await setup()
    const results = await Promise.all([s.generate(), s.generate(), s.generate()])
    expect(results.map((r) => r.status).sort()).toEqual(['ALREADY_EXISTS', 'ALREADY_EXISTS', 'SUCCESS'])
    expect(await s.tasks()).toBe(1)
  })

  it('a second task of the period kept by the migration (no period) does not get in the way', async () => {
    const s = await setup()
    await prisma.recurringGenerationLog.create({ data: { templateId: s.template.id, clientId: s.client.id, competence: parseMonth('2027-01'), status: 'SUCCESS' } })
    expect((await s.generate()).status).toBe('SUCCESS')
  })
})

describe('generateOccurrence: who does not generate', () => {
  it('inactive client, link or template: refused, no failure recorded', async () => {
    const s = await setup()
    const off = async (change: () => Promise<unknown>, back: () => Promise<unknown>) => {
      await change()
      expect((await s.generate()).status).toBe('FAILED')
      await back()
    }
    await off(() => prisma.client.update({ where: { id: s.client.id }, data: { isActive: false } }), () => prisma.client.update({ where: { id: s.client.id }, data: { isActive: true } }))
    await off(() => prisma.recurringTaskAssignment.update({ where: { id: s.link.id }, data: { isActive: false } }), () => prisma.recurringTaskAssignment.update({ where: { id: s.link.id }, data: { isActive: true } }))
    await off(() => prisma.recurringTaskTemplate.update({ where: { id: s.template.id }, data: { isActive: false } }), () => prisma.recurringTaskTemplate.update({ where: { id: s.template.id }, data: { isActive: true } }))
    expect(await s.logs()).toEqual([])
    expect(await s.tasks()).toBe(0)
    expect((await s.generate()).status).toBe('SUCCESS')
  })

  it('a template of another office → 404', async () => {
    const [a, b] = [await setup(), await setup()]
    await expect(generateOccurrence({
      organizationId: b.org.id, templateId: a.template.id, clientId: a.client.id, occurrence: occurrencesInMonth(parseMonth(FEB), a.template)[0], allowSkipped: false,
    })).rejects.toMatchObject({ statusCode: 404 })
    expect(await a.tasks()).toBe(0)
  })
})

describe('generateOccurrence: what already existed does not come back on its own', () => {
  it('deleting the task leaves the occurrence skipped; only a person brings it back', async () => {
    const s = await setup()
    await deleteTask(await created(s), s.org.id, s.actor)
    expect(await s.logs()).toMatchObject([{ status: 'SKIPPED', taskId: null, noticeDueAt: null }])
    expect((await s.generate()).status).toBe('SKIPPED')
    expect(await s.tasks()).toBe(0)
    expect((await s.generate(FEB, true)).status).toBe('SUCCESS')
    expect(await s.tasks()).toBe(1)
  })

  it('a disregarded task keeps its place', async () => {
    const s = await setup()
    await updateTask(await created(s), s.org.id, { status: 'DISREGARDED', reason: 'cliente dispensou' }, s.actor)
    expect((await s.generate(FEB, true)).status).toBe('ALREADY_EXISTS')
  })
})

describe('generateOccurrence: failures', () => {
  const unserve = (s: Awaited<ReturnType<typeof setup>>) =>
    prisma.clientAssignment.delete({ where: { clientId_departmentId: { clientId: s.client.id, departmentId: s.dept.id } }, select: { userId: true } })
  const serve = (s: Awaited<ReturnType<typeof setup>>, userId: string) =>
    prisma.clientAssignment.create({ data: { clientId: s.client.id, departmentId: s.dept.id, userId } })

  it('the admins hear about it once, and again only if it fails after being solved', async () => {
    const s = await setup()
    const { userId } = await unserve(s)
    expect((await s.generate()).status).toBe('FAILED')
    expect((await s.generate()).status).toBe('FAILED')
    expect(failureNotices()).toBe(1)
    await serve(s, userId)
    const ok = await s.generate()
    if (ok.status !== 'SUCCESS') throw new Error('expected SUCCESS')
    expect(await s.logs()).toMatchObject([{ status: 'SUCCESS', errorMessage: null, failureNotifiedAt: null }])
    await deleteTask(ok.taskId, s.org.id, s.actor)
    await unserve(s)
    expect((await s.generate(FEB, true)).status).toBe('FAILED')
    expect(failureNotices()).toBe(2)
  })
})

describe('generateOccurrence: in the place of another task', () => {
  it('something happened to it: refused under the lock, and nothing of it is lost', async () => {
    const s = await setup()
    const taskId = await created(s)
    await prisma.comment.create({ data: { taskId, content: 'oi', authorType: 'USER', userId: s.actor.id } })
    const [before] = await s.logs()
    // Straight here: whoever plans the update reads the movements before, without the lock
    await expect(generateOccurrence({
      organizationId: s.org.id, templateId: s.template.id, clientId: s.client.id, occurrence: occurrencesInMonth(parseMonth(FEB), s.template)[0],
      allowSkipped: true, replace: { taskId, actor: s.actor },
    })).rejects.toMatchObject({ statusCode: 409 })
    expect(await prisma.task.findUnique({ where: { id: taskId }, select: { comments: { select: { content: true } } } })).toEqual({ comments: [{ content: 'oi' }] })
    expect(await s.tasks()).toBe(1)
    expect(await s.logs()).toEqual([before])
    expect(await prisma.$queryRaw<unknown[]>`SELECT 1 FROM audit.events WHERE entity_id = ${taskId}`).toHaveLength(0)
  })

  it('the new one cannot be created: the old one stays, and the occurrence has not failed', async () => {
    const s = await setup()
    const taskId = await created(s)
    const [before] = await s.logs()
    await prisma.clientAssignment.deleteMany({ where: { clientId: s.client.id } })
    expect(await generateOccurrence({
      organizationId: s.org.id, templateId: s.template.id, clientId: s.client.id, occurrence: occurrencesInMonth(parseMonth(FEB), s.template)[0],
      allowSkipped: true, replace: { taskId, actor: s.actor },
    })).toMatchObject({ status: 'FAILED', errorMessage: expect.stringContaining('não atende mais') })
    expect(await prisma.task.findUnique({ where: { id: taskId } })).not.toBeNull()
    expect(await s.logs()).toEqual([before])
    expect(failureNotices()).toBe(0)
  })
})

describe('generateOccurrence: the notice to the client', () => {
  it('is left due with the task, never sent here; an internal task has none', async () => {
    const s = await setup({ documentRequests: [{ name: 'Extrato' }] })
    await created(s)
    expect((await s.logs())[0].noticeDueAt).not.toBeNull()
    expect(notify).not.toHaveBeenCalled()

    const internal = await setup({ visibleToClient: false })
    await created(internal)
    expect((await internal.logs())[0].noticeDueAt).toBeNull()
  })
})
