import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { app } from '@/test/setup'
import { prisma } from '@/lib/prisma'
import { generateAccessToken } from '@/lib/jwt'
import * as b2 from '@/lib/b2'
import * as sse from '@/lib/sse'
import { noticeQueue, pushQueue } from '@/lib/queue'
import { resolveClientRecipients } from '@/modules/notifications/client-recipients'
import { clientUsersFor } from '@/modules/inbox/inbox.service'
import { addDocumentRequirement, deliverDocument, reviewDocumentRequirement, uploadForRequirement } from '@/modules/task-documents/task-documents.service'
import { createProtocol } from '@/modules/protocols/protocols.service'
import { replaceProtocolFile, updateProtocolPayment } from '@/modules/protocols/protocol-office-actions'
import { requestApproval } from '@/modules/approvals/approvals.service'
import { createComment } from '@/modules/comments/comments.service'
import { createRequestComment } from '@/modules/request-comments/request-comments.service'
import { approveRequest, markNeedsInfo, rejectRequest } from '@/modules/requests/requests.service'
import { createAttachment } from '@/modules/attachments/attachments.service'
import { createTask, updateTask } from '@/modules/tasks/tasks.service'
import {
  createTestPlan, createTestOrg, createTestUser, createTestDepartment, createTestClient, createTestBoard, createTestColumn, createTestTask,
  serveClientDepartment, createTestClientUser, grantClientAccess, createTestRequest,
} from '@/test/helpers'

// Deactivated = closed: nothing goes out to the client any more, and the office is told so instead of
// believing that the client got it
beforeEach(() => {
  vi.spyOn(noticeQueue, 'add').mockResolvedValue({} as never)
  vi.spyOn(pushQueue, 'add').mockResolvedValue({} as never)
  vi.spyOn(sse, 'publishBoardEvent').mockResolvedValue(undefined)
  vi.spyOn(sse, 'publishOrgEvent').mockResolvedValue(undefined)
  vi.spyOn(sse, 'publishInboxEvent').mockResolvedValue(undefined)
  vi.spyOn(b2, 'uploadFile').mockResolvedValue(undefined)
  vi.spyOn(b2, 'deleteFile').mockResolvedValue(undefined)
  vi.spyOn(b2, 'getSignedDownloadUrl').mockResolvedValue('https://files.example/x')
})
afterEach(() => { vi.restoreAllMocks() })

const PDF = { filename: 'a.pdf', mimeType: 'application/pdf', size: 3, buffer: Buffer.from('pdf') }
const REFUSED = { statusCode: 409, message: expect.stringContaining('Cliente desativado') as string }

