import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { app } from '@/test/setup'
import { prisma } from '@/lib/prisma'
import { noticeQueue } from '@/lib/queue'
import {
  createTestPlan, createTestOrg, createTestUser, createTestDepartment, createTestClient, createTestRecurringAssignment, getAuthHeader, ONLY_BELL,
} from '@/test/helpers'
import { createTemplate, type NewTemplate } from './recurring-templates.service'
import { createBatch, getBatch, previewBatch } from './batches.service'
import { batchSchema } from './batches.schema'
import { processBatchSlice, processOfficeSlice } from './batches.processor'
import { recurringBatchesQueue } from './batches.queue'
import { deleteTask } from '@/modules/tasks/tasks.service'
import { getMissingOccurrences, skipOccurrences } from './generation-rule'
import { runDailyCheck } from './daily-check'
import { monthKey } from './occurrences'

const day = (s: string) => new Date(`${s}T00:00:00.000Z`)
const TODAY = day('2027-01-22') // January and February are open
beforeEach(() => {
  vi.spyOn(noticeQueue, 'add').mockResolvedValue({} as never)
  vi.spyOn(recurringBatchesQueue, 'add').mockResolvedValue({} as never)
})
afterEach(() => { vi.restoreAllMocks() })

async function office() {
  const org = await createTestOrg((await createTestPlan()).id)
  const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
  const [fiscal, folha] = [await createTestDepartment(org.id), await createTestDepartment(org.id)]
  const client = async (name: string, departments = [fiscal.id]) => {
    const c = await createTestClient(org.id, { name })
    await prisma.clientAssignment.createMany({ data: departments.map((departmentId) => ({ clientId: c.id, departmentId, userId: admin.id })), skipDuplicates: true })
    return c
  }
  const template = (title: string, over: Partial<NewTemplate> = {}) => createTemplate(org.id, {
    departmentId: fiscal.id, title, periodicity: 'MONTHLY', priority: 'MEDIUM', dueDayOfPeriod: 10, dueMonthAnchor: 1, dueBusinessDayRoll: 'NONE',
    competenceMonthOffset: 1, targetOffsetDays: 0, targetBusinessDayRoll: 'NONE', autoCompleteOnAllActivitiesDone: false,
    notifyViaWhatsapp: false, notifyViaEmail: false, visibleToClient: true, isActive: true, documentRequests: [], documentDeliveries: [], ...over,
  })
  const actor = { id: admin.id, type: 'user' as const, role: 'ORG_ADMIN' }
  const input = (body: object) => batchSchema.parse(body)
  const start = (body: object) => createBatch(org.id, input(body), actor, TODAY)
  const run = async (body: object) => {
    const { batchId } = await start(body)
    while (await processBatchSlice(batchId));
    return getBatch(batchId, org.id)
  }
  const links = async () => (await prisma.recurringTaskAssignment.findMany({ where: { template: { organizationId: org.id } }, include: { template: true, client: true } }))
    .map((l) => `${l.template.title}/${l.client.name}/${monthKey(l.startMonth)}`).sort()
  const dues = async () => (await prisma.task.findMany({ where: { recurringTemplate: { organizationId: org.id } }, include: { column: { include: { board: { include: { client: true } } } } } }))
    .map((t) => `${t.title}/${t.column.board.client.name}/${t.dueDate?.toISOString().slice(0, 10)}`).sort()
  const call = async (method: 'GET' | 'POST', url: string, payload?: object) =>
    app.inject({ method, url: `/recurring-templates${url}`, headers: { authorization: await getAuthHeader(admin.email, 'Test@1234') }, payload })
  return { org, admin, fiscal, folha, client, template, actor, input, start, run, links, dues, call }
}

