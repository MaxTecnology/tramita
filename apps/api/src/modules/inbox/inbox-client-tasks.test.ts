import { describe, it, expect, vi, beforeEach } from 'vitest'
import '@/test/setup'
import * as queue from '@/lib/queue'
import * as sse from '@/lib/sse'
import * as b2 from '@/lib/b2'
import { prisma } from '@/lib/prisma'
import { createTask, moveTask, updateTask } from '@/modules/tasks/tasks.service'
import { deliverDocument, reviewDocumentRequirement, setNotApplicable } from '@/modules/task-documents/task-documents.service'
import { decideAsClient } from '@/modules/approvals/approvals.service'
import { approveRequest } from '@/modules/requests/requests.service'
import { addOSToProcess, openOS, openProcess } from '@/modules/os/os.service'
import {
  createTestPlan, createTestOrg, createTestUser, createTestDepartment, createTestClient, createTestBoard, createTestColumn,
  serveClientDepartment, createTestClientUser, grantClientAccess,
} from '@/test/helpers'

// The client's bell for what happens to a task. The app's push comes from the bell: what does not ring here
// never reaches the phone
beforeEach(() => {
  vi.restoreAllMocks()
  vi.spyOn(queue, 'enqueueNotification').mockResolvedValue(undefined)
  vi.spyOn(sse, 'publishBoardEvent').mockResolvedValue(undefined)
})

async function setup() {
  const org = await createTestOrg((await createTestPlan()).id)
  const fiscal = await createTestDepartment(org.id, { name: 'Fiscal' })
  const folha = await createTestDepartment(org.id, { name: 'Folha' })
  const admin = await createTestUser(org.id, { role: 'ORG_ADMIN', name: 'Admin' })
  const client = await createTestClient(org.id, { name: 'Padaria Central' })
  await serveClientDepartment(client.id, fiscal.id, admin.id)
  await serveClientDepartment(client.id, folha.id, admin.id)
  const { clientUser: fin } = await createTestClientUser(org.id, { name: 'Financeiro' })
  await grantClientAccess(fin.id, client.id, fiscal.id)
  const { clientUser: rh } = await createTestClientUser(org.id, { name: 'RH' })
  await grantClientAccess(rh.id, client.id, folha.id)
  const { clientUser: owner } = await createTestClientUser(org.id, { name: 'Ana' })
  await grantClientAccess(owner.id, client.id, fiscal.id)
  await grantClientAccess(owner.id, client.id, folha.id)
  const board = await createTestBoard(org.id, client.id)
  const todo = await createTestColumn(board.id, { position: 0 })
  const doing = await createTestColumn(board.id, { position: 1 })
  const waiting = await createTestColumn(board.id, { position: 2, statusEffect: 'BLOCKED' })
  const done = await createTestColumn(board.id, { position: 3, statusEffect: 'DONE' })
  const actor = { id: admin.id, type: 'user' as const }
  const task = () => createTask(todo.id, org.id, { title: 'Alteração contratual', priority: 'MEDIUM', tags: [], departmentId: fiscal.id }, actor)
  // Already known by the client (or hidden from them)
  const quietTask = async (visibleToClient = true) => {
    const created = await task()
    await prisma.task.update({ where: { id: created.id }, data: { visibleToClient } })
    await prisma.inAppNotification.deleteMany()
    return created
  }
  const model = (name: string, departmentId: string, documents: string[] = [], visibleToClient = true) => prisma.oSModel.create({
    data: { organizationId: org.id, name, departmentId, usableInProcess: true, visibleToClient, documentRequests: { create: documents.map((d, position) => ({ name: d, position })) } },
  })
  return { org, fiscal, folha, admin, client, fin, rh, owner, board, todo, doing, waiting, done, actor, task, quietTask, model }
}

const bell = async (clientUserId: string) =>
  (await prisma.inAppNotification.findMany({ where: { recipientClientUserId: clientUserId }, orderBy: { createdAt: 'asc' } }))
    .map(({ type, title, body, link }) => ({ type, title, body, link }))
const kinds = async (clientUserId: string) => (await bell(clientUserId)).map((n) => n.type)