async function setup() {
  const org = await createTestOrg((await createTestPlan()).id)
  const fiscal = await createTestDepartment(org.id, { name: 'Fiscal' })
  const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
  const actor = { id: admin.id, role: 'ORG_ADMIN' }
  const client = await createTestClient(org.id, { name: 'Padaria Central' })
  await serveClientDepartment(client.id, fiscal.id, admin.id)
  const { clientUser: ana } = await createTestClientUser(org.id, { name: 'Ana' })
  await grantClientAccess(ana.id, client.id, fiscal.id)
  const column = await createTestColumn((await createTestBoard(org.id, client.id)).id, { position: 0 })
  const task = await createTestTask(column.id, admin.id, { departmentId: fiscal.id, title: 'Fechamento' })
  const hidden = await createTestTask(column.id, admin.id, { departmentId: fiscal.id, title: 'Interna' })
  await prisma.task.update({ where: { id: hidden.id }, data: { visibleToClient: false } })
  const file = (key: string) => prisma.attachment.create({ data: { taskId: task.id, filename: `${key}.pdf`, mimeType: 'application/pdf', size: 1, storageKey: key, uploadedBy: admin.id } })
  const delivery = (taskId: string) => prisma.taskDeliverable.create({ data: { taskId, name: 'Recibo', position: 0 } })
  const [toDeliver, internal] = [await delivery(task.id), await delivery(hidden.id)]
  const uploaded = (name: string, attachmentId: string) => prisma.taskDocumentRequirement.create({ data: { taskId: task.id, name, position: 0, status: 'UPLOADED', attachmentId } })
  const [toRefuse, toAccept] = [await uploaded('Extrato', (await file('k1')).id), await uploaded('Notas', (await file('k2')).id)]
  const guide = await prisma.protocol.create({
    data: { organizationId: org.id, number: 'P-1', clientId: client.id, taskId: task.id, title: 'DAS', requiresPayment: true, amount: '10.00', dueDate: new Date('2027-01-20'), createdById: admin.id, attachmentId: (await file('k3')).id },
  })
  const request = await createTestRequest(org.id, client.id, { title: 'Certidão', departmentId: fiscal.id })
  const loose = await file('k4')
  const setActive = (isActive: boolean) => prisma.client.update({ where: { id: client.id }, data: { isActive } })
  const comment = { ...actor, organizationId: org.id }

  const sends: Record<string, () => Promise<unknown>> = {
    'deliver a document': () => deliverDocument(task.id, toDeliver.id, org.id, actor, PDF),
    'a protocol by hand': () => createProtocol(task.id, org.id, admin.id, { title: 'Recibo', attachmentId: loose.id }),
    'new amount of a guide': () => updateProtocolPayment(guide.id, org.id, actor, { amount: '12.00' }),
    'new file of a guide': () => replaceProtocolFile(guide.id, org.id, actor, PDF),
    'ask for a document': () => addDocumentRequirement(task.id, org.id, 'Contrato', admin.id),
    'put a file in a document asked': () => uploadForRequirement(task.id, toAccept.id, org.id, { id: admin.id, type: 'user' }, undefined, PDF),
    'refuse a document': () => reviewDocumentRequirement(task.id, toRefuse.id, org.id, admin.id, 'REJECTED', 'Ilegível'),
    'comment to the client': () => createComment(task.id, { content: 'Oi' }, comment),
    'comment in a request': () => createRequestComment(request.id, { content: 'Oi' }, comment),
    'show an internal task': () => updateTask(hidden.id, org.id, { visibleToClient: true }, { ...actor, type: 'user' }),
    'attach a file the client sees': () => createAttachment(task.id, org.id, actor, PDF),
    'a new task in an old process': () => createTask(column.id, org.id, { title: 'Nova', priority: 'MEDIUM', tags: [], departmentId: fiscal.id }, { id: admin.id, type: 'user' }),
    'ask for approval': () => requestApproval(task.id, org.id, actor, { title: 'Prévia' }, PDF),
    'ask for more information': () => markNeedsInfo(request.id, org.id, admin.id, 'Qual banco?'),
  }
  return { org, admin, actor, client, ana, fiscal, task, hidden, internal, toAccept, request, guide, setActive, sends, comment }
}
const inDatabase = async () => JSON.stringify(await Promise.all([
  prisma.attachment.count(), prisma.protocol.findMany({ orderBy: { id: 'asc' } }), prisma.taskDeliverable.findMany({ orderBy: { id: 'asc' } }),
  prisma.taskDocumentRequirement.findMany({ orderBy: { id: 'asc' } }), prisma.comment.count(), prisma.requestComment.count(), prisma.taskApproval.count(),
  prisma.request.findMany(), prisma.taskHistory.count(), prisma.pendingNotice.count(), prisma.inAppNotification.count(), prisma.task.findMany({ orderBy: { id: 'asc' } }),
]))

