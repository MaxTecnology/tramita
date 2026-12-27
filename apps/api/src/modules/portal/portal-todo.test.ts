import { describe, it, expect, vi, beforeEach } from 'vitest'
import { app } from '@/test/setup'
import * as queue from '@/lib/queue'
import * as sse from '@/lib/sse'
import { prisma } from '@/lib/prisma'
import { insertProtocol } from '@/modules/protocols/protocols.service'
import {
  createTestPlan, createTestOrg, createTestUser, createTestDepartment, createTestClient, serveClientDepartment,
  createTestBoard, createTestColumn, createTestTask, createTestClientUser, grantClientAccess, getAuthHeader,
} from '@/test/helpers'

beforeEach(() => {
  vi.restoreAllMocks()
  vi.spyOn(queue, 'enqueueNotification').mockResolvedValue(undefined)
  vi.spyOn(sse, 'publishBoardEvent').mockResolvedValue(undefined)
})

async function clientLogin(email: string, password: string) {
  const res = await app.inject({ method: 'POST', url: '/auth/login', payload: { email, password } })
  return `Bearer ${JSON.parse(res.body).accessToken}`
}

const day = (n: number) => new Date(`2027-01-${String(n).padStart(2, '0')}T00:00:00.000Z`)

// The person follows ACME and Beta, only through Fiscal; Folha exists and is out of reach
async function setup() {
  const org = await createTestOrg((await createTestPlan()).id)
  const fiscal = await createTestDepartment(org.id, { name: 'Fiscal' })
  const folha = await createTestDepartment(org.id, { name: 'Folha' })
  const carla = await createTestUser(org.id, { role: 'ORG_ADMIN', name: 'Carla' })
  const acme = await createTestClient(org.id, { name: 'ACME' })
  const beta = await createTestClient(org.id, { name: 'Beta' })
  const other = await createTestClient(org.id, { name: 'Sem acesso' })
  await serveClientDepartment(acme.id, fiscal.id, carla.id)
  const { clientUser: ana, password } = await createTestClientUser(org.id, { name: 'Ana' })
  await grantClientAccess(ana.id, acme.id, fiscal.id)
  await grantClientAccess(ana.id, beta.id, fiscal.id)

  const mkBoard = async (clientId: string) => {
    const board = await createTestBoard(org.id, clientId)
    return { board, column: await createTestColumn(board.id) }
  }
  const a = await mkBoard(acme.id)
  const b = await mkBoard(beta.id)
  const mk = async (columnId: string, title: string, departmentId: string, data: object = {}) => {
    const t = await createTestTask(columnId, carla.id, { departmentId, title })
    return prisma.task.update({ where: { id: t.id }, data: { visibleToClient: true, ...data } })
  }
  return {
    org, fiscal, folha, carla, acme, beta, other, ana, a, b, mk,
    anaAuth: await clientLogin(ana.email, password),
    carlaAuth: await getAuthHeader(carla.email, 'Test@1234'),
  }
}
type Ctx = Awaited<ReturnType<typeof setup>>

const get = async (url: string, auth: string) => {
  const res = await app.inject({ method: 'GET', url, headers: { authorization: auth } })
  return { status: res.statusCode, body: JSON.parse(res.body) }
}
const comment = (c: Ctx, taskId: string, content: string, auth = c.carlaAuth, extra: object = {}) =>
  app.inject({ method: 'POST', url: `/tasks/${taskId}/comments`, headers: { authorization: auth }, payload: { content, ...extra } })

