import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { app } from '@/test/setup'
import { prisma } from '@/lib/prisma'
import { generateAccessToken } from '@/lib/jwt'
import * as b2 from '@/lib/b2'
import * as sse from '@/lib/sse'
import { noticeQueue } from '@/lib/queue'
import {
  createTestPlan, createTestOrg, createTestUser, createTestDepartment, createTestClient, createTestBoard, createTestColumn, createTestTask,
  serveClientDepartment, createTestClientUser, grantClientAccess, createTestRequest,
} from '@/test/helpers'

// The office deactivated the company: who had access keeps reading its history and changes nothing in it
beforeEach(() => {
  vi.spyOn(noticeQueue, 'add').mockResolvedValue({} as never)
  vi.spyOn(sse, 'publishBoardEvent').mockResolvedValue(undefined)
  vi.spyOn(sse, 'publishOrgEvent').mockResolvedValue(undefined)
  vi.spyOn(sse, 'publishInboxEvent').mockResolvedValue(undefined)
  vi.spyOn(b2, 'uploadFile').mockResolvedValue(undefined)
  vi.spyOn(b2, 'deleteFile').mockResolvedValue(undefined)
  vi.spyOn(b2, 'getSignedDownloadUrl').mockResolvedValue('https://files.example/x')
})
afterEach(() => { vi.restoreAllMocks() })

const BOUNDARY = 'closed-company'
const FILE = {
  headers: { 'content-type': `multipart/form-data; boundary=${BOUNDARY}` },
  payload: `--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="a.pdf"\r\nContent-Type: application/pdf\r\n\r\n%PDF-1.4 x\r\n--${BOUNDARY}--\r\n`,
}

