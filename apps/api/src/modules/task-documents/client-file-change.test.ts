import { describe, it, expect, vi, beforeEach } from 'vitest'
import { app } from '@/test/setup'
import * as queue from '@/lib/queue'
import * as b2Module from '@/lib/b2'
import { prisma } from '@/lib/prisma'
import { addDocumentRequirement, uploadForRequirement, reviewDocumentRequirement, recalculateTaskStatus } from './task-documents.service'
import { assumeTask } from '@/modules/tasks/task-assume.service'
import {
  createTestPlan, createTestOrg, createTestUser, createTestClient, createTestDepartment,
  createTestColumn, createTestTask, createTestClientUser, grantClientAccess, getAuthHeader, createTestRecurringAssignment,
} from '@/test/helpers'
import { createTemplate } from '@/modules/recurring-templates/recurring-templates.service'
import { generatedTask } from '@/test/recurring'

const LOCKED = 'O escritório já está conferindo. Para trocar o arquivo, fale na conversa.'

let enqueued: { event: string }[] = []
beforeEach(() => {
  vi.restoreAllMocks()
  enqueued = []
  vi.spyOn(b2Module, 'uploadFile').mockResolvedValue(undefined)
  vi.spyOn(b2Module, 'deleteFile').mockResolvedValue(undefined)
  vi.spyOn(b2Module, 'getSignedDownloadUrl').mockResolvedValue('https://signed-url')
  vi.spyOn(queue, 'enqueueNotification').mockImplementation(async (job: { event: string }) => { enqueued.push(job) })
})

// A recurring task (lives in the client's system board, shows in "Enviar documentos"), visible to the
// client, asking for one document; one portal user with access and a staff member responsible for it
async function setup() {
  const org = await createTestOrg((await createTestPlan()).id)
  const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
  const colleague = await createTestUser(org.id, { role: 'ORG_ADMIN' })
  const dept = await createTestDepartment(org.id, { name: 'Fiscal' })
  const client = await createTestClient(org.id)
  const tpl = await createTemplate(org.id, {
    departmentId: dept.id, title: 'ICMS', periodicity: 'MONTHLY', priority: 'MEDIUM', competenceMonthOffset: 0, dueDayOfPeriod: 20,
    dueMonthAnchor: 1, dueBusinessDayRoll: 'NONE', targetOffsetDays: 0, targetBusinessDayRoll: 'NONE', generationMonthOffset: 1,
    generationDayOfPeriod: 5, autoCompleteOnAllActivitiesDone: false, notifyViaWhatsapp: false, notifyViaEmail: false,
    visibleToClient: true, isActive: true, documentDeliveries: [], documentRequests: [{ name: 'XML DE ENTRADAS' }],
  })
  const a = await createTestRecurringAssignment(tpl.id, org.id, { clientId: client.id })
  const { taskId } = await generatedTask(tpl.id, a.id, '2026-11-01T00:00:00.000Z')
  await prisma.task.update({ where: { id: taskId! }, data: { assigneeId: admin.id } })
  const task = await prisma.task.findUniqueOrThrow({ where: { id: taskId! }, include: { documentRequirements: true } })
  const requirement = task.documentRequirements[0]
  const { clientUser, password } = await createTestClientUser(org.id)
  await grantClientAccess(clientUser.id, client.id, dept.id)
  const portal = `Bearer ${JSON.parse((await app.inject({ method: 'POST', url: '/auth/login', payload: { email: clientUser.email, password } })).body).accessToken}`
  const file = (name: string) => ({ filename: name, mimeType: 'application/pdf', size: 2048, buffer: Buffer.from('x') })
  const send = (name: string) => uploadForRequirement(task.id, requirement.id, org.id, { id: clientUser.id, type: 'client' }, clientUser.id, file(name))
  const remove = () => app.inject({ method: 'DELETE', url: `/portal/tasks/${task.id}/documents/requests/${requirement.id}/file`, headers: { authorization: portal } })
  const req = () => prisma.taskDocumentRequirement.findUniqueOrThrow({ where: { id: requirement.id } })
  return { org, admin, colleague, dept, client, task, requirement, clientUser, portal, send, remove, req }
}