describe('linking and creating together', () => {
  it('several clients to one recurrence', async () => {
    const o = await office()
    const [a, b, t] = [await o.client('A'), await o.client('B'), await o.template('DAS')]
    const batch = await o.run({ templateIds: [t.id], clientIds: [a.id, b.id], months: ['2027-01', '2027-02'], link: true })
    expect(batch).toMatchObject({ status: 'DONE', total: 4, created: 4, failed: 0, pending: 0, createdBy: o.admin.name })
    expect(await o.links()).toEqual(['DAS/A/2027-01', 'DAS/B/2027-01'])
    expect(await o.dues()).toEqual(['DAS/A/2027-01-10', 'DAS/A/2027-02-10', 'DAS/B/2027-01-10', 'DAS/B/2027-02-10'])
    expect(await prisma.pendingNotice.count({ where: { organizationId: o.org.id, NOT: ONLY_BELL } })).toBe(2) // one per client
  })

  it('several recurrences to one client; a quarterly one only in its months', async () => {
    const o = await office()
    const [a, das, irpj] = [await o.client('A'), await o.template('DAS'), await o.template('IRPJ', { periodicity: 'QUARTERLY', dueMonthAnchor: 1 })]
    await o.run({ templateIds: [das.id, irpj.id], clientIds: [a.id], months: ['2027-01', '2027-02'], link: true })
    expect(await o.dues()).toEqual(['DAS/A/2027-01-10', 'DAS/A/2027-02-10', 'IRPJ/A/2027-01-10'])
  })

  it('an open month left unticked is skipped: the daily check does not create it and it is not "missing"', async () => {
    const o = await office()
    const [a, t] = [await o.client('A'), await o.template('DAS')]
    await o.run({ templateIds: [t.id], clientIds: [a.id], months: ['2027-02'], link: true })
    expect(await o.links()).toEqual(['DAS/A/2027-02'])
    await runDailyCheck(TODAY)
    expect(await getMissingOccurrences(o.org.id, TODAY)).toEqual([])
    expect(await o.dues()).toEqual(['DAS/A/2027-02-10'])
    // and a person can still ask for it
    const preview = await previewBatch(o.org.id, o.input({ templateIds: [t.id], clientIds: [a.id], months: ['2027-01'] }), TODAY)
    expect(preview).toMatchObject({ toCreate: 0, skipped: 1 })
    await o.run({ templateIds: [t.id], clientIds: [a.id], months: ['2027-01'], includeSkipped: true })
    expect(await o.dues()).toEqual(['DAS/A/2027-01-10', 'DAS/A/2027-02-10'])
  })

  it('only linking: nothing now, the control starts at the next month to open', async () => {
    const o = await office()
    const [a, t] = [await o.client('A'), await o.template('DAS')]
    expect(await o.run({ templateIds: [t.id], clientIds: [a.id], months: [], link: true })).toMatchObject({ status: 'DONE', total: 0 })
    expect(await o.links()).toEqual(['DAS/A/2027-03'])
    await runDailyCheck(TODAY)
    expect(await o.dues()).toEqual([])
    await runDailyCheck(day('2027-02-20'))
    expect(await o.dues()).toEqual(['DAS/A/2027-03-10'])
  })

  it('a link that exists keeps its start; one turned off starts again', async () => {
    const o = await office()
    const [a, b, t] = [await o.client('A'), await o.client('B'), await o.template('DAS')]
    await createTestRecurringAssignment(t.id, o.org.id, { clientId: a.id, startMonth: day('2026-05-01') })
    const off = await createTestRecurringAssignment(t.id, o.org.id, { clientId: b.id, startMonth: day('2026-05-01') })
    await prisma.recurringTaskAssignment.update({ where: { id: off.id }, data: { isActive: false } })
    await o.run({ templateIds: [t.id], clientIds: [a.id, b.id], months: ['2027-02'], link: true })
    expect(await o.links()).toEqual(['DAS/A/2026-05', 'DAS/B/2027-02'])
  })

  it('who cannot receive comes with the reason and is not linked', async () => {
    const o = await office()
    const [a, b, t] = [await o.client('A'), await o.client('B', [o.folha.id]), await o.template('ICMS', { dueScope: 'STATE', onlyListedLocations: true, dueRules: [{ uf: 'SP', dueDayOfPeriod: 9, dueBusinessDayRoll: 'NONE' }] })]
    await prisma.client.update({ where: { id: a.id }, data: { estado: 'RJ' } })
    const body = { templateIds: [t.id], clientIds: [a.id, b.id], months: ['2027-02'], link: true }
    const preview = await previewBatch(o.org.id, o.input(body), TODAY)
    expect(preview).toMatchObject({ toLink: 0, toCreate: 0, blocked: 2 })
    expect(preview.problems.map((p) => p.reason)).toEqual(['Cliente A fora dos locais desta recorrência', expect.stringContaining('não atende mais o cliente B')])
    await expect(o.start(body)).rejects.toMatchObject({ statusCode: 422, message: 'Não há nada a gerar com essa escolha' })
    expect(await o.links()).toEqual([])
  })
})

