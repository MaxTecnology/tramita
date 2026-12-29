import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import axios, { AxiosError, AxiosHeaders } from 'axios'
import { NotificationEvent } from '@prisma/client'
import { app } from '@/test/setup'
import { prisma } from '@/lib/prisma'
import * as mailer from '@/lib/mailer'
import { noticeQueue, pushQueue, COMPLETED_BELL, DUE_BELL, RECURRING_BELL } from '@/lib/queue'
import { enqueueDueNotices, processNotice } from '@/workers/notices.worker'
import { checkPushReceipts } from '@/workers/push-delivery'
import { notifyInApp } from '@/modules/inbox/inbox.service'
import * as inbox from '@/modules/inbox/inbox-events'
import { listLogs } from '@/modules/notifications/notifications.service'
import { todayInBRT } from '@/lib/date-only'
import { CLIENT_PUSH_TEXT, OFFICE_EVENTS } from '@/lib/push-text'
import {
  createTestPlan, createTestOrg, createTestUser, createTestDepartment, createTestClient, createTestBoard, createTestColumn, createTestTask,
  createTestClientUser, grantClientAccess, serveClientDepartment,
} from '@/test/helpers'

// The client's phone: what rings the bell also goes to every phone of the person
const MINUTE = 60_000
const TOKEN = 'ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]'
const OTHER = 'ExponentPushToken[bbbbbbbbbbbbbbbbbbbbbb]'

let ticket = 0
const accepted = () => ({ data: { data: [{ status: 'ok', id: `ticket-${++ticket}` }] } })
const refused = (error: string) => ({ data: { data: [{ status: 'error', message: `"${TOKEN}" refused`, details: { error } }] } })
const post = () => vi.mocked(axios.post)
const sent = () => post().mock.calls.flatMap(([, messages]) => messages as Record<string, unknown>[])

beforeEach(() => {
  vi.stubEnv('EXPO_ACCESS_TOKEN', 'expo-secret')
  vi.spyOn(axios, 'post').mockImplementation(async () => accepted())
  vi.spyOn(mailer, 'sendEmail').mockResolvedValue(undefined)
  vi.spyOn(noticeQueue, 'add').mockResolvedValue({} as never)
  vi.spyOn(pushQueue, 'add').mockResolvedValue({} as never)
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs() })

async function setup() {
  const org = await createTestOrg((await createTestPlan()).id)
  await prisma.organization.update({ where: { id: org.id }, data: { name: 'Contabilidade Horizonte' } })
  const fiscal = await createTestDepartment(org.id)
  const staff = await createTestUser(org.id)
  const client = await createTestClient(org.id, { name: 'Padaria Central' })
  await serveClientDepartment(client.id, fiscal.id, staff.id)
  const { clientUser: ana, password } = await createTestClientUser(org.id, { name: 'Ana' })
  await grantClientAccess(ana.id, client.id, fiscal.id)
  const task = await createTestTask((await createTestColumn((await createTestBoard(org.id, client.id)).id)).id, staff.id, { departmentId: fiscal.id, title: 'DAS de janeiro' })
  const phone = (over: Partial<{ pushToken: string | null; endedAt: Date; expiresAt: Date; sessionVersion: number; clientUserId: string }> = {}) => prisma.clientDevice.create({
    data: { organizationId: org.id, clientUserId: ana.id, platform: 'IOS', model: 'iPhone 14', appVersion: '1.0.0', pushToken: TOKEN, sessionVersion: ana.sessionVersion, expiresAt: new Date(Date.now() + 86_400_000), ...over },
  })
  const ring = () => notifyInApp({
    organizationId: org.id, type: 'DOCUMENT_RECEIVED', event: 'PROTOCOL_CREATED', title: 'Novo documento: Guia DAS de R$ 1.234,56', body: 'DAS de janeiro', link: '/portal/documents/p1',
    refs: { taskId: task.id, clientId: client.id }, to: { clientUserIds: [ana.id] },
  })
  const waiting = () => prisma.pendingNotice.findMany({ where: { organizationId: org.id } })
  const send = async () => { for (const n of await waiting()) await processNotice(n.id) }
  const again = async () => { await prisma.pendingNotice.updateMany({ data: { nextAttemptAt: new Date() } }); await send() }
  const history = () => prisma.notificationLog.findMany({ where: { organizationId: org.id, channel: 'PUSH' }, orderBy: { createdAt: 'asc' } })
  return { org, fiscal, staff, client, ana, password, task, phone, ring, waiting, send, again, history }
}

