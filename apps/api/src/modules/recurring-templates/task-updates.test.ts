import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { app } from '@/test/setup'
import { prisma } from '@/lib/prisma'
import { noticeQueue } from '@/lib/queue'
import { createTestClient, getAuthHeader, ONLY_BELL } from '@/test/helpers'
import { recurringOffice } from '@/test/recurring'
import { updateTemplateSchema } from './recurring-templates.schema'
import { createAssignment, updateTemplate } from './recurring-templates.service'
import { getBatch } from './batches.service'
import { processBatchSlice } from './batches.processor'
import { recurringBatchesQueue } from './batches.queue'
import { noticeAbandoned } from './recurring-notices'
import type { TaskUpdatePreview } from './task-updates.service'

beforeEach(() => {
  vi.spyOn(noticeQueue, 'add').mockResolvedValue({} as never)
  vi.spyOn(recurringBatchesQueue, 'add').mockResolvedValue({} as never)
})
afterEach(() => { vi.restoreAllMocks() })

// Months are checked against today
const now = new Date()
const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString().slice(0, 7)

// A: nothing happened; B: a comment. The template then moves from day 10 to 15
async function setup() {
  const o = await recurringOffice()
  const template = await o.linked()
  const b = await createTestClient(o.org.id, { name: 'Beta' })
  await prisma.clientAssignment.create({ data: { clientId: b.id, departmentId: o.dept.id, userId: o.admin.id } })
  await createAssignment(template.id, o.org.id, { clientId: b.id })
  const clean = (await o.create(template.id, month)).taskId
  const moved = (await o.create(template.id, month, b.id)).taskId
  const talk = (taskId: string) => prisma.comment.create({ data: { taskId, content: 'oi', authorType: 'USER', userId: o.admin.id } })
  await talk(moved)
  await prisma.recurringGenerationLog.updateMany({ data: { noticeDueAt: null } })
  await updateTemplate(template.id, o.org.id, { dueDayOfPeriod: 15 })
  const call = async (who: { email: string }, url: string, payload: object) =>
    app.inject({ method: 'POST', url, headers: { authorization: await getAuthHeader(who.email, 'Test@1234') }, payload })
  const url = `/recurring-templates/${template.id}/task-updates`
  const preview = async (extra: object = {}) => (await call(o.admin, `${url}/preview`, { months: [month], ...extra })).json<TaskUpdatePreview>()
  const start = async (extra: object = {}) => call(o.admin, url, { months: [month], planHash: (await preview()).planHash, movedAction: 'ADJUST', ...extra })
  const run = async (extra: object = {}) => {
    const { batchId } = (await start(extra)).json<{ batchId: string }>()
    while (await processBatchSlice(batchId));
    return getBatch(batchId, o.org.id)
  }
  const dues = async () => (await prisma.task.findMany({ where: { recurringTemplateId: template.id }, orderBy: { createdAt: 'asc' } }))
    .map((t) => `${t.id === clean ? 'clean' : t.id === moved ? 'moved' : 'new'} ${t.dueDate?.getUTCDate()} ${t.status}`).sort()
  const notices = () => prisma.pendingNotice.findMany({ where: { organizationId: o.org.id, NOT: ONLY_BELL } })
  return { ...o, b, template, clean, moved, talk, call, url, preview, start, run, dues, notices }
}