describe('tarefa criada', () => {
  it('rings for who takes care of that department, and only for them', async () => {
    const c = await setup()
    const task = await c.task()
    expect(await bell(c.fin.id)).toEqual([{ type: 'TASK_CREATED', title: 'Nova tarefa: "Alteração contratual"', body: 'Padaria Central', link: `/portal/board/${c.board.id}?task=${task.id}` }])
    expect(await kinds(c.rh.id)).toEqual([])
  })

  it('an OS that asks for documents says so, and an internal one never rings', async () => {
    const c = await setup()
    const open = async (osModelId: string) => openOS(c.org.id, { id: c.admin.id, role: 'ORG_ADMIN' }, { clientId: c.client.id, osModelId })
    await open((await c.model('Conferência', c.fiscal.id, [], false)).id)
    expect(await kinds(c.fin.id)).toEqual([])
    await open((await c.model('Certidão', c.fiscal.id, ['RG', 'CPF'])).id)
    expect(await bell(c.fin.id)).toEqual([expect.objectContaining({ type: 'DOCUMENT_REQUESTED', title: 'Documentos a enviar em "Certidão"', body: 'Padaria Central: RG, CPF' })])
  })
})

describe('tarefa movida', () => {
  it('rings with the new stage', async () => {
    const c = await setup()
    const task = await c.quietTask()
    await moveTask(task.id, c.org.id, { columnId: c.doing.id, position: 0 }, c.actor)
    expect(await bell(c.fin.id)).toEqual([{ type: 'TASK_MOVED', title: `"Alteração contratual" passou para ${c.doing.title}`, body: 'Padaria Central', link: `/portal/board/${c.board.id}?task=${task.id}` }])
    expect(await kinds(c.rh.id)).toEqual([])
  })

  it('the office turned the notice off: silent, unless the stage is marked to tell the client', async () => {
    const c = await setup()
    await prisma.notificationConfig.upsert({ where: { organizationId: c.org.id }, create: { organizationId: c.org.id, taskMoved: false }, update: { taskMoved: false } })
    const task = await c.quietTask()
    await moveTask(task.id, c.org.id, { columnId: c.doing.id, position: 0 }, c.actor)
    expect(await kinds(c.fin.id)).toEqual([])

    await prisma.column.update({ where: { id: c.todo.id }, data: { notifyClient: true } })
    await moveTask(task.id, c.org.id, { columnId: c.todo.id, position: 0 }, c.actor)
    expect(await kinds(c.fin.id)).toEqual(['TASK_MOVED'])
  })

  it('another place in the same stage is not news', async () => {
    const c = await setup()
    const task = await c.quietTask()
    await moveTask(task.id, c.org.id, { columnId: c.todo.id, position: 0 }, c.actor)
    expect(await kinds(c.fin.id)).toEqual([])
  })
})

describe('uma ação, um toque', () => {
  it('finished by moving: only "concluída", whatever the office switches say', async () => {
    const c = await setup()
    await prisma.notificationConfig.upsert({ where: { organizationId: c.org.id }, create: { organizationId: c.org.id, taskMoved: false, taskCompleted: false }, update: { taskMoved: false, taskCompleted: false } })
    const task = await c.quietTask()
    await moveTask(task.id, c.org.id, { columnId: c.done.id, position: 0 }, c.actor)
    expect((await bell(c.fin.id)).map((n) => [n.type, n.title])).toEqual([['TASK_COMPLETED', '"Alteração contratual" foi concluída']])
  })

  it('moved to a stage that asks for documents: only the request, opening where they are sent', async () => {
    const c = await setup()
    await prisma.columnDocument.create({ data: { columnId: c.waiting.id, name: 'Contrato social', position: 0 } })
    const task = await c.quietTask()
    await moveTask(task.id, c.org.id, { columnId: c.waiting.id, position: 0 }, c.actor)
    expect(await bell(c.fin.id)).toEqual([{
      type: 'DOCUMENT_REQUESTED', title: 'Documento a enviar em "Alteração contratual"', body: 'Padaria Central: Contrato social', link: `/portal/board/${c.board.id}?task=${task.id}&tab=documents`,
    }])
  })
})