const mail = async (c: Awaited<ReturnType<typeof setup>>) => prisma.pendingNotice.create({ data: { organizationId: c.org.id, payload: { event: 'PROTOCOL_CREATED', organizationId: c.org.id, clientId: c.client.id, taskId: c.task.id, metadata: { protocolTitle: 'Guia DAS' } } } })

describe('push', () => {
  it('a message about a request says which one, for the tap to open its conversation', async () => {
    const c = await setup()
    await c.phone()
    const request = await prisma.request.create({ data: { organizationId: c.org.id, clientId: c.client.id, departmentId: c.fiscal.id, title: 'Alterar endereço' } })
    await notifyInApp({
      organizationId: c.org.id, type: 'REQUEST_COMMENT', event: 'REQUEST_COMMENT_ADDED', title: 'Novo comentário', body: 'Qual a data?', link: `/portal/requests?request=${request.id}`,
      refs: { requestId: request.id, clientId: c.client.id }, to: { clientUserIds: [c.ana.id] },
    })
    await c.send()
    expect(sent()[0].data).toMatchObject({ type: 'REQUEST_COMMENT_ADDED', requestId: request.id, clientId: c.client.id })
  })

  it('goes with the bell: fixed text with the name of the office, nothing of what the notice says', async () => {
    const c = await setup()
    const device = await c.phone()
    await c.ring()
    await c.send()
    const [url, , config] = post().mock.calls[0]
    const [message] = sent()
    expect(url).toBe('https://exp.host/--/api/v2/push/send')
    expect(config?.headers).toMatchObject({ Authorization: 'Bearer expo-secret' })
    const bell = await prisma.inAppNotification.findFirstOrThrow({ where: { recipientClientUserId: c.ana.id } })
    expect(message).toMatchObject({
      to: TOKEN, title: 'Contabilidade Horizonte', body: 'Você recebeu um documento novo.', sound: 'default', collapseId: bell.id, tag: bell.id,
      data: { notificationId: bell.id, accountId: c.ana.id, link: '/portal/documents/p1', type: 'PROTOCOL_CREATED', clientId: c.client.id, taskId: c.task.id },
    })
    expect(JSON.stringify(message)).not.toMatch(/1\.234|DAS|Guia|Padaria/)
    expect(await c.history()).toEqual([expect.objectContaining({
      status: 'SENT', event: 'PROTOCOL_CREATED', taskId: c.task.id, clientId: c.client.id, deviceId: device.id, pushTicketId: `ticket-${ticket}`, message: 'Você recebeu um documento novo.',
      recipient: expect.stringContaining(c.ana.email),
    })])
    expect(await c.waiting()).toEqual([])
  })

  it('without a phone to receive it, nothing is queued', async () => {
    const c = await setup()
    await c.phone({ pushToken: null })
    await c.ring()
    expect(await c.waiting()).toEqual([])
    expect(await prisma.inAppNotification.count()).toBe(1)
  })

  it('without the access token of Expo the push is off, and nothing else changes', async () => {
    const c = await setup()
    vi.stubEnv('EXPO_ACCESS_TOKEN', '')
    await c.phone()
    await c.ring()
    await c.send()
    expect(axios.post).not.toHaveBeenCalled()
    expect(await c.waiting()).toEqual([])
    expect(await prisma.inAppNotification.count()).toBe(1)
  })

  it('only to sessions still good when it goes out', async () => {
    const c = await setup()
    await c.phone()
    await c.ring()
    await prisma.clientDevice.deleteMany()
    await c.phone({ endedAt: new Date() })
    await c.phone({ expiresAt: new Date(Date.now() - 1) })
    await c.phone({ sessionVersion: c.ana.sessionVersion - 1 })
    await c.send()
    expect(axios.post).not.toHaveBeenCalled()
  })

  it('a person deactivated meanwhile gets nothing', async () => {
    const c = await setup()
    await c.phone()
    await c.ring()
    await prisma.clientUser.update({ where: { id: c.ana.id }, data: { isActive: false } })
    await c.send()
    expect(axios.post).not.toHaveBeenCalled()
  })

  it('every phone of the person, and one phone only once', async () => {
    const c = await setup()
    await c.phone()
    await c.phone()
    await c.phone({ pushToken: OTHER })
    await c.ring()
    await c.send()
    expect(sent().map((m) => m.to).sort()).toEqual([TOKEN, OTHER])
  })

  it('a phone that no longer takes it is turned off, and it is not tried again', async () => {
    const c = await setup()
    const device = await c.phone()
    post().mockResolvedValue(refused('DeviceNotRegistered'))
    await c.ring()
    await c.send()
    expect((await prisma.clientDevice.findUniqueOrThrow({ where: { id: device.id } })).pushToken).toBeNull()
    expect(await c.history()).toEqual([expect.objectContaining({ status: 'FAILED' })])
    expect((await c.history())[0].error).not.toContain(TOKEN)
    expect(await c.waiting()).toEqual([])
  })

  it('Expo down: tried again, only for who was not reached', async () => {
    const c = await setup()
    await c.phone()
    await c.phone({ pushToken: OTHER })
    const down = new AxiosError('down', undefined, undefined, undefined, { status: 503, statusText: '', data: {}, headers: {}, config: { headers: new AxiosHeaders() } })
    post().mockImplementationOnce(async () => accepted()).mockRejectedValueOnce(down)
    await c.ring()
    await c.send()
    expect((await c.history()).map((h) => h.status).sort()).toEqual(['PENDING', 'SENT'])
    const first = sent()[0].to
    await c.again()
    expect(sent()).toHaveLength(3)
    expect(sent()[2].to).not.toBe(first)
    expect((await c.history()).map((h) => h.status)).toEqual(['SENT', 'SENT'])
  })
})