describe('cliente desativado: nada mais sai', () => {
  it('no channel finds anyone to tell; with the client active, it does', async () => {
    const c = await setup()
    expect(await clientUsersFor(c.client.id, c.fiscal.id)).toEqual([c.ana.id])
    expect(await resolveClientRecipients(c.client.id, c.fiscal.id)).toHaveLength(1)
    await c.setActive(false)
    expect(await clientUsersFor(c.client.id, c.fiscal.id)).toEqual([])
    expect(await resolveClientRecipients(c.client.id, c.fiscal.id)).toEqual([])
  })

  it('whatever would send or ask something is refused and leaves nothing behind; the same calls work with the client active', async () => {
    const c = await setup()
    await c.setActive(false)
    const before = await inDatabase()
    for (const [name, send] of Object.entries(c.sends)) await expect(send(), name).rejects.toMatchObject(REFUSED)
    expect(await inDatabase()).toBe(before)
    expect(b2.uploadFile).not.toHaveBeenCalled()

    await c.setActive(true)
    for (const [name, send] of Object.entries(c.sends)) await expect(send(), name).resolves.toBeDefined()
  })

  it('a request is not turned into new work, but can be closed', async () => {
    const c = await setup()
    await c.setActive(false)
    await expect(approveRequest(c.request.id, c.org.id, c.admin.id, 'ORG_ADMIN', { mode: 'NEW_BOARD' })).rejects.toMatchObject(REFUSED)
    await rejectRequest(c.request.id, c.org.id, c.admin.id, { reason: 'Atendimento encerrado' })
    expect((await prisma.request.findUniqueOrThrow({ where: { id: c.request.id } })).status).toBe('REJECTED')
    expect(await prisma.inAppNotification.count({ where: { recipientClientUserId: c.ana.id } })).toBe(0)
  })

  it('the office still closes what was open: internal work, internal note, accepted document, task done', async () => {
    const c = await setup()
    await c.setActive(false)
    await deliverDocument(c.hidden.id, c.internal.id, c.org.id, c.actor, PDF)
    await createComment(c.task.id, { content: 'Encerrado', isInternal: true }, c.comment)
    await reviewDocumentRequirement(c.task.id, c.toAccept.id, c.org.id, c.admin.id, 'APPROVED', undefined)
    await updateTask(c.task.id, c.org.id, { status: 'DONE' }, { ...c.actor, type: 'user' })
    expect((await prisma.task.findUniqueOrThrow({ where: { id: c.task.id } })).status).toBe('DONE')
    expect(await prisma.inAppNotification.count({ where: { recipientClientUserId: c.ana.id } })).toBe(0)
  })
})

describe('antes de desativar', () => {
  const get = (c: Awaited<ReturnType<typeof setup>>, url: string, user: { id: string; role: string; org: string } = { ...c.actor, org: c.org.id }) =>
    app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${generateAccessToken({ sub: user.id, role: user.role as 'ORG_ADMIN', organizationId: user.org })}` } })

  it('tells what is still open: tasks, unpaid guides and requests', async () => {
    const c = await setup()
    const paid = { organizationId: c.org.id, clientId: c.client.id, taskId: c.task.id, title: 'x', requiresPayment: true, createdById: c.admin.id }
    await prisma.protocol.create({ data: { ...paid, number: 'P-2', paidAt: new Date() } })
    await prisma.protocol.create({ data: { ...paid, number: 'P-3', cancelledAt: new Date() } })
    const answer = await get(c, `/clients/${c.client.id}/open-items`)
    expect(answer.statusCode).toBe(200)
    expect(answer.json()).toEqual({ tasks: 2, unpaidGuides: 1, requests: 1 })
  })

  it('only for who may deactivate, and only of the same office', async () => {
    const c = await setup()
    const member = await createTestUser(c.org.id, { role: 'ORG_MEMBER' })
    expect((await get(c, `/clients/${c.client.id}/open-items`, { id: member.id, role: 'ORG_MEMBER', org: c.org.id })).statusCode).toBe(403)
    const other = await createTestOrg((await createTestPlan()).id)
    const stranger = await createTestUser(other.id, { role: 'ORG_ADMIN' })
    expect((await get(c, `/clients/${c.client.id}/open-items`, { id: stranger.id, role: 'ORG_ADMIN', org: other.id })).statusCode).toBe(404)
  })

  it('the task tells the office that the client is deactivated', async () => {
    const c = await setup()
    expect((await get(c, `/tasks/${c.task.id}/actions`)).json()).toMatchObject({ clientDeactivated: false })
    await c.setActive(false)
    expect((await get(c, `/tasks/${c.task.id}/actions`)).json()).toMatchObject({ clientDeactivated: true })
  })
})