describe('several tasks', () => {
  it('preview: counts, what happened, and nothing internal', async () => {
    const s = await setup()
    const p = await s.preview()
    expect(p.counts).toEqual({ MOVED: 1, CLEAN: 1, BLOCKED: 0, CLOSED: 0, EQUAL: 0 })
    expect(p.rows.map((r) => [r.clientName, r.group, r.movements])).toEqual([['Beta', 'MOVED', ['conversa']], ['ACME', 'CLEAN', []]])
    expect(p.rows[0]).not.toHaveProperty('patch')
  })

  it('preview: who the notice can reach', async () => {
    const s = await setup()
    const set = (data: object) => prisma.notificationConfig.upsert({ where: { organizationId: s.org.id }, create: { organizationId: s.org.id, ...data }, update: data })
    await prisma.recurringTaskTemplate.update({ where: { id: s.template.id }, data: { notifyViaEmail: true, notifyViaWhatsapp: false } })
    await set({ emailEnabled: true, taskCreated: true, taskBlocked: true })
    expect((await s.preview()).noticeReach).toBe('ALL')
    // Asked for by a person: "task created" off does not hold it
    await set({ taskCreated: false, taskBlocked: false })
    expect((await s.preview()).noticeReach).toBe('ALL')
    await prisma.recurringTaskTemplate.update({ where: { id: s.template.id }, data: { notifyViaEmail: false } })
    expect((await s.preview()).noticeReach).toBe('NONE')
    await set({ taskBlocked: true })
    expect((await s.preview()).noticeReach).toBe('WITH_DOCUMENTS')
    await prisma.recurringTaskTemplate.update({ where: { id: s.template.id }, data: { notifyViaEmail: true } })
    await set({ emailEnabled: false })
    expect((await s.preview()).noticeReach).toBe('NONE')
  })

  it('preview: an office that never opened the settings follows the defaults, as the notice itself does', async () => {
    const s = await setup()
    await prisma.notificationConfig.deleteMany({ where: { organizationId: s.org.id } })
    await prisma.recurringTaskTemplate.update({ where: { id: s.template.id }, data: { notifyViaEmail: true } })
    expect((await s.preview()).noticeReach).toBe('ALL')
  })

  it('preview: long texts and long lists are cut, and it says so', async () => {
    const s = await setup()
    await updateTemplate(s.template.id, s.org.id, { description: 'x'.repeat(5_000), documentRequests: Array.from({ length: 40 }, (_, i) => ({ name: `Doc ${i}` })) })
    const [row] = (await s.preview()).rows
    expect(row.changes).toHaveLength(30)
    expect(row.changes.find((c) => c.field === 'Instruções')?.after).toHaveLength(201)
    expect(row.notes.at(-1)).toMatch(/^e mais \d+ mudanças$/)
  })

  it('clean created again, moved adjusted; no notice about the adjusted one', async () => {
    const s = await setup()
    expect(await s.run()).toMatchObject({ kind: 'UPDATE', status: 'DONE', total: 2, created: 1, updated: 1, failed: 0, moved: 0 })
    expect(await s.dues()).toEqual(['moved 15 OPEN', 'new 15 OPEN'])
    expect((await s.notices()).map((n) => n.payload)).toMatchObject([{ event: 'RECURRING_TASKS_CREATED', clientId: s.client.id }])
  })

  it('asked to tell: one notice for the client of the adjusted one', async () => {
    const s = await setup()
    await s.run({ notifyClients: true })
    expect((await s.notices()).map((n) => n.payload)).toEqual(expect.arrayContaining([
      expect.objectContaining({ event: 'RECURRING_TASKS_ADJUSTED', clientId: s.b.id, taskIds: [s.moved] }),
    ]))
    expect(await s.notices()).toHaveLength(2)
  })

  it('stopped before the notice: it goes out later, once', async () => {
    const s = await setup()
    await s.run()
    await prisma.pendingNotice.deleteMany()
    await prisma.recurringBatchItem.updateMany({ where: { taskId: s.moved }, data: { noticeDueAt: new Date(Date.now() - 3_600_000) } })
    expect(await noticeAbandoned()).toBe(1)
    expect(await noticeAbandoned()).toBe(0)
    expect((await s.notices()).map((n) => n.payload)).toMatchObject([{ event: 'RECURRING_TASKS_ADJUSTED' }])
  })

  it('each task may have its own choice', async () => {
    const s = await setup()
    const r = await s.run({ reason: 'Vencimento errado', perTask: [{ taskId: s.clean, action: 'KEEP' }, { taskId: s.moved, action: 'REPLACE' }] })
    expect(r).toMatchObject({ total: 1, created: 1 })
    expect(await s.dues()).toEqual(['clean 10 OPEN', 'moved 10 DISREGARDED', 'new 15 OPEN'])
  })

  it('leaving the ones with history: only the clean', async () => {
    const s = await setup()
    expect(await s.run({ movedAction: 'KEEP' })).toMatchObject({ total: 1, created: 1 })
    expect(await s.dues()).toEqual(['moved 10 OPEN', 'new 15 OPEN'])
  })

  it('something happens between confirming and the worker: not deleted, and it is in the result', async () => {
    const s = await setup()
    const { batchId } = (await s.start()).json<{ batchId: string }>()
    await s.talk(s.clean)
    while (await processBatchSlice(batchId));
    const r = await getBatch(batchId, s.org.id)
    expect(r).toMatchObject({ moved: 1, updated: 1, created: 0 })
    expect(r.failures).toMatchObject([{ clientName: 'ACME', errorMessage: expect.stringContaining('ficou como estava') }])
    expect(await s.dues()).toEqual(['clean 10 OPEN', 'moved 15 OPEN'])
  })

  it('stopped and resumed: nothing twice', async () => {
    const s = await setup()
    const { batchId } = (await s.start()).json<{ batchId: string }>()
    await processBatchSlice(batchId, { budgetMs: 1 })
    while (await processBatchSlice(batchId));
    await processBatchSlice(batchId)
    expect(await s.dues()).toEqual(['moved 15 OPEN', 'new 15 OPEN'])
    expect(await prisma.taskHistory.count({ where: { taskId: s.moved, action: 'adjusted_to_model' } })).toBe(1)
  })

  it('subscription stopped: the rest is refused', async () => {
    const s = await setup()
    const { batchId } = (await s.start()).json<{ batchId: string }>()
    await prisma.organization.update({ where: { id: s.org.id }, data: { subscriptionStatus: 'SUSPENDED' } })
    while (await processBatchSlice(batchId));
    expect(await getBatch(batchId, s.org.id)).toMatchObject({ failed: 2 })
    expect(await s.dues()).toEqual(['clean 10 OPEN', 'moved 10 OPEN'])
  })
})