describe('GET /portal/home — lista do que fazer', () => {
  it('mixes guides, documents and approvals by due date, undated last, with where each one opens', async () => {
    const c = await setup()
    const early = await c.mk(c.a.column.id, 'Fechamento', c.fiscal.id, { dueDate: day(10) })
    const undated = await c.mk(c.a.column.id, 'Cadastro', c.fiscal.id, { dueDate: null })
    const hidden = await c.mk(c.a.column.id, 'Folha', c.folha.id, { dueDate: day(1) })
    const done = await c.mk(c.a.column.id, 'Encerrada', c.fiscal.id, { dueDate: day(1), status: 'DONE' })
    const refused = await prisma.taskDocumentRequirement.create({ data: { taskId: early.id, name: 'Notas', position: 0, status: 'REJECTED', rejectionReason: 'Foto cortada' } })
    await prisma.taskDocumentRequirement.create({ data: { taskId: early.id, name: 'Já enviado', position: 1, status: 'UPLOADED' } })
    const pending = await prisma.taskDocumentRequirement.create({ data: { taskId: undated.id, name: 'RG', position: 0 } })
    for (const t of [hidden, done]) await prisma.taskDocumentRequirement.create({ data: { taskId: t.id, name: 'Nunca aparece', position: 0 } })
    const guide = await insertProtocol({
      organizationId: c.org.id, clientId: c.acme.id, taskId: early.id, title: 'DAS', content: 'x',
      createdById: c.carla.id, requiresPayment: true, amount: '100.00', dueDate: day(5),
    })
    const file = await prisma.attachment.create({ data: { taskId: early.id, filename: 'resumo.pdf', storageKey: 'k/resumo.pdf', mimeType: 'application/pdf', size: 10, uploadedBy: c.carla.id } })
    const approval = await prisma.taskApproval.create({ data: { taskId: early.id, organizationId: c.org.id, title: 'Resumo', attachmentId: file.id, requestedById: c.carla.id } })

    const { body } = await get(`/portal/home?clientId=${c.acme.id}`, c.anaAuth)

    const taskLink = (id: string) => `/portal/board/${c.a.board.id}?task=${id}`
    expect(body.todo[0]).toEqual({ kind: 'guide', id: guide.id, title: 'DAS', taskTitle: 'Fechamento', dueDate: day(5).toISOString(), amount: '100', rejectionReason: null, link: `/portal/documents/${guide.id}` })
    expect(body.todo.slice(1, 3)).toEqual(expect.arrayContaining([
      { kind: 'document', id: refused.id, title: 'Notas', taskTitle: 'Fechamento', dueDate: day(10).toISOString(), amount: null, rejectionReason: 'Foto cortada', link: taskLink(early.id) },
      { kind: 'approval', id: approval.id, title: 'Resumo', taskTitle: 'Fechamento', dueDate: day(10).toISOString(), amount: null, rejectionReason: null, link: taskLink(early.id) },
    ]))
    expect(body.todo[3]).toMatchObject({ kind: 'document', id: pending.id, dueDate: null })
    expect(body.todo).toHaveLength(4)
    // The counters the current screens use agree with the list
    expect(body).toMatchObject({ documentsToSend: 2, documentsToSendInProcesses: 2, pendingApprovals: 1, unpaidGuides: { count: 1 } })
  })

  it('lists received documents not opened yet, without the guides that are already in the list', async () => {
    const c = await setup()
    const t = await c.mk(c.a.column.id, 'Contábil', c.fiscal.id)
    const base = { organizationId: c.org.id, clientId: c.acme.id, taskId: t.id, content: 'x', createdById: c.carla.id }
    const fresh = await insertProtocol({ ...base, title: 'Balancete' })
    const seen = await insertProtocol({ ...base, title: 'Recibo' })
    await prisma.protocol.update({ where: { id: seen.id }, data: { status: 'VIEWED' } })
    await insertProtocol({ ...base, title: 'DAS', requiresPayment: true, amount: '1.00' })

    const { body } = await get(`/portal/home?clientId=${c.acme.id}`, c.anaAuth)
    expect(body.newDocuments).toEqual([{ id: fresh.id, title: 'Balancete', createdAt: expect.any(String) }])
  })
})

