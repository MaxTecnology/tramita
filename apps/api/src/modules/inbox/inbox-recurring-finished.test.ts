import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import '@/test/setup'
import { prisma } from '@/lib/prisma'
import * as mailer from '@/lib/mailer'
import * as maximizebot from '@/lib/maximizebot'
import * as sse from '@/lib/sse'
import { noticeQueue } from '@/lib/queue'
import { moveTask, updateTask } from '@/modules/tasks/tasks.service'
import { reviewDocumentRequirement } from '@/modules/task-documents/task-documents.service'
import { processNotice } from '@/workers/notices.worker'
import {
  createTestPlan, createTestOrg, createTestUser, createTestDepartment, createTestClient, createTestBoard, createTestColumn,
  serveClientDepartment, createTestClientUser, grantClientAccess,
} from '@/test/helpers'

// The office finishes the month's recurring tasks one after the other: the client hears of them together, a few
// minutes after the last one. Message and bell apart, like every other notice
beforeEach(() => {
  vi.spyOn(noticeQueue, 'add').mockResolvedValue({} as never)
  vi.spyOn(sse, 'publishBoardEvent').mockResolvedValue(undefined)
  vi.spyOn(mailer, 'sendEmail').mockResolvedValue(undefined as never)
  vi.spyOn(maximizebot, 'sendWhatsApp').mockResolvedValue(undefined as never)
})
afterEach(() => { vi.restoreAllMocks() })

const MINUTE = 60_000
const mails = () => vi.mocked(mailer.sendEmail).mock.calls.map(([to, subject, body]) => ({ to, subject, body }))

async function office(config: { taskCompleted?: boolean } = {}) {
  const org = await createTestOrg((await createTestPlan()).id)
  const [fiscal, folha] = [await createTestDepartment(org.id, { name: 'Fiscal' }), await createTestDepartment(org.id, { name: 'Folha' })]
  const admin = await createTestUser(org.id, { role: 'ORG_ADMIN', name: 'Admin' })
  await prisma.notificationConfig.create({ data: { organizationId: org.id, emailEnabled: true, whatsappEnabled: false, taskCompleted: true, taskMoved: false, ...config } })
  const actor = { id: admin.id, type: 'user' as const }

  const company = async (name: string) => {
    const client = await createTestClient(org.id, { name })
    for (const d of [fiscal, folha]) await serveClientDepartment(client.id, d.id, admin.id)
    await prisma.clientUserAccess.deleteMany({ where: { clientId: client.id } })
    const board = await createTestBoard(org.id, client.id)
    const todo = await createTestColumn(board.id, { position: 0 })
    const done = await createTestColumn(board.id, { position: 1, statusEffect: 'DONE' })
    const person = async (departments: string[]) => {
      const { clientUser } = await createTestClientUser(org.id)
      for (const d of departments) await grantClientAccess(clientUser.id, client.id, d)
      return clientUser
    }
    const task = async (title: string, over: { departmentId?: string; visibleToClient?: boolean; recurring?: boolean; autoComplete?: boolean } = {}) => {
      const { departmentId = fiscal.id, visibleToClient = true, recurring = true, autoComplete = false } = over
      const template = recurring ? await prisma.recurringTaskTemplate.create({
        data: { organizationId: org.id, departmentId, title, periodicity: 'MONTHLY', dueDayOfPeriod: 10, generationDayOfPeriod: 20, autoCompleteOnAllActivitiesDone: autoComplete },
      }) : null
      const { id } = await prisma.task.create({
        data: { columnId: todo.id, title, position: 0, departmentId, visibleToClient, recurringTemplateId: template?.id, dueDate: new Date('2027-01-10'), competence: recurring ? new Date('2026-12-01') : null },
      })
      return id
    }
    return { client, done, person, task }
  }
  const finish = (id: string) => updateTask(id, org.id, { status: 'DONE' }, actor)
  const waiting = () => prisma.pendingNotice.findMany({ where: { organizationId: org.id }, orderBy: { createdAt: 'asc' } })
  const sendNow = async () => {
    await prisma.pendingNotice.updateMany({ data: { nextAttemptAt: new Date(0) } })
    for (const { id } of await waiting()) await processNotice(id)
  }
  const bell = (clientUserId: string) => prisma.inAppNotification.findMany({ where: { recipientClientUserId: clientUserId }, orderBy: { createdAt: 'asc' } })
  return { org, admin, actor, fiscal, folha, company, finish, waiting, sendNow, bell }
}