describe('etapa com documentos', () => {
  it('a stage that keeps the task going but asks for a document: one ring, the request', async () => {
    const c = await setup()
    await prisma.columnDocument.create({ data: { columnId: c.doing.id, name: 'Contrato social', position: 0 } })
    const task = await c.quietTask()
    await moveTask(task.id, c.org.id, { columnId: c.doing.id, position: 0 }, c.actor)
    expect((await bell(c.fin.id)).map((n) => [n.type, n.body])).toEqual([['DOCUMENT_REQUESTED', 'Padaria Central: Contrato social']])
  })
})

describe('o que não é notícia', () => {
  it('from one finished stage to another: changed stage, not finished again', async () => {
    const c = await setup()
    const filed = await createTestColumn(c.board.id, { position: 4, statusEffect: 'DONE' })
    const task = await c.quietTask()
    await moveTask(task.id, c.org.id, { columnId: c.done.id, position: 0 }, c.actor)
    await moveTask(task.id, c.org.id, { columnId: filed.id, position: 0 }, c.actor)
    expect(await kinds(c.fin.id)).toEqual(['TASK_COMPLETED', 'TASK_MOVED'])
  })

  it('reopened by status in a finished stage, then moved to another one: finished again', async () => {
    const c = await setup()
    const filed = await createTestColumn(c.board.id, { position: 4, statusEffect: 'DONE' })
    const task = await c.quietTask()
    await moveTask(task.id, c.org.id, { columnId: c.done.id, position: 0 }, c.actor)
    await updateTask(task.id, c.org.id, { status: 'STARTED' }, c.actor)
    await moveTask(task.id, c.org.id, { columnId: filed.id, position: 0 }, c.actor)
    expect(await kinds(c.fin.id)).toEqual(['TASK_COMPLETED', 'TASK_COMPLETED'])
  })

  it('a document delivered while the client still owes one: only the new document is told', async () => {
    const c = await setup()
    vi.spyOn(b2, 'uploadFile').mockResolvedValue(undefined)
    const task = await c.quietTask()
    await prisma.taskDocumentRequirement.create({ data: { taskId: task.id, name: 'CPF', position: 0 } })
    const guide = await prisma.taskDeliverable.create({ data: { taskId: task.id, name: 'Guia', position: 0 } })
    await deliverDocument(task.id, guide.id, c.org.id, { id: c.admin.id }, { filename: 'guia.pdf', mimeType: 'application/pdf', size: 4, buffer: Buffer.from('%PDF') })
    expect(await kinds(c.fin.id)).toEqual(['DOCUMENT_RECEIVED'])
  })

  it('disregarded by moving: silent', async () => {
    const c = await setup()
    const dropped = await createTestColumn(c.board.id, { position: 4, statusEffect: 'DISREGARDED' })
    const task = await c.quietTask()
    await moveTask(task.id, c.org.id, { columnId: dropped.id, position: 0, reason: 'Aberta por engano' }, c.actor)
    expect(await kinds(c.fin.id)).toEqual([])
  })

  it('one document approved with another still pending: the client already knows of it', async () => {
    const c = await setup()
    const task = await c.quietTask()
    const file = await prisma.attachment.create({ data: { taskId: task.id, filename: 'rg.pdf', mimeType: 'application/pdf', size: 1, storageKey: `a-${task.id}`, uploadedBy: c.admin.id } })
    const request = await prisma.taskDocumentRequirement.create({ data: { taskId: task.id, name: 'RG', position: 0, status: 'UPLOADED', attachmentId: file.id } })
    await prisma.taskDocumentRequirement.create({ data: { taskId: task.id, name: 'CPF', position: 1 } })
    await reviewDocumentRequirement(task.id, request.id, c.org.id, c.admin.id, 'APPROVED', undefined)
    expect(await kinds(c.fin.id)).toEqual([])
  })
})