describe('GET /portal/conversations', () => {
  it('joins tasks and requests, newest message first, with unread counts and never an internal note', async () => {
    const c = await setup()
    const t = await c.mk(c.a.column.id, 'Fechamento', c.fiscal.id)
    const silent = await c.mk(c.a.column.id, 'Sem conversa', c.fiscal.id)
    const onlyInternal = await c.mk(c.a.column.id, 'Só interna', c.fiscal.id)
    const outOfReach = await c.mk(c.a.column.id, 'Folha', c.folha.id)
    const invisible = await c.mk(c.a.column.id, 'Escondida', c.fiscal.id, { visibleToClient: false })
    const betaTask = await c.mk(c.b.column.id, 'Da Beta', c.fiscal.id)
    const request = await prisma.request.create({ data: { organizationId: c.org.id, clientId: c.acme.id, departmentId: c.fiscal.id, title: 'Certidão' } })

    await comment(c, t.id, 'Primeira')
    await comment(c, t.id, 'Segunda')
    await comment(c, t.id, 'Nota interna', c.carlaAuth, { isInternal: true })
    await comment(c, onlyInternal.id, 'Segredo', c.carlaAuth, { isInternal: true })
    for (const x of [outOfReach, invisible, betaTask]) await comment(c, x.id, 'Não é daqui')
    await app.inject({ method: 'POST', url: `/requests/${request.id}/comments`, headers: { authorization: c.carlaAuth }, payload: { content: 'Qual o motivo?' } })

    const { body } = await get(`/portal/conversations?clientId=${c.acme.id}`, c.anaAuth)
    expect(body.items).toEqual([
      { kind: 'request', id: request.id, title: 'Certidão', departmentName: 'Fiscal', competence: null, process: null, unread: 1, link: `/portal/requests?request=${request.id}`,
        lastMessage: { content: 'Qual o motivo?', authorName: 'Carla', fromClient: false, createdAt: expect.any(String) } },
      { kind: 'task', id: t.id, title: 'Fechamento', departmentName: 'Fiscal', competence: null, process: c.a.board.title, unread: 2, link: `/portal/board/${c.a.board.id}?task=${t.id}`,
        lastMessage: { content: 'Segunda', authorName: 'Carla', fromClient: false, createdAt: expect.any(String) } },
    ])
    expect(body.hasMore).toBe(false)
    expect(JSON.stringify(body)).not.toMatch(/interna|Segredo/)
    expect(body.items.map((i: { id: string }) => i.id)).not.toContain(silent.id)
  })

  it('includes an empty conversation when asked by id, only if the person may see it', async () => {
    const c = await setup()
    const t = await c.mk(c.a.column.id, 'Fechamento', c.fiscal.id)
    const outOfReach = await c.mk(c.a.column.id, 'Folha', c.folha.id)
    const url = (id: string) => `/portal/conversations?clientId=${c.acme.id}&taskId=${id}`
    expect((await get(url(t.id), c.anaAuth)).body.items).toMatchObject([{ id: t.id, lastMessage: null, unread: 0 }])
    expect((await get(url(outOfReach.id), c.anaAuth)).body.items).toEqual([])
  })

  it('a deleted message is not the last one; 404 for a company without access; staff is refused', async () => {
    const c = await setup()
    const t = await c.mk(c.a.column.id, 'Fechamento', c.fiscal.id)
    await comment(c, t.id, 'Fica')
    const gone = JSON.parse((await comment(c, t.id, 'Apagada')).body)
    expect((await app.inject({ method: 'DELETE', url: `/comments/${gone.id}`, headers: { authorization: c.carlaAuth } })).statusCode).toBeLessThan(300)
    const { body } = await get(`/portal/conversations?clientId=${c.acme.id}`, c.anaAuth)
    expect(body.items[0].lastMessage.content).toBe('Fica')
    expect((await get(`/portal/conversations?clientId=${c.other.id}`, c.anaAuth)).status).toBe(404)
    expect((await get(`/portal/conversations?clientId=${c.acme.id}`, c.carlaAuth)).status).toBe(403)
  })
})

describe('POST /notifications/read-by-request', () => {
  it('reads the messages of that request only, for that person', async () => {
    const c = await setup()
    const mkReq = (title: string) => prisma.request.create({ data: { organizationId: c.org.id, clientId: c.acme.id, departmentId: c.fiscal.id, title } })
    const [r1, r2] = [await mkReq('Um'), await mkReq('Dois')]
    for (const r of [r1, r2]) await app.inject({ method: 'POST', url: `/requests/${r.id}/comments`, headers: { authorization: c.carlaAuth }, payload: { content: 'Oi' } })
    const res = await app.inject({ method: 'POST', url: '/notifications/read-by-request', headers: { authorization: c.anaAuth }, payload: { requestId: r1.id } })
    expect(res.statusCode).toBe(200)
    const { body } = await get(`/portal/conversations?clientId=${c.acme.id}`, c.anaAuth)
    const unread = (id: string) => body.items.find((i: { id: string }) => i.id === id).unread
    expect([unread(r1.id), unread(r2.id)]).toEqual([0, 1])
  })
})

describe('GET /boards — cliente com mais de uma empresa', () => {
  it('filters by the chosen company, keeps listing all without it, and refuses one without access', async () => {
    const c = await setup()
    await c.mk(c.a.column.id, 'A', c.fiscal.id)
    await c.mk(c.b.column.id, 'B', c.fiscal.id)
    const ids = async (q: string) => (await get(`/boards${q}`, c.anaAuth)).body.map((b: { id: string }) => b.id).sort()
    expect(await ids(`?clientId=${c.acme.id}`)).toEqual([c.a.board.id])
    expect(await ids('')).toEqual([c.a.board.id, c.b.board.id].sort())
    expect((await get(`/boards?clientId=${c.other.id}`, c.anaAuth)).status).toBe(404)
  })
})

describe('GET /portal/protocols/:id — conversa da guia', () => {
  it('names the task whose conversation can be opened, or null when the client does not see it', async () => {
    const c = await setup()
    const mkGuide = async (visibleToClient: boolean) => {
      const t = await c.mk(c.a.column.id, 'Fechamento', c.fiscal.id, { visibleToClient })
      const p = await insertProtocol({ organizationId: c.org.id, clientId: c.acme.id, taskId: t.id, title: 'DAS', content: 'x', createdById: c.carla.id, requiresPayment: true, amount: '1.00' })
      return { t, p }
    }
    const [seen, unseen] = [await mkGuide(true), await mkGuide(false)]
    expect((await get(`/portal/protocols/${seen.p.id}`, c.anaAuth)).body.conversationTaskId).toBe(seen.t.id)
    expect((await get(`/portal/protocols/${unseen.p.id}`, c.anaAuth)).body.conversationTaskId).toBeNull()
  })
})