describe('refusals', () => {
  it('changed since the preview → 409', async () => {
    const s = await setup()
    const { planHash } = await s.preview()
    await updateTemplate(s.template.id, s.org.id, { dueDayOfPeriod: 16 })
    expect((await s.call(s.admin, s.url, { months: [month], planHash, movedAction: 'ADJUST' })).statusCode).toBe(409)
  })

  it('replacing without a reason → 422; nothing to do → 422; a far month → 400', async () => {
    const s = await setup()
    expect((await s.start({ movedAction: 'REPLACE' })).statusCode).toBe(422)
    expect((await s.start({ movedAction: 'KEEP', perTask: [{ taskId: s.clean, action: 'KEEP' }] })).statusCode).toBe(422)
    expect((await s.call(s.admin, `${s.url}/preview`, { months: ['2020-01'] })).statusCode).toBe(400)
  })

  it('manager → 403 and another office → 404, on the four routes', async () => {
    const s = await setup()
    const other = await recurringOffice()
    const { planHash } = await s.preview()
    const one = `/tasks/${s.clean}/model-update`
    const many = { months: [month], planHash, movedAction: 'ADJUST' }
    for (const [url, body] of [[`${s.url}/preview`, many], [s.url, many], [`${one}/preview`, {}], [one, many]] as const) {
      expect((await s.call(s.manager, url, body)).statusCode, url).toBe(403)
      expect((await s.call(other.admin, url, body)).statusCode, url).toBe(404)
    }
  })
})

describe('size of a template', () => {
  const docs = (n: number, name = 'Doc') => Array.from({ length: n }, () => ({ name }))
  it.each([
    ['documents', { documentRequests: docs(51) }], ['deliveries', { documentDeliveries: docs(51) }], ['a document name', { documentRequests: docs(1, 'x'.repeat(201)) }],
    ['the title', { title: 'x'.repeat(201) }], ['the instructions', { description: 'x'.repeat(10_001) }],
  ])('limits %s', (_what, body) => { expect(updateTemplateSchema.safeParse(body).success).toBe(false) })
  it('takes up to the limit', () => {
    expect(updateTemplateSchema.safeParse({ documentRequests: docs(50, 'x'.repeat(200)), title: 'x'.repeat(200), description: 'x'.repeat(10_000) }).success).toBe(true)
  })
})

describe('one task, from its screen', () => {
  const one = async (s: Awaited<ReturnType<typeof setup>>, taskId: string, body: object) => {
    const { planHash } = (await s.call(s.admin, `/tasks/${taskId}/model-update/preview`, {})).json<TaskUpdatePreview>()
    return s.call(s.admin, `/tasks/${taskId}/model-update`, { planHash, ...body })
  }

  it('clean: a new one; with history: adjusted, telling the client when asked', async () => {
    const s = await setup()
    const created = (await one(s, s.clean, { movedAction: 'ADJUST' })).json<{ result: string; taskId: string }>()
    expect(created.result).toBe('CREATED')
    expect(created.taskId).not.toBe(s.clean)
    // Told right away about the new task, and only about it
    expect((await s.notices()).map((n) => n.payload)).toMatchObject([{ event: 'RECURRING_TASKS_CREATED', clientId: s.client.id, taskIds: [created.taskId] }])
    await prisma.pendingNotice.deleteMany()
    expect((await one(s, s.moved, { movedAction: 'ADJUST', notifyClients: true })).json()).toEqual({ result: 'UPDATED', taskId: s.moved })
    expect((await s.notices()).map((n) => n.payload)).toMatchObject([{ event: 'RECURRING_TASKS_ADJUSTED', taskIds: [s.moved] }])
  })

  it('a task that is not recurring → 400', async () => {
    const s = await setup()
    await prisma.task.update({ where: { id: s.clean }, data: { recurringTemplateId: null } })
    const res = await s.call(s.admin, `/tasks/${s.clean}/model-update/preview`, {})
    expect([res.statusCode, res.json<{ message: string }>().message]).toEqual([400, 'Essa tarefa não é recorrente'])
  })

  it('replaced, with the reason', async () => {
    const s = await setup()
    expect((await one(s, s.moved, { movedAction: 'REPLACE' })).statusCode).toBe(422)
    expect((await one(s, s.moved, { movedAction: 'REPLACE', reason: 'Vencimento errado' })).json()).toMatchObject({ result: 'CREATED' })
  })
})