describe('push interrompido ou atrasado', () => {
  it('the worker died while sending: sent again, it replaces itself on the screen', async () => {
    const c = await setup()
    await c.phone()
    post().mockRejectedValueOnce(new AxiosError('down', 'ECONNREFUSED'))
    await c.ring()
    await c.send()
    await prisma.notificationLog.updateMany({ data: { sendingSince: new Date(Date.now() - 10 * MINUTE) } })
    await c.again()
    expect(sent().map((m) => m.tag)).toEqual([sent()[0].tag, sent()[0].tag])
    expect((await c.history()).map((h) => h.status)).toEqual(['SENT'])
  })

  it('more than 24 hours waiting: old news stays only in the history', async () => {
    const c = await setup()
    await c.phone()
    await c.ring()
    await prisma.pendingNotice.updateMany({ data: { createdAt: new Date(Date.now() - 25 * 60 * MINUTE) } })
    await c.send()
    expect(axios.post).not.toHaveBeenCalled()
    expect((await c.history()).map((h) => h.status)).toEqual(['FAILED'])
  })

  it('the client was deactivated while it waited: the phone stays silent', async () => {
    const c = await setup()
    await c.phone()
    await c.ring()
    await prisma.client.updateMany({ where: { organizationId: c.org.id }, data: { isActive: false } })
    await c.send()
    expect(sent()).toHaveLength(0)
  })

  it('at most 10 phones per person, the last ones used', async () => {
    const c = await setup()
    for (let i = 0; i < 12; i++) await c.phone({ pushToken: `ExponentPushToken[phone-number-${10 + i}]` })
    await c.ring()
    await c.send()
    expect(sent()).toHaveLength(10)
  })
})