describe('cliente envia', () => {
  it('the answer says nothing of where the file is kept nor of who sent it', async () => {
    const c = await setup()
    const { attachment } = await c.send('extrato.pdf')
    expect(Object.keys(attachment ?? {}).sort()).toEqual(['createdAt', 'filename', 'id', 'mimeType', 'reviewStatus', 'size'])
  })
})

describe('o escritório encerra a tarefa durante o envio', () => {
  it.each(['DONE', 'DISREGARDED'] as const)('%s: the late file is refused and the task stays closed', async (status) => {
    const c = await setup()
    await prisma.taskDocumentRequirement.create({ data: { taskId: c.task.id, name: 'Outro pendente', position: 9 } })
    vi.mocked(b2Module.uploadFile).mockImplementationOnce(async () => {
      await prisma.task.update({ where: { id: c.task.id }, data: { status } })
    })
    await expect(c.send('tarde.pdf')).rejects.toMatchObject({ statusCode: 409, message: 'A tarefa já foi encerrada pelo escritório' })
    expect(await c.req()).toMatchObject({ status: 'PENDING', attachmentId: null })
    expect((await prisma.task.findUniqueOrThrow({ where: { id: c.task.id } })).status).toBe(status)
    expect(await prisma.attachment.count({ where: { taskId: c.task.id } })).toBe(0)
  })

  it('what the client does never takes a task out of done, even closed right after the write', async () => {
    const c = await setup()
    await prisma.task.update({ where: { id: c.task.id }, data: { status: 'DONE' } })
    await recalculateTaskStatus(c.task.id, { silentToClient: true })
    expect((await prisma.task.findUniqueOrThrow({ where: { id: c.task.id } })).status).toBe('DONE')
  })
})

it('who reviewed at the office is not told to the client', async () => {
  const c = await setup()
  await c.send('v1.pdf')
  await reviewDocumentRequirement(c.task.id, c.requirement.id, c.org.id, c.admin.id, 'REJECTED', 'Ilegível')
  const list = await app.inject({ method: 'GET', url: `/portal/tasks/${c.task.id}/documents`, headers: { authorization: c.portal } })
  expect(list.statusCode).toBe(200)
  expect(list.body).toContain('Ilegível')
  expect(list.body).not.toContain(c.admin.id)
  expect(JSON.stringify(await c.send('v2.pdf'))).not.toContain(c.admin.id)
  const na = `/portal/tasks/${c.task.id}/documents/requests/${c.requirement.id}`
  const removed = await c.remove()
  expect(removed.statusCode).toBe(200)
  expect(removed.body).not.toContain(c.admin.id)
  const nothing = await app.inject({ method: 'POST', url: `${na}/not-applicable`, headers: { authorization: c.portal } })
  expect(nothing.statusCode).toBe(200)
  expect(Object.keys(nothing.json())).not.toContain('reviewedById')
})

