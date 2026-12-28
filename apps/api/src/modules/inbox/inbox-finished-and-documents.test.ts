import { describe, it, expect, vi, beforeEach } from 'vitest'
import '@/test/setup'
import * as queue from '@/lib/queue'
import * as sse from '@/lib/sse'
import * as b2 from '@/lib/b2'
import * as mailer from '@/lib/mailer'
import { prisma } from '@/lib/prisma'
import { createTask, moveTask, updateTask } from '@/modules/tasks/tasks.service'
import { addDocumentRequirement, deliverDocument, reviewDocumentRequirement, setNotApplicable } from '@/modules/task-documents/task-documents.service'
import { processNotice } from '@/workers/notices.worker'
import {
  createTestPlan, createTestOrg, createTestUser, createTestDepartment, createTestClient, createTestBoard, createTestColumn,
  serveClientDepartment, createTestClientUser, grantClientAccess,
} from '@/test/helpers'

// Finished without being moved to the last stage, and a document asked for in a task that was already stopped:
// both by the message (e-mail, WhatsApp) and by the bell, which is what reaches the phone
let sent: string[]
beforeEach(() => {
  vi.restoreAllMocks()
  sent = []
  vi.spyOn(queue, 'enqueueNotification').mockImplementation(async (job) => { sent.push(job.event) })
  vi.spyOn(sse, 'publishBoardEvent').mockResolvedValue(undefined)
  vi.spyOn(b2, 'uploadFile').mockResolvedValue(undefined)
})

async function setup({ autoComplete = false, visibleToClient = true } = {}) {
  const org = await createTestOrg((await createTestPlan()).id)
  const fiscal = await createTestDepartment(org.id, { name: 'Fiscal' })
  const admin = await createTestUser(org.id, { role: 'ORG_ADMIN', name: 'Admin' })
  const client = await createTestClient(org.id, { name: 'Padaria Central' })
  await serveClientDepartment(client.id, fiscal.id, admin.id)
  const { clientUser } = await createTestClientUser(org.id, { name: 'Ana' })
  await grantClientAccess(clientUser.id, client.id, fiscal.id)
  const board = await createTestBoard(org.id, client.id)
  const todo = await createTestColumn(board.id, { position: 0 })
  const done = await createTestColumn(board.id, { position: 1, statusEffect: 'DONE' })
  const actor = { id: admin.id, type: 'user' as const }
  const { id } = await createTask(todo.id, org.id, { title: 'Alteração contratual', priority: 'MEDIUM', tags: [], departmentId: fiscal.id }, actor)
  const model = autoComplete ? await prisma.oSModel.create({ data: { organizationId: org.id, name: 'Alteração', departmentId: fiscal.id, autoCompleteOnAllDelivered: true } }) : null
  await prisma.task.update({ where: { id }, data: { visibleToClient, ...(model && { osModelId: model.id, releasedAt: new Date() }) } })
  await prisma.inAppNotification.deleteMany()
  await prisma.pendingNotice.deleteMany()
  sent = []
  const request = (name: string, status: 'PENDING' | 'UPLOADED' = 'PENDING') => prisma.taskDocumentRequirement.create({ data: { taskId: id, name, position: 0, status } })
  const rings = async () => (await prisma.inAppNotification.findMany({ where: { recipientClientUserId: clientUser.id }, orderBy: { createdAt: 'asc' } })).map((n) => n.title)
  return { org, admin, client, clientUser, board, todo, done, actor, id, request, rings }
}
const FINISHED = '"Alteração contratual" foi concluída'