async function setup() {
  const org = await createTestOrg((await createTestPlan()).id)
  const fiscal = await createTestDepartment(org.id, { name: 'Fiscal' })
  const folha = await createTestDepartment(org.id, { name: 'Folha' })
  const admin = await createTestUser(org.id, { role: 'ORG_ADMIN', name: 'Carla' })
  const client = await createTestClient(org.id, { name: 'Padaria Central' })
  for (const d of [fiscal, folha]) await serveClientDepartment(client.id, d.id, admin.id)
  await prisma.clientUserAccess.deleteMany({ where: { clientId: client.id } })
  const { clientUser: ana } = await createTestClientUser(org.id, { name: 'Ana' })
  await grantClientAccess(ana.id, client.id, fiscal.id)

  const board = await createTestBoard(org.id, client.id)
  const column = await createTestColumn(board.id, { position: 0 })
  const recurring = await createTestBoard(org.id, client.id)
  await prisma.board.update({ where: { id: recurring.id }, data: { type: 'RECURRING_SYSTEM' } })
  const monthly = await createTestColumn(recurring.id, { position: 0 })
  const mk = (title: string, departmentId = fiscal.id, columnId = monthly.id) =>
    createTestTask(columnId, admin.id, { departmentId, title }).then((t) => prisma.task.update({ where: { id: t.id }, data: { competence: columnId === monthly.id ? new Date('2026-12-01') : null } }))
  const task = await mk('Fechamento')
  const second = await mk('Folha do mês')
  const ofProcess = await mk('Contrato social', fiscal.id, column.id)
  const hiddenFrom = await mk('Só da Folha', folha.id)

  const sent = await prisma.attachment.create({ data: { taskId: task.id, filename: 'extrato.pdf', mimeType: 'application/pdf', size: 1, storageKey: 'k1', uploadedByClient: client.id, uploadedByClientUserId: ana.id } })
  const loose = await prisma.attachment.create({ data: { taskId: task.id, filename: 'solto.pdf', mimeType: 'application/pdf', size: 1, storageKey: 'k2', uploadedByClient: client.id, uploadedByClientUserId: ana.id } })
  const requirement = (name: string, over: object = {}) => prisma.taskDocumentRequirement.create({ data: { taskId: task.id, name, position: 0, ...over } })
  const asked = await requirement('Extrato')
  const askedToo = await requirement('Contratos')
  const uploaded = await requirement('Notas', { status: 'UPLOADED', attachmentId: sent.id })
  const nothing = await requirement('Recibos', { status: 'NOT_APPLICABLE' })
  const approval = async (taskId: string, title: string) => {
    const file = await prisma.attachment.create({ data: { taskId, filename: 'p.pdf', mimeType: 'application/pdf', size: 1, storageKey: title, uploadedBy: admin.id } })
    return prisma.taskApproval.create({ data: { taskId, organizationId: org.id, title, attachmentId: file.id, requestedById: admin.id } })
  }
  const [toApprove, toChange] = [await approval(task.id, 'Prévia'), await approval(second.id, 'Balancete')]
  const protocol = (number: string, taskId: string, over: object = {}) => prisma.protocol.create({
    data: { organizationId: org.id, number, clientId: client.id, taskId, title: `Guia ${number}`, requiresPayment: true, amount: '10.00', dueDate: new Date('2026-12-20'), createdById: admin.id, attachmentId: sent.id, ...over },
  })
  const [unpaid, paid, notMine] = [await protocol('P-1', task.id), await protocol('P-2', second.id, { attachmentId: null, paidAt: new Date(), paidAmount: '10.00' }), await protocol('P-3', hiddenFrom.id, { attachmentId: null })]
  const request = await createTestRequest(org.id, client.id, { title: 'Certidão', departmentId: fiscal.id })
  await prisma.taskHistory.create({ data: { taskId: task.id, action: 'created', actorType: 'user', actorId: admin.id, actorName: 'Carla' } })
  const comment = await prisma.comment.create({ data: { taskId: task.id, content: 'Olá', authorType: 'CLIENT', clientId: client.id } })
  const requestComment = await prisma.requestComment.create({ data: { requestId: request.id, content: 'Olá', authorType: 'CLIENT', clientId: client.id } })

  const headers = { authorization: `Bearer ${generateAccessToken({ sub: ana.id, role: 'CLIENT', organizationId: org.id })}` }
  const call = (method: string, url: string, extra: { headers?: object; payload?: unknown } = {}) =>
    app.inject({ method: method as 'GET', url, headers: { ...headers, ...extra.headers }, payload: extra.payload as string | object | undefined })
  const get = async (url: string) => { const r = await call('GET', url); return { status: r.statusCode, body: r.body ? r.json() : null } }
  const setActive = (isActive: boolean) => prisma.client.update({ where: { id: client.id }, data: { isActive } })

  // Every route open to the client that writes, by the name it has in the catalog. In an order each one can work in
  const documents = `/portal/tasks/${task.id}/documents/requests`
  const writes: Record<string, [string, { headers?: object; payload?: unknown }?]> = {
    'POST /tasks/:id/attachments': [`/tasks/${task.id}/attachments`, FILE],
    'DELETE /tasks/:id/attachments/:attachmentId': [`/tasks/${task.id}/attachments/${loose.id}`],
    'POST /tasks/:taskId/comments': [`/tasks/${task.id}/comments`, { payload: { content: 'Oi' } }],
    'DELETE /comments/:id': [`/comments/${comment.id}`],
    'POST /requests/:requestId/comments': [`/requests/${request.id}/comments`, { payload: { content: 'Oi' } }],
    'DELETE /request-comments/:id': [`/request-comments/${requestComment.id}`],
    'POST /portal/tasks/:taskId/documents/requests/:reqId/upload': [`${documents}/${asked.id}/upload`, FILE],
    'POST /portal/tasks/:taskId/documents/requests/:reqId/not-applicable': [`${documents}/${askedToo.id}/not-applicable`],
    'DELETE /portal/tasks/:taskId/documents/requests/:reqId/not-applicable': [`${documents}/${nothing.id}/not-applicable`],
    'DELETE /portal/tasks/:taskId/documents/requests/:reqId/file': [`${documents}/${uploaded.id}/file`],
    'POST /portal/requests': ['/portal/requests', { payload: { clientId: client.id, title: 'Certidão', departmentId: fiscal.id } }],
    'POST /portal/requests/:id/attachments': [`/portal/requests/${request.id}/attachments`, FILE],
    'PATCH /portal/requests/:id/cancel': [`/portal/requests/${request.id}/cancel`],
    'POST /portal/protocols/:id/pay': [`/portal/protocols/${unpaid.id}/pay`, { payload: { amount: '10.00' } }],
    'DELETE /portal/protocols/:id/pay': [`/portal/protocols/${paid.id}/pay`],
    'POST /portal/approvals/:id/approve': [`/portal/approvals/${toApprove.id}/approve`, { payload: {} }],
    'POST /portal/approvals/:id/request-changes': [`/portal/approvals/${toChange.id}/request-changes`, { payload: { note: 'Corrigir' } }],
  }
  const reads: Record<string, string> = {
    'GET /boards': `/boards?clientId=${client.id}`,
    'GET /boards/:id': `/boards/${board.id}`,
    'GET /tasks/:id/attachments': `/tasks/${task.id}/attachments`,
    'GET /tasks/:taskId/comments': `/tasks/${task.id}/comments`,
    'GET /requests/:requestId/comments': `/requests/${request.id}/comments`,
    'GET /portal/clients': '/portal/clients',
    'GET /portal/office': '/portal/office',
    'GET /portal/tasks/:taskId/history': `/portal/tasks/${task.id}/history`,
    'GET /portal/tasks/:taskId/documents': `/portal/tasks/${task.id}/documents`,
    'GET /portal/departments': `/portal/departments?clientId=${client.id}`,
    'GET /portal/requests': `/portal/requests?clientId=${client.id}`,
    'GET /portal/requests/:id': `/portal/requests/${request.id}`,
    'GET /portal/home': `/portal/home?clientId=${client.id}`,
    'GET /portal/conversations': `/portal/conversations?clientId=${client.id}`,
    'GET /portal/document-requests': `/portal/document-requests?clientId=${client.id}&competence=2026-12`,
    'GET /portal/document-requests/months': `/portal/document-requests/months?clientId=${client.id}`,
    'GET /portal/protocols': `/portal/protocols?clientId=${client.id}`,
    'GET /portal/protocols/:id': `/portal/protocols/${unpaid.id}`,
    'GET /portal/protocols/:id/download': `/portal/protocols/${unpaid.id}/download`,
  }
  return { org, client, ana, fiscal, board, task, ofProcess, hiddenFrom, unpaid, notMine, call, get, setActive, writes, reads }
}