describe('cliente remove o arquivo enviado', () => {
  it('goes back to pending, keeps the file as removed, records it and tells the team (but not the client)', async () => {
    const c = await setup()
    await c.send('errado.pdf')
    const sent = await c.req()
    await prisma.task.update({ where: { id: c.task.id }, data: { status: 'OPEN' } })
    enqueued = []

    const res = await c.remove()
    expect(res.statusCode).toBe(200)
    expect(await c.req()).toMatchObject({ status: 'PENDING', attachmentId: null })
    expect((await prisma.attachment.findUniqueOrThrow({ where: { id: sent.attachmentId! } })).reviewStatus).toBe('REMOVED_BY_CLIENT')
    const history = await prisma.taskHistory.findFirst({ where: { taskId: c.task.id, action: 'document_removed' } })
    expect(history).toMatchObject({ fromValue: 'XML DE ENTRADAS', toValue: 'errado.pdf', actorType: 'client' })
    expect((await prisma.task.findUniqueOrThrow({ where: { id: c.task.id } })).status).toBe('BLOCKED')
    const inbox = await prisma.inAppNotification.findMany({ where: { recipientUserId: c.admin.id, taskId: c.task.id } })
    expect(inbox.map((n) => n.title)).toContain(`${c.client.name} removeu o arquivo de "XML DE ENTRADAS"`)
    expect(enqueued.map((j) => j.event)).not.toContain('TASK_BLOCKED')
  })

  it('shows in the client portal history', async () => {
    const c = await setup()
    await c.send('errado.pdf')
    await c.remove()
    const res = await app.inject({ method: 'GET', url: `/portal/tasks/${c.task.id}/history`, headers: { authorization: c.portal } })
    expect(res.statusCode).toBe(200)
    expect(JSON.stringify(res.json())).toContain('document_removed')
  })

  it('nothing to remove when no file was sent, and an approved file stays', async () => {
    const c = await setup()
    const empty = await c.remove()
    expect(empty.statusCode).toBe(409)
    expect(empty.json().message).toBe('Não há arquivo enviado para remover')
    await c.send('certo.pdf')
    await reviewDocumentRequirement(c.task.id, c.requirement.id, c.org.id, c.admin.id, 'APPROVED', undefined)
    const approved = await c.remove()
    expect(approved.statusCode).toBe(409)
    expect(approved.json().message).toBe(LOCKED)
  })

  it('another client of the office cannot remove it', async () => {
    const c = await setup()
    await c.send('arquivo.pdf')
    const other = await createTestClient(c.org.id)
    const { clientUser, password } = await createTestClientUser(c.org.id)
    await grantClientAccess(clientUser.id, other.id, c.dept.id)
    const auth = `Bearer ${JSON.parse((await app.inject({ method: 'POST', url: '/auth/login', payload: { email: clientUser.email, password } })).body).accessToken}`
    const res = await app.inject({ method: 'DELETE', url: `/portal/tasks/${c.task.id}/documents/requests/${c.requirement.id}/file`, headers: { authorization: auth } })
    expect(res.statusCode).toBe(404)
  })
})

describe('trava: o escritório começou a conferir', () => {
  it('while under review the client can replace the file; the previous one is kept as replaced', async () => {
    const c = await setup()
    await c.send('v1.pdf')
    const first = (await c.req()).attachmentId!
    await c.send('v2.pdf')
    expect((await prisma.attachment.findUniqueOrThrow({ where: { id: first } })).reviewStatus).toBe('REPLACED')
  })

  it('task started: no replacing nor removing', async () => {
    const c = await setup()
    await c.send('v1.pdf')
    await prisma.task.update({ where: { id: c.task.id }, data: { status: 'STARTED' } })
    const res = await c.remove()
    expect(res.statusCode).toBe(409)
    expect(res.json().message).toBe(LOCKED)
    await expect(c.send('v2.pdf')).rejects.toMatchObject({ statusCode: 409, message: LOCKED })
  })

  it('task taken by someone else (assumed): locked too', async () => {
    const c = await setup()
    await c.send('v1.pdf')
    await assumeTask(c.task.id, c.org.id, { id: c.colleague.id, role: 'ORG_ADMIN' }, c.admin.id)
    expect((await c.remove()).statusCode).toBe(409)
  })

  it('a started task still takes a file for a pending or refused document', async () => {
    const c = await setup()
    await prisma.task.update({ where: { id: c.task.id }, data: { status: 'STARTED' } })
    await c.send('v1.pdf')
    await prisma.taskDocumentRequirement.update({ where: { id: c.requirement.id }, data: { status: 'REJECTED' } })
    await c.send('v2.pdf')
    expect((await c.req()).status).toBe('UPLOADED')
  })

  it('the list of the month says whether the client can still change it, with size and date', async () => {
    const c = await setup()
    await c.send('v1.pdf')
    const competence = (await prisma.task.findUniqueOrThrow({ where: { id: c.task.id } })).competence!.toISOString().slice(0, 7)
    const get = async () => (await app.inject({ method: 'GET', url: `/portal/document-requests?clientId=${c.client.id}&competence=${competence}`, headers: { authorization: c.portal } })).json().tasks[0].requests[0]
    const open = await get()
    expect(open).toMatchObject({ clientCanChange: true, fileSize: 2048 })
    expect(typeof open.uploadedAt).toBe('string')
    await prisma.task.update({ where: { id: c.task.id }, data: { status: 'STARTED' } })
    expect((await get()).clientCanChange).toBe(false)
  })

  it('removing pauses the internal deadline of an OS again (waiting for the client)', async () => {
    const c = await setup()
    const os = await createTestTask((await createTestColumn((await prisma.board.findFirstOrThrow({ where: { clientId: c.client.id } })).id)).id, c.admin.id, { departmentId: c.dept.id })
    await prisma.task.update({ where: { id: os.id }, data: { visibleToClient: true } })
    const model = await prisma.oSModel.create({ data: { organizationId: c.org.id, departmentId: c.dept.id, name: 'Certidão', deadlineBusinessDays: 5, usableStandalone: true } })
    await prisma.task.update({ where: { id: os.id }, data: { osModelId: model.id, releasedAt: new Date() } })
    const r = await addDocumentRequirement(os.id, c.org.id, 'Contrato', c.admin.id)
    await uploadForRequirement(os.id, r.id, c.org.id, { id: c.clientUser.id, type: 'client' }, c.clientUser.id, { filename: 'c.pdf', mimeType: 'application/pdf', size: 1, buffer: Buffer.from('x') })
    const openPauses = () => prisma.taskPause.count({ where: { taskId: os.id, endedAt: null } })
    expect(await openPauses()).toBe(0)
    await app.inject({ method: 'DELETE', url: `/portal/tasks/${os.id}/documents/requests/${r.id}/file`, headers: { authorization: c.portal } })
    expect(await openPauses()).toBe(1)
  })
})