describe('tarefa concluída sem ser movida', () => {
  it('by its status: told once, and dragging the card afterwards does not tell it again', async () => {
    const c = await setup()
    await updateTask(c.id, c.org.id, { status: 'DONE' }, c.actor)
    expect(sent).toEqual(['TASK_COMPLETED'])
    expect(await c.rings()).toEqual([FINISHED])
    const filed = await createTestColumn(c.board.id, { position: 2, statusEffect: 'DONE' })
    await moveTask(c.id, c.org.id, { columnId: filed.id, position: 0 }, c.actor)
    expect(sent.filter((e) => e === 'TASK_COMPLETED')).toHaveLength(1)
    expect((await c.rings()).filter((t) => t === FINISHED)).toHaveLength(1)
  })

  it('by itself, with the last document approved', async () => {
    const c = await setup({ autoComplete: true })
    const doc = await c.request('RG', 'UPLOADED')
    await reviewDocumentRequirement(c.id, doc.id, c.org.id, c.admin.id, 'APPROVED', undefined)
    expect(sent).toEqual(['TASK_COMPLETED'])
    expect(await c.rings()).toEqual([FINISHED])
  })

  it('by itself, with the last answer of the client: they did not know it would finish', async () => {
    const c = await setup({ autoComplete: true })
    const doc = await c.request('RG')
    await setNotApplicable(c.id, doc.id, c.org.id, c.clientUser.id, true)
    expect(sent).toEqual(['TASK_COMPLETED'])
    expect(await c.rings()).toEqual([FINISHED])
  })

  it('by itself, with the last document delivered: the document is the news', async () => {
    const c = await setup({ autoComplete: true })
    const guide = await prisma.taskDeliverable.create({ data: { taskId: c.id, name: 'Contrato', position: 0 } })
    await deliverDocument(c.id, guide.id, c.org.id, { id: c.admin.id }, { filename: 'c.pdf', mimeType: 'application/pdf', size: 4, buffer: Buffer.from('%PDF') })
    expect((await prisma.task.findUniqueOrThrow({ where: { id: c.id } })).status).toBe('DONE')
    expect(sent).toEqual(['PROTOCOL_CREATED'])
    expect(await c.rings()).toHaveLength(1)
  })

  it('an internal one, one brought back from disregarded, or an edit of one already finished: silent', async () => {
    const hidden = await setup({ visibleToClient: false })
    await updateTask(hidden.id, hidden.org.id, { status: 'DONE' }, hidden.actor)
    expect([sent, await hidden.rings()]).toEqual([[], []])

    const c = await setup()
    await prisma.task.update({ where: { id: c.id }, data: { status: 'DISREGARDED' } })
    await updateTask(c.id, c.org.id, { status: 'DONE', reason: 'Era devida' }, { ...c.actor, role: 'ORG_ADMIN' })
    await updateTask(c.id, c.org.id, { status: 'DONE', priority: 'HIGH' }, c.actor)
    expect([sent, await c.rings()]).toEqual([[], []])
  })
})