describe('documento pendente', () => {
  it('stopped by hand, with nothing to send: says the task waits for the client', async () => {
    const c = await setup()
    const task = await c.quietTask()
    await updateTask(task.id, c.org.id, { status: 'BLOCKED' }, c.actor)
    expect((await bell(c.fin.id)).map((n) => [n.type, n.title])).toEqual([['DOCUMENT_REQUESTED', '"Alteração contratual" está com pendência']])
  })

  it('an internal task never rings', async () => {
    const c = await setup()
    const task = await c.quietTask(false)
    await updateTask(task.id, c.org.id, { status: 'BLOCKED' }, c.actor)
    expect(await kinds(c.fin.id)).toEqual([])
  })
})

describe('ação do próprio cliente', () => {
  it('undoing "nada a enviar" tells the client nothing: they did it', async () => {
    const c = await setup()
    const task = await c.quietTask()
    const request = await prisma.taskDocumentRequirement.create({ data: { taskId: task.id, name: 'Extrato', position: 0, status: 'NOT_APPLICABLE' } })
    vi.mocked(queue.enqueueNotification).mockClear()
    await setNotApplicable(task.id, request.id, c.org.id, c.fin.id, false)
    expect((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).status).toBe('BLOCKED')
    expect(await kinds(c.fin.id)).toEqual([])
    expect(queue.enqueueNotification).not.toHaveBeenCalled()
  })
})

describe('aprovação dada pelo cliente', () => {
  it('with a document still pending, does not tell the client about it', async () => {
    const c = await setup()
    const task = await c.quietTask()
    const file = await prisma.attachment.create({ data: { taskId: task.id, filename: 'previa.pdf', mimeType: 'application/pdf', size: 1, storageKey: `p-${task.id}`, uploadedBy: c.admin.id } })
    const approval = await prisma.taskApproval.create({ data: { taskId: task.id, organizationId: c.org.id, title: 'Prévia', attachmentId: file.id, requestedById: c.admin.id } })
    await prisma.taskDocumentRequirement.create({ data: { taskId: task.id, name: 'Extrato', position: 0 } })
    vi.mocked(queue.enqueueNotification).mockClear()
    await decideAsClient(approval.id, c.org.id, c.fin.id, 'APPROVED')
    expect((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).status).toBe('BLOCKED')
    expect(await kinds(c.fin.id)).toEqual([])
    expect(queue.enqueueNotification).not.toHaveBeenCalled()
  })
})

describe('documento recusado', () => {
  it('rings once, with the refusal', async () => {
    const c = await setup()
    const task = await c.quietTask()
    const file = await prisma.attachment.create({ data: { taskId: task.id, filename: 'extrato.pdf', mimeType: 'application/pdf', size: 1, storageKey: `k-${task.id}`, uploadedBy: c.admin.id } })
    const request = await prisma.taskDocumentRequirement.create({ data: { taskId: task.id, name: 'Extrato', position: 0, status: 'UPLOADED', attachmentId: file.id } })
    await reviewDocumentRequirement(task.id, request.id, c.org.id, c.admin.id, 'REJECTED', 'Ilegível')
    expect(await kinds(c.fin.id)).toEqual(['DOCUMENT_REJECTED'])
  })
})

describe('para onde o aviso leva', () => {
  it('nothing to answer in a standalone OS: the portal has no page for it, opens the home', async () => {
    const c = await setup()
    const os = await openOS(c.org.id, { id: c.admin.id, role: 'ORG_ADMIN' }, { clientId: c.client.id, osModelId: (await c.model('Certidão', c.fiscal.id)).id })
    await updateTask(os.id, c.org.id, { status: 'BLOCKED' }, c.actor)
    expect((await bell(c.fin.id)).map((n) => [n.type, n.link])).toEqual([['TASK_CREATED', '/portal/home'], ['DOCUMENT_REQUESTED', '/portal/home']])
  })

  it('with a document to send: opens it in "Enviar documentos"', async () => {
    const c = await setup()
    const os = await openOS(c.org.id, { id: c.admin.id, role: 'ORG_ADMIN' }, { clientId: c.client.id, osModelId: (await c.model('Certidão', c.fiscal.id, ['RG'])).id })
    expect((await bell(c.fin.id)).map((n) => n.link)).toEqual([expect.stringMatching(new RegExp(`^/portal/send\\?competence=\\d{4}-\\d{2}&task=${os.id}$`))])
  })
})