// What the person does about themselves, whatever the company: the account, the bell, the ticket of the live updates
const ABOUT_THE_PERSON = /^(GET|POST|PATCH|PUT|DELETE) \/(auth|notifications|stream|users\/me)(\/|$)/
// Asks for something new: only for a company in use
const ONLY_WITH_ACTIVE = ['GET /portal/services']

async function snapshot(clientId: string) {
  const [requirements, comments, requestComments, requests, approvals, protocols, attachments, history, requestFiles] = await Promise.all([
    prisma.taskDocumentRequirement.findMany({ orderBy: { id: 'asc' } }), prisma.comment.findMany({ orderBy: { id: 'asc' } }),
    prisma.requestComment.findMany({ orderBy: { id: 'asc' } }), prisma.request.findMany({ where: { clientId }, orderBy: { id: 'asc' } }),
    prisma.taskApproval.findMany({ orderBy: { id: 'asc' } }), prisma.protocol.findMany({ where: { clientId }, orderBy: { id: 'asc' } }),
    prisma.attachment.findMany({ orderBy: { id: 'asc' } }), prisma.taskHistory.count(), prisma.requestAttachment.count(),
  ])
  return JSON.stringify({ requirements, comments, requestComments, requests, approvals, protocols, attachments, history, requestFiles })
}