describe('aprovar o arquivo que a pessoa viu', () => {
  it('approving the old file after the client replaced it is refused', async () => {
    const c = await setup()
    await c.send('v1.pdf')
    const seen = (await c.req()).attachmentId!
    await c.send('v2.pdf')
    const auth = await getAuthHeader(c.admin.email, 'Test@1234')
    const res = await app.inject({ method: 'PATCH', url: `/tasks/${c.task.id}/documents/requests/${c.requirement.id}`, headers: { authorization: auth }, payload: { decision: 'APPROVED', attachmentId: seen } })
    expect(res.statusCode).toBe(409)
    expect(res.json().message).toBe('O cliente trocou ou removeu o arquivo enquanto você conferia. Abra o arquivo atual.')
    expect((await c.req()).status).toBe('UPLOADED')
  })

  it('approving after the client removed it is refused', async () => {
    const c = await setup()
    await c.send('v1.pdf')
    const seen = (await c.req()).attachmentId!
    await c.remove()
    const auth = await getAuthHeader(c.admin.email, 'Test@1234')
    const res = await app.inject({ method: 'PATCH', url: `/tasks/${c.task.id}/documents/requests/${c.requirement.id}`, headers: { authorization: auth }, payload: { decision: 'APPROVED', attachmentId: seen } })
    expect(res.statusCode).toBe(409)
    expect((await c.req()).status).toBe('PENDING')
  })
})

describe('revisão final', () => {
  it('replacing while the office approves the old file: the approval stays, the late file is refused and discarded', async () => {
    const c = await setup()
    await c.send('v1.pdf')
    const v1 = (await c.req()).attachmentId!
    // The office approves v1 while v2 is still going up to storage
    vi.mocked(b2Module.uploadFile).mockImplementationOnce(async () => {
      await reviewDocumentRequirement(c.task.id, c.requirement.id, c.org.id, c.admin.id, 'APPROVED', undefined, v1)
    })
    await expect(c.send('v2.pdf')).rejects.toMatchObject({ statusCode: 409 })
    expect(await c.req()).toMatchObject({ status: 'APPROVED', attachmentId: v1 })
    expect((await prisma.attachment.findUniqueOrThrow({ where: { id: v1 } })).reviewStatus).toBe('APPROVED')
    expect(await prisma.attachment.count({ where: { taskId: c.task.id, filename: 'v2.pdf' } })).toBe(0)
    expect(b2Module.deleteFile).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/v2\.pdf$/))
  })

  it('a file the client removed does not show to the company in the portal attachments (the office still sees it)', async () => {
    const c = await setup()
    await c.send('de-outra-empresa.pdf')
    await c.remove()
    const portal = await app.inject({ method: 'GET', url: `/tasks/${c.task.id}/attachments`, headers: { authorization: c.portal } })
    expect(portal.statusCode).toBe(200)
    expect(JSON.stringify(portal.json())).not.toContain('de-outra-empresa.pdf')
    const office = await app.inject({ method: 'GET', url: `/tasks/${c.task.id}/attachments`, headers: { authorization: await getAuthHeader(c.admin.email, 'Test@1234') } })
    expect(JSON.stringify(office.json())).toContain('de-outra-empresa.pdf')
  })
})