describe('OS que esperava outra', () => {
  it('released with documents to send: one ring', async () => {
    const c = await setup()
    const actor = { id: c.admin.id, role: 'ORG_ADMIN' as const }
    const first = await addOSToProcess(c.org.id, actor, c.board.id, { osModelId: (await c.model('Contrato', c.fiscal.id)).id, columnId: c.todo.id, dependsOnTaskIds: [] })
    await addOSToProcess(c.org.id, actor, c.board.id, { osModelId: (await c.model('Inscrição', c.fiscal.id, ['RG'])).id, columnId: c.todo.id, dependsOnTaskIds: [first.id] })
    expect((await bell(c.fin.id)).map((n) => n.title)).toEqual(['Nova tarefa: "Contrato"'])
    await prisma.inAppNotification.deleteMany()
    await updateTask(first.id, c.org.id, { status: 'DONE' }, c.actor)
    expect((await bell(c.fin.id)).map((n) => n.title)).toEqual(['"Contrato" foi concluída', 'Documento a enviar em "Inscrição"'])
  })
})

describe('solicitação aprovada', () => {
  const approve = async (c: Awaited<ReturnType<typeof setup>>, documents: string[], departmentId = c.fiscal.id) => {
    const osModel = await c.model('Certidão', departmentId, documents)
    const request = await prisma.request.create({ data: { organizationId: c.org.id, clientId: c.client.id, departmentId: c.fiscal.id, title: 'Quero uma certidão' } })
    await approveRequest(request.id, c.org.id, c.admin.id, 'ORG_ADMIN', { mode: 'OS', osModelId: osModel.id })
  }

  it('rings once: the approval already says it', async () => {
    const c = await setup()
    await approve(c, [])
    expect(await kinds(c.fin.id)).toEqual(['REQUEST_STATUS'])
  })

  it('a document to send is told as well: it is something for the client to do', async () => {
    const c = await setup()
    await approve(c, ['RG'])
    expect(await kinds(c.fin.id)).toEqual(['DOCUMENT_REQUESTED', 'REQUEST_STATUS'])
  })

  it('who does not take care of the department of the request still hears of the new task', async () => {
    const c = await setup()
    await approve(c, [], c.folha.id)
    expect(await kinds(c.rh.id)).toEqual(['TASK_CREATED'])
  })
})

describe('falha no sino', () => {
  it('never undoes nor refuses the move', async () => {
    const c = await setup()
    const task = await c.quietTask()
    vi.spyOn(prisma.notificationConfig, 'findUnique').mockRejectedValue(new Error('database gone'))
    await expect(moveTask(task.id, c.org.id, { columnId: c.doing.id, position: 0 }, c.actor)).resolves.toMatchObject({ columnId: c.doing.id })
  })
})

describe('processo aberto com várias OS', () => {
  it('one notice per person, with what that person may see', async () => {
    const c = await setup()
    const models = [await c.model('Contrato', c.fiscal.id), await c.model('Inscrição', c.fiscal.id, ['RG dos sócios']), await c.model('Admissão', c.folha.id)]
    const template = await prisma.processTemplate.create({
      data: {
        organizationId: c.org.id, name: 'Abertura', columns: { create: [{ title: 'Início', position: 0 }] },
        items: { create: models.map((m, position) => ({ osModelId: m.id, position, columnPosition: 0 })) },
      },
    })
    const opened = await openProcess(c.org.id, { id: c.admin.id, role: 'ORG_ADMIN' }, { title: 'Abertura de empresa', clientId: c.client.id, processTemplateId: template.id })

    const link = `/portal/board/${opened.id}`
    expect(await bell(c.fin.id)).toEqual([{ type: 'DOCUMENT_REQUESTED', title: '2 tarefas novas, 1 com documento a enviar', body: 'Padaria Central: Contrato, Inscrição', link }])
    expect((await bell(c.owner.id)).map((n) => n.title)).toEqual(['3 tarefas novas, 1 com documento a enviar'])
    expect((await bell(c.rh.id)).map((n) => n.title)).toEqual(['Nova tarefa: "Admissão"'])
  })
})