describe('the whole office by month', () => {
  it('previews what will be created, what exists and what is born late; asking again creates nothing', async () => {
    const o = await office()
    const [a, b, t] = [await o.client('A'), await o.client('B'), await o.template('DAS')]
    for (const c of [a, b]) await createTestRecurringAssignment(t.id, o.org.id, { clientId: c.id, startMonth: day('2027-03-01') })
    await o.run({ templateIds: [t.id], clientIds: [a.id], months: ['2027-01'] })
    const body = { months: ['2027-01', '2027-02'] }
    expect(await previewBatch(o.org.id, o.input(body), TODAY)).toMatchObject({
      toLink: 0, toCreate: 3, exists: 1, bornLate: 1, blocked: 0, bornLateItems: [{ templateTitle: 'DAS', clientName: 'B', dueDate: '2027-01-10T00:00:00.000Z' }],
    })
    expect(await o.run(body)).toMatchObject({ created: 3 })
    await expect(o.start(body)).rejects.toMatchObject({ statusCode: 422 })
    expect(await o.dues()).toHaveLength(4)
  })

  it('what was skipped stays out unless asked', async () => {
    const o = await office()
    const [a, t] = [await o.client('A'), await o.template('DAS')]
    await createTestRecurringAssignment(t.id, o.org.id, { clientId: a.id, startMonth: day('2027-03-01') })
    await skipOccurrences(o.org.id, { templateId: t.id, items: [{ clientId: a.id, duePeriod: '2027-02' }] }, o.actor)
    expect(await previewBatch(o.org.id, o.input({ months: ['2027-02'] }), TODAY)).toMatchObject({ toCreate: 0, skipped: 1 })
    expect(await previewBatch(o.org.id, o.input({ months: ['2027-02'], includeSkipped: true }), TODAY)).toMatchObject({ toCreate: 1, skipped: 1 })
  })
})

describe('the recurrences of a client', () => {
  it('says which are linked, since when, and which its departments do not cover', async () => {
    const o = await office()
    const a = await o.client('A')
    const [das, folha] = [await o.template('DAS'), await o.template('Folha', { departmentId: o.folha.id })]
    await o.template('Parada', { isActive: false })
    await createTestRecurringAssignment(das.id, o.org.id, { clientId: a.id, startMonth: day('2027-02-01') })
    const res = await o.call('GET', `/by-client/${a.id}`)
    expect(res.json()).toEqual([
      expect.objectContaining({ id: das.id, title: 'DAS', linked: true, startMonth: '2027-02', served: true, periodicity: 'MONTHLY', dueMonthAnchor: 1 }),
      expect.objectContaining({ id: folha.id, title: 'Folha', linked: false, startMonth: null, served: false }),
    ])
    const other = await office()
    expect((await other.call('GET', `/by-client/${a.id}`)).statusCode).toBe(404)
  })
})