describe('e-mail e push independentes', () => {
  it('a line of its own: a slow Expo does not take the place of the e-mails', async () => {
    const c = await setup()
    await c.phone()
    await c.ring()
    const [push] = await c.waiting()
    expect(vi.mocked(pushQueue.add).mock.calls.map(([, data]) => data)).toEqual([{ noticeId: push.id }])
    expect(noticeQueue.add).not.toHaveBeenCalled()
    vi.mocked(pushQueue.add).mockClear()
    const email = await mail(c)
    await enqueueDueNotices()
    expect(vi.mocked(pushQueue.add).mock.calls.map(([, data]) => data)).toEqual([{ noticeId: push.id }])
    expect(vi.mocked(noticeQueue.add).mock.calls.map(([, data]) => data)).toEqual([{ noticeId: email.id }])
  })

  it('hundreds of pushes waiting do not take the turn of an e-mail', async () => {
    const c = await setup()
    const nextAttemptAt = new Date(Date.now() - MINUTE)
    await prisma.pendingNotice.createMany({ data: Array.from({ length: 501 }, () => ({ organizationId: c.org.id, payload: { event: 'CLIENT_PUSH' }, nextAttemptAt })) })
    const email = await mail(c)
    await enqueueDueNotices()
    expect(vi.mocked(noticeQueue.add).mock.calls.map(([, data]) => data)).toEqual([{ noticeId: email.id }])
    expect(pushQueue.add).toHaveBeenCalledTimes(500)
  })

  it('Expo down does not hold the e-mail', async () => {
    const c = await setup()
    await c.phone()
    post().mockRejectedValue(new AxiosError('down', 'ECONNREFUSED'))
    await c.ring()
    await mail(c)
    await c.send()
    expect(mailer.sendEmail).toHaveBeenCalledTimes(1)
  })

  it('the e-mail refused does not hold the push', async () => {
    const c = await setup()
    await c.phone()
    vi.mocked(mailer.sendEmail).mockRejectedValue(new Error('provider down'))
    await mail(c)
    await c.ring()
    await c.send()
    expect(sent()).toHaveLength(1)
  })

  it('the office switches do not hold the push', async () => {
    const c = await setup()
    await prisma.notificationConfig.create({ data: { organizationId: c.org.id, emailEnabled: false, whatsappEnabled: false, protocolCreated: false } })
    await c.phone()
    await inbox.onProtocolCreated('p1', c.task.id, 'Guia DAS', { name: 'Carla' })
    await c.send()
    expect(sent()).toHaveLength(1)
  })
})