describe('recorrentes concluídas do mesmo cliente', () => {
  it('several in a row: one e-mail and one ring, a few minutes after the last', async () => {
    const o = await office()
    const c = await o.company('Padaria Central')
    const ana = await c.person([o.fiscal.id])
    const ids = [await c.task('DAS'), await c.task('EFD'), await c.task('DCTF')]
    await o.finish(ids[0])
    await prisma.pendingNotice.updateMany({ data: { nextAttemptAt: new Date(Date.now() + MINUTE) } })
    await Promise.all([o.finish(ids[1]), o.finish(ids[2])])

    const notices = await o.waiting()
    expect(notices).toHaveLength(2)
    for (const n of notices) expect(n.nextAttemptAt.getTime()).toBeGreaterThan(Date.now() + 4 * MINUTE)
    expect([mails(), await o.bell(ana.id)]).toEqual([[], []])

    await o.sendNow()
    expect(mails()).toHaveLength(1)
    expect(mails()[0].to).toBe(ana.email)
    for (const title of ['DAS', 'EFD', 'DCTF']) expect(mails()[0].body).toContain(`- ${title} — vencimento 10/01/2027`)
    const rings = await o.bell(ana.id)
    expect(rings.map((n) => [n.type, n.title])).toEqual([['TASK_COMPLETED', '3 tarefas concluídas']])
    for (const title of ['DAS', 'EFD', 'DCTF']) expect(rings[0].body).toContain(title)
    expect(await o.waiting()).toEqual([])
  })

  it('only one: the same words as any other finished task', async () => {
    const o = await office()
    const c = await o.company('Padaria Central')
    const ana = await c.person([o.fiscal.id])
    await o.finish(await c.task('DAS'))
    await o.sendNow()
    expect(mails()[0].subject).toBe('Processo concluído — DAS')
    expect((await o.bell(ana.id)).map((n) => n.title)).toEqual(['"DAS" foi concluída'])
    expect(await prisma.notificationLog.findMany({ select: { event: true, status: true } })).toEqual([{ event: 'TASK_COMPLETED', status: 'SENT' }])
  })

  it('finishing all day long does not put it off for ever: half an hour at most', async () => {
    const o = await office()
    const c = await o.company('Padaria Central')
    await c.person([o.fiscal.id])
    await o.finish(await c.task('DAS'))
    await prisma.pendingNotice.updateMany({ data: { createdAt: new Date(Date.now() - 28 * MINUTE), nextAttemptAt: new Date(Date.now() + MINUTE) } })
    await o.finish(await c.task('EFD'))
    const notices = await o.waiting()
    expect(notices).toHaveLength(2)
    for (const n of notices) expect(n.nextAttemptAt.getTime()).toBeLessThanOrEqual(Date.now() + 2 * MINUTE)
  })

  it('another one after the notice went out is told as well', async () => {
    const o = await office()
    const c = await o.company('Padaria Central')
    const ana = await c.person([o.fiscal.id])
    await o.finish(await c.task('DAS'))
    await o.sendNow()
    await o.finish(await c.task('EFD'))
    await o.sendNow()
    expect(mails()).toHaveLength(2)
    expect(await o.bell(ana.id)).toHaveLength(2)
  })

  it('reopened, or hidden, before it went out: left out', async () => {
    const o = await office()
    const c = await o.company('Padaria Central')
    const ana = await c.person([o.fiscal.id])
    const ids = [await c.task('DAS'), await c.task('EFD'), await c.task('DCTF')]
    for (const id of ids) await o.finish(id)
    await updateTask(ids[1], o.org.id, { status: 'STARTED' }, { ...o.actor, role: 'ORG_ADMIN' })
    await prisma.task.update({ where: { id: ids[2] }, data: { visibleToClient: false } })
    await o.sendNow()
    expect(mails()).toHaveLength(1)
    expect(mails()[0].subject).toBe('Processo concluído — DAS')
    expect((await o.bell(ana.id)).map((n) => n.title)).toEqual(['"DAS" foi concluída'])
  })

  it('each person hears only of their departments, and each company has its own notice', async () => {
    const o = await office()
    const [padaria, mercado] = [await o.company('Padaria Central'), await o.company('Mercado Sol')]
    const [ana, bia, caio] = [await padaria.person([o.fiscal.id]), await padaria.person([o.fiscal.id, o.folha.id]), await mercado.person([o.fiscal.id])]
    await o.finish(await padaria.task('DAS'))
    await o.finish(await padaria.task('FGTS', { departmentId: o.folha.id }))
    await o.finish(await mercado.task('ICMS'))
    await o.sendNow()
    const to = (email: string) => mails().filter((m) => m.to === email)
    expect(to(ana.email)).toHaveLength(1)
    expect(to(ana.email)[0].body).not.toContain('FGTS')
    expect(to(bia.email)[0].body).toContain('FGTS')
    expect(to(caio.email)[0].subject).toBe('Processo concluído — ICMS')
    expect((await o.bell(bia.id)).map((n) => n.title)).toEqual(['2 tarefas concluídas'])
    expect((await o.bell(caio.id)).map((n) => n.title)).toEqual(['"ICMS" foi concluída'])
  })

  it('the office switch holds the message, never the bell', async () => {
    const o = await office({ taskCompleted: false })
    const c = await o.company('Padaria Central')
    const ana = await c.person([o.fiscal.id])
    for (const title of ['DAS', 'EFD']) await o.finish(await c.task(title))
    await o.sendNow()
    expect(mails()).toEqual([])
    expect((await o.bell(ana.id)).map((n) => n.title)).toEqual(['2 tarefas concluídas'])
  })

  it('e-mail refused: tried again, and the bell neither waits nor repeats', async () => {
    const o = await office()
    const c = await o.company('Padaria Central')
    const ana = await c.person([o.fiscal.id])
    for (const title of ['DAS', 'EFD']) await o.finish(await c.task(title))
    vi.mocked(mailer.sendEmail).mockRejectedValueOnce(new Error('network'))
    await o.sendNow()
    expect(await o.bell(ana.id)).toHaveLength(1)
    await o.sendNow()
    expect(mails()).toHaveLength(2)
    expect(await o.bell(ana.id)).toHaveLength(1)
  })

  it('being tried again: a new one does not join it, and the history says what went out', async () => {
    const o = await office()
    const c = await o.company('Padaria Central')
    await c.person([o.fiscal.id])
    const ids = [await c.task('DAS'), await c.task('EFD')]
    for (const id of ids) await o.finish(id)
    vi.mocked(mailer.sendEmail).mockRejectedValueOnce(new Error('network'))
    await o.sendNow()
    const [failed, ...rest] = await o.waiting()
    expect(rest).toEqual([])
    await o.finish(await c.task('DCTF'))
    const notices = await o.waiting()
    expect(notices).toHaveLength(3)
    expect(notices.find((n) => n.id === failed.id)?.payload).toEqual(failed.payload)

    await prisma.task.update({ where: { id: ids[1] }, data: { status: 'STARTED' } })
    await o.sendNow()
    const log = await prisma.notificationLog.findFirstOrThrow({ where: { noticeId: failed.id } })
    expect([log.event, log.subject, log.status]).toEqual(['TASK_COMPLETED', 'Processo concluído — DAS', 'SENT'])
  })

  it('by moving the card, or by itself: together too', async () => {
    const o = await office()
    const c = await o.company('Padaria Central')
    const ana = await c.person([o.fiscal.id])
    await moveTask(await c.task('DAS'), o.org.id, { columnId: c.done.id, position: 0 }, o.actor)
    const auto = await c.task('EFD', { autoComplete: true })
    const doc = await prisma.taskDocumentRequirement.create({ data: { taskId: auto, name: 'Extrato', position: 0, status: 'UPLOADED' } })
    await reviewDocumentRequirement(auto, doc.id, o.org.id, o.admin.id, 'APPROVED', undefined)
    expect(await o.bell(ana.id)).toEqual([])
    await o.sendNow()
    expect(mails()).toHaveLength(1)
    expect((await o.bell(ana.id)).map((n) => n.title)).toEqual(['2 tarefas concluídas'])
  })

  it('internal: nothing. Not a recurring task: told at once, by itself', async () => {
    const o = await office()
    const c = await o.company('Padaria Central')
    const ana = await c.person([o.fiscal.id])
    await o.finish(await c.task('Conferência', { visibleToClient: false }))
    expect(await o.waiting()).toEqual([])
    await o.finish(await c.task('Alteração contratual', { recurring: false }))
    expect((await o.bell(ana.id)).map((n) => n.title)).toEqual(['"Alteração contratual" foi concluída'])
    const [notice, ...others] = await o.waiting()
    expect(others).toEqual([])
    expect(notice.payload).toMatchObject({ event: 'TASK_COMPLETED' })
    expect(notice.nextAttemptAt.getTime()).toBeLessThanOrEqual(Date.now())
  })
})