describe('empresa desativada: histórico só para consulta', () => {
  it('every route open to the client is known here: a new one has to say whether it reads or writes', async () => {
    const c = await setup()
    const doc = app.swagger() as unknown as { paths: Record<string, Record<string, { security?: unknown[] }>> }
    const open: string[] = []
    for (const [path, operations] of Object.entries(doc.paths)) {
      for (const [method, { security }] of Object.entries(operations)) {
        const key = `${method.toUpperCase()} ${path.replace(/\{(\w+)\}/g, ':$1')}`
        // Without the bearer token: public, webhooks and the streams (tested apart)
        if (!JSON.stringify(security ?? []).includes('bearerAuth') || ABOUT_THE_PERSON.test(key)) continue
        const answer = await c.call(method.toUpperCase(), path.replace(/\{\w+\}/g, 'cnone0000000000000000000'))
        if (answer.statusCode !== 403) open.push(key)
      }
    }
    expect(open.sort()).toEqual([...Object.keys(c.writes), ...Object.keys(c.reads), ...ONLY_WITH_ACTIVE].sort())
  })

  it('refuses every route that writes, and nothing changes; the same calls work with the company active', async () => {
    const c = await setup()
    await c.setActive(false)
    const before = await snapshot(c.client.id)
    vi.mocked(noticeQueue.add).mockClear() // the request of the setup, made with the company active
    for (const [name, [url, extra]] of Object.entries(c.writes)) {
      expect((await c.call(name.split(' ')[0], url, extra)).statusCode, name).toBe(404)
    }
    expect(await snapshot(c.client.id)).toBe(before)
    expect(b2.uploadFile).not.toHaveBeenCalled()
    expect(b2.deleteFile).not.toHaveBeenCalled()
    expect(noticeQueue.add).not.toHaveBeenCalled()

    // The refusal is about the company, not about a wrong call
    await c.setActive(true)
    for (const [name, [url, extra]] of Object.entries(c.writes)) {
      const answer = await c.call(name.split(' ')[0], url, extra)
      expect(answer.statusCode, `${name}: ${answer.body}`).toBeLessThan(300)
    }
  })

  it('answers every route that reads', async () => {
    const c = await setup()
    await c.setActive(false)
    for (const [name, url] of Object.entries(c.reads)) {
      const { status, body } = await c.get(url)
      expect(status, name).toBe(200)
      // Everything has something in it: an empty list would be the history hidden, not shown
      const list = Array.isArray(body) ? body : body.items ?? body.tasks
      if (list) expect(list, name).not.toHaveLength(0)
    }
    for (const route of ONLY_WITH_ACTIVE) expect((await c.get(`${route.split(' ')[1]}?clientId=${c.client.id}`)).status).toBe(404)
  })

  it('shows the history, and asks for nothing', async () => {
    const c = await setup()
    await c.setActive(false)
    const { body: home } = await c.get(c.reads['GET /portal/home'])
    expect(home).toMatchObject({ todo: [], dueThisWeek: [], documentsToSend: 0, documentsToSendInProcesses: 0, pendingApprovals: 0, pendingApprovalLink: null, unpaidGuides: { count: 0, overdueCount: 0 } })
    // Unpaid ones too: they are not in the list of what to do any more
    expect((home.newDocuments as { title: string }[]).map((d) => d.title)).toContain('Guia P-1')
    const { body: months } = await c.get(c.reads['GET /portal/document-requests/months'])
    expect(months).toEqual([{ competence: '2026-12', pending: 0, total: 4 }])
    const { body: month } = await c.get(c.reads['GET /portal/document-requests'])
    const requests = (month.tasks as { requests: { clientCanChange: boolean }[] }[]).flatMap((t) => t.requests)
    expect(requests).toHaveLength(4)
    expect(requests.some((r) => r.clientCanChange)).toBe(false)
    const { body: documents } = await c.get(c.reads['GET /portal/tasks/:taskId/documents'])
    expect((documents.requirements as { clientCanChange: boolean }[]).some((r) => r.clientCanChange)).toBe(false)
    const { body: protocols } = await c.get(c.reads['GET /portal/protocols'])
    expect((protocols as { title: string }[]).map((p) => p.title).sort()).toEqual(['Guia P-1', 'Guia P-2'])
  })

  it('opening a document is still recorded: it proves the client received it', async () => {
    const c = await setup()
    await c.setActive(false)
    await c.get(c.reads['GET /portal/protocols/:id'])
    await c.get(c.reads['GET /portal/protocols/:id/download'])
    const events = await prisma.protocolEvent.findMany({ where: { protocolId: c.unpaid.id } })
    expect(events.map((e) => e.type).sort()).toEqual(['DOWNLOADED', 'VIEWED'])
  })

  it('keeps the limits it had: only the departments of the person, only what the client sees, only their companies', async () => {
    const c = await setup()
    const other = await createTestClient(c.org.id, { name: 'Mercado Sol' })
    await prisma.client.update({ where: { id: other.id }, data: { isActive: false } })
    await c.setActive(false)
    expect((await c.get(`/portal/tasks/${c.hiddenFrom.id}/history`)).status).toBe(404)
    expect((await c.get(`/portal/protocols/${c.notMine.id}`)).status).toBe(404)
    await prisma.task.update({ where: { id: c.task.id }, data: { visibleToClient: false } })
    expect((await c.get(`/tasks/${c.task.id}/comments`)).status).toBe(404)
    expect((await c.get(`/portal/home?clientId=${other.id}`)).status).toBe(404)
  })

  it('says which companies are closed, the ones in use first', async () => {
    const c = await setup()
    const other = await createTestClient(c.org.id, { name: 'Zeta' })
    await grantClientAccess(c.ana.id, other.id, c.fiscal.id)
    await c.setActive(false)
    expect((await c.get('/portal/clients')).body).toEqual([{ id: other.id, name: 'Zeta', closed: false }, { id: c.client.id, name: 'Padaria Central', closed: true }])
  })

  it('a deactivated person reads nothing, even with a token still valid', async () => {
    const c = await setup()
    await c.setActive(false)
    await prisma.clientUser.update({ where: { id: c.ana.id }, data: { isActive: false } })
    expect((await c.get('/portal/clients')).body).toEqual([])
    for (const name of ['GET /portal/home', 'GET /portal/protocols/:id', 'GET /boards/:id', 'GET /tasks/:taskId/comments']) expect((await c.get(c.reads[name])).status, name).toBe(404)
  })

  it('follows a process in real time, as before', async () => {
    const c = await setup()
    await c.setActive(false)
    const attached = vi.spyOn(sse, 'attachSSESubscriber').mockImplementation((_req, reply) => { void reply.code(204).send() })
    const { ticket } = (await c.call('POST', '/stream/ticket')).json() as { ticket: string }
    expect((await c.get(`/boards/${c.board.id}/stream?ticket=${ticket}`)).status).toBe(204)
    expect(attached).toHaveBeenCalledOnce()
  })

  it('the office takes the access away: the history closes too', async () => {
    const c = await setup()
    await c.setActive(false)
    await prisma.clientUserAccess.deleteMany({ where: { clientUserId: c.ana.id } })
    expect((await c.get(c.reads['GET /portal/home'])).status).toBe(404)
  })
})