describe('recibos do Expo', () => {
  async function delivered() {
    const c = await setup()
    const device = await c.phone()
    await c.ring()
    await c.send()
    const [log] = await c.history()
    return { ...c, device, log }
  }
  const at = (minutes: number) => new Date(Date.now() + minutes * MINUTE)
  const receipts = (answer: (id: string) => object | undefined) => post().mockImplementation(async (_url, body) => {
    const { ids } = body as { ids: string[] }
    return { data: { data: Object.fromEntries(ids.map((id) => [id, answer(id)]).filter(([, r]) => r)) } }
  })

  it('asks 15 minutes later, not before', async () => {
    const c = await delivered()
    post().mockClear()
    receipts(() => ({ status: 'ok' }))
    await checkPushReceipts(at(10))
    expect(axios.post).not.toHaveBeenCalled()
    await checkPushReceipts(at(16))
    expect(post().mock.calls[0][0]).toBe('https://exp.host/--/api/v2/push/getReceipts')
    expect(post().mock.calls[0][1]).toEqual({ ids: [c.log.pushTicketId] })
    expect(await c.history()).toEqual([expect.objectContaining({ status: 'SENT', receiptDueAt: null })])
  })

  it('app removed from the phone: turned off, and the history says it did not arrive', async () => {
    const c = await delivered()
    receipts(() => ({ status: 'error', message: `"${TOKEN}" is gone`, details: { error: 'DeviceNotRegistered' } }))
    await checkPushReceipts(at(16))
    expect((await prisma.clientDevice.findUniqueOrThrow({ where: { id: c.device.id } })).pushToken).toBeNull()
    const [log] = await c.history()
    expect(log).toMatchObject({ status: 'FAILED', receiptDueAt: null })
    expect(log.error).not.toContain(TOKEN)
  })

  it('the answer is about the phone as it was: one registered again since then stays on', async () => {
    const c = await delivered()
    await prisma.clientDevice.update({ where: { id: c.device.id }, data: { pushToken: OTHER, pushTokenAt: new Date(Date.now() + MINUTE) } })
    receipts(() => ({ status: 'error', details: { error: 'DeviceNotRegistered' } }))
    await checkPushReceipts(at(16))
    expect((await prisma.clientDevice.findUniqueOrThrow({ where: { id: c.device.id } })).pushToken).toBe(OTHER)
  })

  it('Expo refuses the question: asked later, without holding the next ones, and not forever', async () => {
    const c = await delivered()
    post().mockRejectedValue(new AxiosError('down', 'ECONNREFUSED'))
    await expect(checkPushReceipts(at(16))).rejects.toThrow()
    expect((await c.history())[0].receiptDueAt?.getTime()).toBeGreaterThan(at(16).getTime())
    await expect(checkPushReceipts(at(25 * 60))).rejects.toThrow()
    expect((await c.history())[0].receiptDueAt).toBeNull()
  })

  it('one answer that makes no sense does not lose the others', async () => {
    const c = await delivered()
    const other = await prisma.notificationLog.create({ data: { organizationId: c.org.id, event: 'TASK_CREATED', channel: 'PUSH', recipient: 'x', message: 'x', status: 'SENT', sentAt: new Date(), pushTicketId: 'strange', receiptDueAt: c.log.receiptDueAt } })
    receipts((id) => (id === 'strange' ? { status: 'maybe' } : { status: 'ok' }))
    await checkPushReceipts(at(16))
    expect((await prisma.notificationLog.findUniqueOrThrow({ where: { id: c.log.id } })).receiptDueAt).toBeNull()
    expect((await prisma.notificationLog.findUniqueOrThrow({ where: { id: other.id } })).receiptDueAt).not.toBeNull()
  })

  it('no receipt yet: asks again later, and gives up after a day', async () => {
    const c = await delivered()
    receipts(() => undefined)
    await checkPushReceipts(at(16))
    expect((await c.history())[0].receiptDueAt).not.toBeNull()
    await checkPushReceipts(at(25 * 60))
    expect(await c.history()).toEqual([expect.objectContaining({ status: 'SENT', receiptDueAt: null })])
  })
})