describe('limits and isolation', () => {
  it('months beyond 12 before or after → 400; the ends are accepted', async () => {
    const o = await office()
    await o.template('DAS')
    for (const months of [['2025-12'], ['2028-02']]) await expect(previewBatch(o.org.id, o.input({ months }), TODAY)).rejects.toMatchObject({ statusCode: 400 })
    await expect(previewBatch(o.org.id, o.input({ months: ['2026-01', '2028-01'] }), TODAY)).resolves.toMatchObject({ toCreate: 0 })
    expect((await o.call('POST', '/batches/preview', { months: ['2027-13'] })).statusCode).toBe(400)
    expect((await o.call('POST', '/batches/preview', { months: [] })).statusCode).toBe(400)
    expect((await o.call('POST', '/batches', { months: ['2027-02'], link: true })).statusCode).toBe(400)
  })

  it('links count too: 11 recurrences × 1,000 clients is refused, even with no month', async () => {
    const o = await office()
    const templates = []
    for (let i = 0; i < 11; i++) templates.push(await o.template(`R${i}`))
    await prisma.client.createMany({ data: Array.from({ length: 1000 }, (_, i) => ({ organizationId: o.org.id, name: `C${i}`, codigo: `C${i}`, clientType: 'PF' as const, cpf: String(i).padStart(11, '0') })) })
    const clientIds = (await prisma.client.findMany({ where: { organizationId: o.org.id }, select: { id: true } })).map((c) => c.id)
    await expect(previewBatch(o.org.id, o.input({ templateIds: templates.map((t) => t.id), clientIds, months: [], link: true }), TODAY)).rejects.toMatchObject({ statusCode: 422 })
  })

  it('one office cannot pile up batches: at most 10 open', async () => {
    const o = await office()
    const [a, t] = [await o.client('A'), await o.template('DAS')]
    await o.run({ templateIds: [t.id], clientIds: [a.id], months: [], link: true })
    await prisma.recurringBatch.createMany({ data: Array.from({ length: 10 }, () => ({ organizationId: o.org.id })) })
    await expect(o.start({ templateIds: [t.id], clientIds: [a.id], months: ['2027-01'] })).rejects.toMatchObject({ statusCode: 409 })
  })

  it('the batches of an office run one at a time, the oldest first', async () => {
    const o = await office()
    const [a, t] = [await o.client('A'), await o.template('DAS')]
    const first = await o.start({ templateIds: [t.id], clientIds: [a.id], months: ['2027-01'], link: true })
    const second = await o.start({ templateIds: [t.id], clientIds: [a.id], months: ['2027-02'], includeSkipped: true })
    expect(await processOfficeSlice(o.org.id)).toBe(true)
    expect((await getBatch(first.batchId, o.org.id)).status).toBe('DONE')
    expect((await getBatch(second.batchId, o.org.id)).status).toBe('RUNNING')
    expect(await processOfficeSlice(o.org.id)).toBe(false)
    expect((await getBatch(second.batchId, o.org.id)).status).toBe('DONE')
  })

  it('a client or recurrence of another office → 404 and nothing is written', async () => {
    const [o, other] = [await office(), await office()]
    const [a, t, theirClient, theirTemplate] = [await o.client('A'), await o.template('DAS'), await other.client('X'), await other.template('Y')]
    await expect(o.start({ templateIds: [t.id], clientIds: [a.id, theirClient.id], months: ['2027-02'], link: true })).rejects.toMatchObject({ statusCode: 404 })
    await expect(o.start({ templateIds: [t.id, theirTemplate.id], clientIds: [a.id], months: ['2027-02'], link: true })).rejects.toMatchObject({ statusCode: 404 })
    expect([await prisma.recurringTaskAssignment.count(), await prisma.recurringBatch.count(), await prisma.recurringGenerationLog.count()]).toEqual([0, 0, 0])
  })

  it('a batch is seen only by its office, and only by the admin', async () => {
    const [o, other] = [await office(), await office()]
    const [a, t] = [await o.client('A'), await o.template('DAS')]
    const { batchId } = await o.start({ templateIds: [t.id], clientIds: [a.id], months: ['2027-02'], link: true })
    expect((await o.call('GET', `/batches/${batchId}`)).json()).toMatchObject({ id: batchId, status: 'RUNNING', pending: 1 })
    expect((await o.call('GET', '/batches')).json()).toHaveLength(1)
    expect((await other.call('GET', `/batches/${batchId}`)).statusCode).toBe(404)
    expect((await other.call('GET', '/batches')).json()).toEqual([])
    const manager = await createTestUser(o.org.id, { role: 'ORG_MANAGER' })
    const headers = { authorization: await getAuthHeader(manager.email, 'Test@1234') }
    for (const [method, url] of [['GET', '/batches'], ['GET', `/batches/${batchId}`], ['POST', '/batches'], ['POST', '/batches/preview']] as const) {
      expect((await app.inject({ method, url: `/recurring-templates${url}`, headers, payload: method === 'POST' ? { months: ['2027-02'] } : undefined })).statusCode).toBe(403)
    }
  })

  it('the route answers 202, queues the batch and records who asked', async () => {
    const o = await office()
    const [a, t] = [await o.client('A'), await o.template('DAS')]
    const month = monthKey(new Date())
    const res = await o.call('POST', '/batches', { templateIds: [t.id], clientIds: [a.id], months: [month], link: true })
    expect(res.statusCode).toBe(202)
    const { batchId } = res.json() as { batchId: string }
    expect(recurringBatchesQueue.add).toHaveBeenCalledWith('slice', { organizationId: o.org.id }, expect.objectContaining({ jobId: `recurring-batches-${o.org.id}` }))
    while (await processBatchSlice(batchId));
    const events = await prisma.$queryRaw<{ action: string; actor_id: string; snapshot: unknown }[]>`
      SELECT action, actor_id, snapshot FROM audit.events WHERE chain_key = ${o.org.id} ORDER BY seq`
    expect(events).toEqual([
      expect.objectContaining({ action: 'recurring.batch_started', actor_id: o.admin.id, snapshot: expect.objectContaining({ months: [month], toCreate: 1 }) }),
      expect.objectContaining({ action: 'recurring.batch_finished', snapshot: { created: 1, exists: 0, failed: 0 } }),
    ])
  })
})