describe('débitos da revisão', () => {
  it('the lock is part of the write: the office starting at the same instant wins', async () => {
    const c = await setup()
    await c.send('v1.pdf')
    // The office moves the task to "Iniciado" right after the removal read the task
    const delegate = prisma.taskDocumentRequirement as unknown as { findFirst: (a: unknown) => Promise<unknown> }
    const original = delegate.findFirst
    let once = true
    delegate.findFirst = async (args: unknown) => {
      const r = await original.call(delegate, args)
      if (once) { once = false; await prisma.task.update({ where: { id: c.task.id }, data: { status: 'STARTED' } }) }
      return r
    }
    let res
    try { res = await c.remove() } finally { delegate.findFirst = original }
    expect(res.statusCode).toBe(409)
    expect(res.json().message).toBe(LOCKED)
    expect((await c.req()).status).toBe('UPLOADED')
  })

  it('removing a refused file says what is possible', async () => {
    const c = await setup()
    await c.send('v1.pdf')
    await reviewDocumentRequirement(c.task.id, c.requirement.id, c.org.id, c.admin.id, 'REJECTED', 'Ilegível')
    const res = await c.remove()
    expect(res.statusCode).toBe(409)
    expect(res.json().message).toBe('Só dá para remover um arquivo que ainda está em conferência. Envie o arquivo certo no lugar do recusado.')
  })

  it('a file the office attached for the client stays with the office', async () => {
    const c = await setup()
    await uploadForRequirement(c.task.id, c.requirement.id, c.org.id, { id: c.admin.id, type: 'user' }, undefined, { filename: 'do-escritorio.pdf', mimeType: 'application/pdf', size: 1, buffer: Buffer.from('x') })
    const res = await c.remove()
    expect(res.statusCode).toBe(409)
    expect(res.json().message).toBe('Este arquivo foi anexado pelo escritório. Para trocar, fale na conversa.')
    await expect(c.send('meu.pdf')).rejects.toMatchObject({ statusCode: 409 })
    const competence = (await prisma.task.findUniqueOrThrow({ where: { id: c.task.id } })).competence!.toISOString().slice(0, 7)
    const list = (await app.inject({ method: 'GET', url: `/portal/document-requests?clientId=${c.client.id}&competence=${competence}`, headers: { authorization: c.portal } })).json()
    expect(list.tasks[0].requests[0].clientCanChange).toBe(false)
  })

  it('the team notice has its own type', async () => {
    const c = await setup()
    await c.send('v1.pdf')
    await c.remove()
    const n = await prisma.inAppNotification.findFirst({ where: { recipientUserId: c.admin.id, title: { contains: 'removeu' } } })
    expect(n?.type).toBe('DOCUMENT_REMOVED')
  })

  it('a replaced file does not show to the client either (the office keeps it)', async () => {
    const c = await setup()
    await c.send('primeiro-errado.pdf')
    await c.send('certo.pdf')
    const portal = await app.inject({ method: 'GET', url: `/tasks/${c.task.id}/attachments`, headers: { authorization: c.portal } })
    const names = JSON.stringify(portal.json())
    expect(names).not.toContain('primeiro-errado.pdf')
    expect(names).toContain('certo.pdf')
  })
})