describe('ligar e desligar no celular', () => {
  const put = (payload: object) => app.inject({ method: 'PUT', url: '/auth/app/push', payload })
  const signIn = async (email: string, password: string) =>
    (await app.inject({ method: 'POST', url: '/auth/app/login', payload: { email, password, device: { platform: 'ANDROID', model: 'Pixel 9', appVersion: '1.0.0' } } })).json().refreshToken as string
  const tokens = async () => (await prisma.clientDevice.findMany({ orderBy: { createdAt: 'asc' } })).map((d) => d.pushToken)

  it('every office on the phone at once; leaving one turns off only that one', async () => {
    const [a, b] = [await setup(), await setup()]
    const [first, second] = [await signIn(a.ana.email, a.password), await signIn(b.ana.email, b.password)]
    expect((await put({ pushToken: TOKEN, refreshTokens: [first, second] })).statusCode).toBe(204)
    expect(await tokens()).toEqual([TOKEN, TOKEN])
    await app.inject({ method: 'POST', url: '/auth/app/logout', payload: { refreshToken: first } })
    expect(await tokens()).toEqual([null, TOKEN])
  })

  it('who used the phone before stops receiving there, even having left without internet', async () => {
    const [a, b] = [await setup(), await setup()]
    await put({ pushToken: TOKEN, refreshTokens: [await signIn(a.ana.email, a.password)] })
    await put({ pushToken: TOKEN, refreshTokens: [await signIn(b.ana.email, b.password)] })
    expect(await tokens()).toEqual([null, TOKEN])
  })

  it('turned off by the person', async () => {
    const c = await setup()
    const session = await signIn(c.ana.email, c.password)
    await put({ pushToken: TOKEN, refreshTokens: [session] })
    expect((await put({ pushToken: null, refreshTokens: [session] })).statusCode).toBe(204)
    expect(await tokens()).toEqual([null])
  })

  it('an ended session is not turned on, and without any good one nothing changes', async () => {
    const [a, b] = [await setup(), await setup()]
    const [good, ended] = [await signIn(a.ana.email, a.password), await signIn(b.ana.email, b.password)]
    await put({ pushToken: TOKEN, refreshTokens: [good] })
    await app.inject({ method: 'POST', url: '/auth/app/logout', payload: { refreshToken: ended } })
    expect((await put({ pushToken: TOKEN, refreshTokens: [ended] })).statusCode).toBe(401)
    expect((await put({ pushToken: TOKEN, refreshTokens: [`${good}x`] })).statusCode).toBe(401)
    expect(await tokens()).toEqual([TOKEN, null])
  })

  it.each([['a new password', { sessionVersion: { increment: 1 } }], ['a deactivation', { isActive: false }]])('a session ended by %s can neither turn on nor turn off', async (_, data) => {
    const [a, b] = [await setup(), await setup()]
    const [good, revoked] = [await signIn(a.ana.email, a.password), await signIn(b.ana.email, b.password)]
    await put({ pushToken: TOKEN, refreshTokens: [good] })
    await prisma.clientUser.update({ where: { id: b.ana.id }, data })
    expect((await put({ pushToken: TOKEN, refreshTokens: [revoked] })).statusCode).toBe(401)
    expect(await tokens()).toEqual([TOKEN, null])
  })

  it('a token already replaced serves only for the first minute', async () => {
    const c = await setup()
    const old = await signIn(c.ana.email, c.password)
    await app.inject({ method: 'POST', url: '/auth/app/refresh', payload: { refreshToken: old, appVersion: '1.0.0' } })
    expect((await put({ pushToken: TOKEN, refreshTokens: [old] })).statusCode).toBe(204)
    await prisma.clientDevice.updateMany({ data: { rotatedAt: new Date(Date.now() - 2 * MINUTE) } })
    expect((await put({ pushToken: OTHER, refreshTokens: [old] })).statusCode).toBe(401)
    expect(await tokens()).toEqual([TOKEN])
  })

  it('the office does not see the ids of the phone in the history', async () => {
    const c = await setup()
    await c.phone()
    await c.ring()
    await c.send()
    const [log] = await listLogs(c.org.id, { page: 1, limit: 10 })
    expect(log).toMatchObject({ channel: 'PUSH' })
    expect(log).not.toHaveProperty('deviceId')
    expect(log).not.toHaveProperty('pushTicketId')
  })

  it.each([
    [{ pushToken: 'https://example.com', refreshTokens: ['x'] }], [{ pushToken: TOKEN, refreshTokens: [] }], [{ pushToken: TOKEN, refreshTokens: Array(21).fill('x') }], [{ refreshTokens: ['x'] }],
  ])('refuses a malformed request %#', async (payload) => {
    expect((await put(payload)).statusCode).toBe(400)
  })
})