describe('running the batch', () => {
  const four = async () => {
    const o = await office()
    const [a, b, t] = [await o.client('A'), await o.client('B'), await o.template('DAS')]
    const { batchId } = await o.start({ templateIds: [t.id], clientIds: [a.id, b.id], months: ['2027-01', '2027-02'], link: true })
    return { ...o, batchId, a, b, t }
  }

  it('stopped before anything, and gone on later: each task once', async () => {
    const o = await four()
    const stop = new AbortController()
    stop.abort()
    expect(await processBatchSlice(o.batchId, { signal: stop.signal })).toBe(true)
    expect(await o.dues()).toEqual([])
    while (await processBatchSlice(o.batchId));
    expect(await getBatch(o.batchId, o.org.id)).toMatchObject({ status: 'DONE', created: 4, exists: 0 })
  })

  it('stopped in the middle of a client: goes on, one notice for all of its tasks', async () => {
    const o = await four()
    const stop = new AbortController()
    // The stop arrives once the first task is written
    const watch = setInterval(() => { void prisma.task.count({ where: { recurringTemplateId: o.t.id } }).then((n) => { if (n > 0) stop.abort() }) }, 5)
    await processBatchSlice(o.batchId, { signal: stop.signal })
    clearInterval(watch)
    while (await processBatchSlice(o.batchId));
    expect(await o.dues()).toHaveLength(4)
    expect(await getBatch(o.batchId, o.org.id)).toMatchObject({ created: 4, exists: 0 })
    const notices = await prisma.pendingNotice.findMany({ where: { organizationId: o.org.id, NOT: ONLY_BELL } })
    expect(notices).toHaveLength(2)
    for (const n of notices) expect((n.payload as { taskIds: string[] }).taskIds).toHaveLength(2)
  })

  it('two workers on the same batch: each task once', async () => {
    const o = await four()
    await Promise.all([processBatchSlice(o.batchId), processBatchSlice(o.batchId)])
    while (await processBatchSlice(o.batchId));
    expect(await o.dues()).toHaveLength(4)
    expect(await getBatch(o.batchId, o.org.id)).toMatchObject({ status: 'DONE', created: 4, exists: 0, failed: 0 })
  })

  it('the daily check took one meanwhile: it exists, and is not repeated', async () => {
    const o = await four()
    await runDailyCheck(day('2027-01-05')) // January of both
    while (await processBatchSlice(o.batchId));
    expect(await getBatch(o.batchId, o.org.id)).toMatchObject({ created: 2, exists: 2 })
    expect(await o.dues()).toHaveLength(4)
  })

  it('left out after it was asked (deleted, skipped): stays out, and says so', async () => {
    const o = await four()
    await runDailyCheck(day('2027-01-05'))
    const task = await prisma.task.findFirstOrThrow({ where: { recurringTemplateId: o.t.id, column: { board: { clientId: o.a.id } } } })
    await deleteTask(task.id, o.org.id, o.actor)
    await skipOccurrences(o.org.id, { templateId: o.t.id, items: [{ clientId: o.b.id, duePeriod: '2027-02' }] }, o.actor)
    while (await processBatchSlice(o.batchId));
    expect(await o.dues()).toEqual(['DAS/A/2027-02-10', 'DAS/B/2027-01-10'])
    const view = await getBatch(o.batchId, o.org.id)
    expect(view).toMatchObject({ created: 1, exists: 1, failed: 2 })
    expect(view.failures[0].errorMessage).toContain('dispensada ou excluída')
  })

  it('one failure does not stop the others, and says why', async () => {
    const o = await four()
    await prisma.clientAssignment.deleteMany({ where: { clientId: o.a.id } })
    while (await processBatchSlice(o.batchId));
    const view = await getBatch(o.batchId, o.org.id)
    expect(view).toMatchObject({ status: 'DONE', created: 2, failed: 2 })
    expect(view.failures[0]).toMatchObject({ templateTitle: 'DAS', clientName: 'A', duePeriod: '2027-01', errorMessage: expect.stringContaining('não atende mais o cliente A') })
  })

  it('office suspended in the middle: the rest fails with the reason', async () => {
    const o = await four()
    await prisma.organization.update({ where: { id: o.org.id }, data: { subscriptionStatus: 'SUSPENDED' } })
    expect(await processBatchSlice(o.batchId)).toBe(false)
    const view = await getBatch(o.batchId, o.org.id)
    expect(view).toMatchObject({ status: 'DONE', created: 0, failed: 4 })
    expect(view.failures[0].errorMessage).toContain('assinatura do escritório')
  })

  it('periodicity changed meanwhile: said, not guessed', async () => {
    const o = await four()
    await prisma.recurringTaskTemplate.update({ where: { id: o.t.id }, data: { periodicity: 'WEEKLY', dueDayOfPeriod: 5 } })
    while (await processBatchSlice(o.batchId));
    expect(await getBatch(o.batchId, o.org.id)).toMatchObject({ created: 0, failed: 4 })
  })
})