describe('documento novo numa tarefa que já tinha pendência', () => {
  const waiting = () => prisma.pendingNotice.findMany({ orderBy: { createdAt: 'asc' } })
  const sendNow = async () => {
    await prisma.pendingNotice.updateMany({ data: { nextAttemptAt: new Date(0) } })
    for (const { id } of await waiting()) await processNotice(id)
  }
  const blocked = async (opts?: Parameters<typeof setup>[0]) => {
    const c = await setup(opts)
    await c.request('RG')
    await prisma.task.update({ where: { id: c.id }, data: { status: 'BLOCKED' } })
    const user = await prisma.clientUser.findUniqueOrThrow({ where: { id: c.clientUser.id } })
    const mail = vi.spyOn(mailer, 'sendEmail').mockResolvedValue(undefined as never)
    await prisma.notificationConfig.upsert({
      where: { organizationId: c.org.id }, update: { emailEnabled: true, taskBlocked: true }, create: { organizationId: c.org.id, emailEnabled: true, taskBlocked: true },
    })
    return { ...c, mail, user, ask: (name: string) => addDocumentRequirement(c.id, c.org.id, name, c.admin.id) }
  }

  it('several in a row: one e-mail and one ring, a few minutes later, with everything still to send', async () => {
    const c = await blocked()
    await Promise.all([c.ask('CPF'), c.ask('Comprovante')])
    await c.ask('Procuração')
    expect(await c.rings()).toEqual([])
    const notices = await waiting()
    expect(notices).toHaveLength(2)
    for (const n of notices) expect(n.nextAttemptAt.getTime()).toBeGreaterThan(Date.now() + 4 * 60_000)
    await sendNow()
    expect(c.mail).toHaveBeenCalledTimes(1)
    expect(await c.rings()).toEqual(['Documentos a enviar em "Alteração contratual"'])
    const [{ body }] = await prisma.inAppNotification.findMany()
    for (const name of ['RG', 'CPF', 'Comprovante', 'Procuração']) expect(body).toContain(name)
  })

  it('another one after the notice went out is told as well', async () => {
    const c = await blocked()
    await c.ask('CPF')
    await sendNow()
    await c.ask('Comprovante')
    await sendNow()
    expect(c.mail).toHaveBeenCalledTimes(2)
    expect(await c.rings()).toHaveLength(2)
  })

  it('everything sent meanwhile: nothing left to ask, nothing goes out', async () => {
    const c = await blocked()
    await c.ask('CPF')
    await prisma.taskDocumentRequirement.updateMany({ where: { taskId: c.id }, data: { status: 'UPLOADED' } })
    await sendNow()
    expect(c.mail).not.toHaveBeenCalled()
    expect(await c.rings()).toEqual([])
    expect(await waiting()).toEqual([])
  })

  it('the office went on with the task meanwhile, with the document still missing: told all the same', async () => {
    const c = await blocked()
    await c.ask('CPF')
    await updateTask(c.id, c.org.id, { status: 'STARTED' }, c.actor)
    await sendNow()
    expect(c.mail).toHaveBeenCalledTimes(1)
    expect(await c.rings()).toHaveLength(1)
  })

  it('finished meanwhile: nothing goes out', async () => {
    const c = await blocked()
    await c.ask('CPF')
    await prisma.task.update({ where: { id: c.id }, data: { status: 'DONE' } })
    await sendNow()
    expect(c.mail).not.toHaveBeenCalled()
    expect(await c.rings()).toEqual([])
  })

  it('told at once by something else while it waited: not told twice', async () => {
    const c = await blocked()
    await c.ask('CPF')
    await updateTask(c.id, c.org.id, { status: 'STARTED' }, c.actor)
    await c.ask('Comprovante')
    expect(sent).toEqual(['TASK_BLOCKED'])
    expect(await c.rings()).toHaveLength(1)
    expect(await waiting()).toEqual([])
  })

  it('stopped again by an approval, which rings nothing: the bell that waited still rings', async () => {
    const c = await blocked()
    const other = await c.request('Contrato', 'UPLOADED')
    await c.ask('CPF')
    await updateTask(c.id, c.org.id, { status: 'STARTED' }, c.actor)
    await reviewDocumentRequirement(c.id, other.id, c.org.id, c.admin.id, 'APPROVED', undefined)
    expect(sent).toEqual(['TASK_BLOCKED'])
    expect(await c.rings()).toEqual([])
    await sendNow()
    expect(c.mail).not.toHaveBeenCalled()
    expect(await c.rings()).toHaveLength(1)
  })

  it('failed once and no longer needed: the history says why it did not go', async () => {
    const c = await blocked()
    c.mail.mockRejectedValue(new Error('network'))
    await c.ask('CPF')
    await sendNow()
    await prisma.taskDocumentRequirement.updateMany({ where: { taskId: c.id }, data: { status: 'UPLOADED' } })
    await sendNow()
    expect(await prisma.notificationLog.findMany({ where: { taskId: c.id, channel: 'EMAIL' }, select: { status: true, error: true } }))
      .toEqual([{ status: 'FAILED', error: 'Não enviado: não faltava mais documento' }])
  })

  it('an internal task: nothing', async () => {
    const c = await blocked({ visibleToClient: false })
    await c.ask('CPF')
    expect(await waiting()).toEqual([])
  })

  it('the first document of a task is told at once, as before', async () => {
    const c = await setup()
    await addDocumentRequirement(c.id, c.org.id, 'RG', c.admin.id)
    expect(sent).toEqual(['TASK_BLOCKED'])
    expect(await c.rings()).toEqual(['Documento a enviar em "Alteração contratual"'])
    expect(await waiting()).toEqual([])
  })

  it('asked for by the stage it was moved to: e-mail at once, like the bell', async () => {
    const c = await blocked()
    const papers = await createTestColumn(c.board.id, { position: 2 })
    await prisma.columnDocument.create({ data: { columnId: papers.id, name: 'CPF', position: 0 } })
    await moveTask(c.id, c.org.id, { columnId: papers.id, position: 0 }, c.actor)
    expect(sent).toEqual(['TASK_MOVED', 'TASK_BLOCKED'])
    expect(await c.rings()).toEqual(['Documentos a enviar em "Alteração contratual"'])
  })
})