describe('todo aviso ao cliente tem push', () => {
  it('each event is either for the client, with a text, or for the office', () => {
    const client = Object.keys(CLIENT_PUSH_TEXT)
    expect([...client, ...OFFICE_EVENTS].sort()).toEqual(Object.values(NotificationEvent).sort())
  })

  it('every notice of the client reaches the phone', async () => {
    const c = await setup()
    await c.phone()
    const office = { userId: c.staff.id, name: 'Carla' }
    const second = await createTestTask(c.task.columnId, c.staff.id, { departmentId: c.fiscal.id, title: 'Folha' })
    const request = await prisma.request.create({ data: { organizationId: c.org.id, clientId: c.client.id, departmentId: c.fiscal.id, title: 'Certidão' } })
    const file = await prisma.attachment.create({ data: { taskId: c.task.id, filename: 'a.pdf', mimeType: 'application/pdf', size: 1, storageKey: 'a', uploadedBy: c.staff.id } })
    const approval = await prisma.taskApproval.create({ data: { taskId: c.task.id, organizationId: c.org.id, title: 'Contrato', attachmentId: file.id, requestedById: c.staff.id } })
    const finished = [await createTestTask(c.task.columnId, c.staff.id, { departmentId: c.fiscal.id, title: 'DAS' }), await createTestTask(c.task.columnId, c.staff.id, { departmentId: c.fiscal.id, title: 'EFD' })].map((t) => t.id)
    await prisma.task.updateMany({ where: { id: { in: finished } }, data: { status: 'DONE' } })
    const together = (adjusted: string) => prisma.pendingNotice.create({ data: { organizationId: c.org.id, payload: { event: RECURRING_BELL, organizationId: c.org.id, clientId: c.client.id, taskIds: [c.task.id, second.id], metadata: { adjusted } } } })

    await inbox.onTasksCreated([c.task.id], 'Carla')
    await inbox.onTaskMoved(c.task.id, { title: 'Em análise', notifyClient: true }, c.org.id, 'Carla')
    await inbox.onTaskCompleted(c.task.id, 'Carla')
    await inbox.onTaskBlocked(c.task.id)
    await inbox.onTaskComment(c.task.id, office, 'Olá')
    await inbox.onRequestComment(request.id, office, 'Olá')
    for (const status of ['APPROVED', 'REJECTED', 'NEEDS_INFO', 'CANCELLED'] as const) await inbox.onRequestStatus(request.id, status, office)
    await inbox.onDocumentRejected(c.task.id, office, 'RG', 'Ilegível')
    await inbox.onProtocolCreated('p1', c.task.id, 'Guia', office)
    await inbox.onProtocolUpdated('p1', c.task.id, 'Guia', office)
    await inbox.onApprovalRequested(approval.id, office)
    await together('false')
    await together('true')
    await prisma.pendingNotice.create({ data: { organizationId: c.org.id, payload: { event: COMPLETED_BELL, organizationId: c.org.id, clientId: c.client.id, taskIds: finished, metadata: {} } } })
    const tomorrow = new Date(todayInBRT(new Date()) + 86_400_000)
    await prisma.protocol.create({ data: { organizationId: c.org.id, number: 'P-1', clientId: c.client.id, taskId: c.task.id, title: 'DAS', requiresPayment: true, dueDate: tomorrow, createdById: c.staff.id } })
    await prisma.pendingNotice.create({ data: { organizationId: c.org.id, payload: { event: DUE_BELL, organizationId: c.org.id, clientId: c.client.id, metadata: { dueDate: tomorrow.toISOString().slice(0, 10) } } } })
    await c.send() // the recurring ones ring here, and leave their push waiting
    await c.send()
    expect([...new Set((await c.history()).map((h) => h.event))].sort()).toEqual(Object.keys(CLIENT_PUSH_TEXT).sort())
  })
})
