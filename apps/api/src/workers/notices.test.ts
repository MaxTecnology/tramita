import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import axios, { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'
import { sealSecret } from '@/lib/encryption'
import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'
import * as maximizebot from '@/lib/maximizebot'
import * as mailer from '@/lib/mailer'
import * as template from '@/lib/template'
import { ProviderError } from '@/lib/delivery-error'
import { enqueueNotification, noticeQueue } from '@/lib/queue'
import { enqueueDueNotices, processNotice } from './notices.worker'
import {
  createTestBoard, createTestClient, createTestClientUser, createTestColumn, createTestDepartment, createTestOrg, createTestPlan,
  createTestTask, createTestUser, grantClientAccess,
} from '@/test/helpers'

const HOUR = 60 * 60 * 1000
const spyOnAdd = () => vi.spyOn(noticeQueue, 'add').mockResolvedValue({} as never)
let add: ReturnType<typeof spyOnAdd>

beforeEach(() => {
  vi.spyOn(maximizebot, 'sendWhatsApp').mockResolvedValue(undefined)
  vi.spyOn(mailer, 'sendEmail').mockResolvedValue(undefined)
  add = spyOnAdd()
})
afterEach(() => { vi.restoreAllMocks() })

const httpError = (status: number) => {
  const config = { headers: {} } as InternalAxiosRequestConfig
  return new AxiosError(`Request failed with status code ${status}`, 'ERR_BAD_RESPONSE', config, {}, { status, statusText: '', headers: {}, config, data: {} } as AxiosResponse)
}
const timeout = () => new AxiosError('timeout of 15000ms exceeded', 'ECONNABORTED')
const refused = () => new AxiosError('connect ECONNREFUSED', 'ECONNREFUSED')

// Two people of the client, each with e-mail and phone
async function setup(opts: { whatsapp?: boolean; email?: boolean } = {}) {
  const org = await createTestOrg((await createTestPlan()).id)
  const user = await createTestUser(org.id)
  const client = await createTestClient(org.id)
  const column = await createTestColumn((await createTestBoard(org.id, client.id)).id)
  const task = await createTestTask(column.id, user.id)
  const departmentId = task.departmentId ?? (await createTestDepartment(org.id)).id
  for (const phone of ['5582999990001', '5582999990002']) {
    const { clientUser } = await createTestClientUser(org.id)
    await prisma.clientUser.update({ where: { id: clientUser.id }, data: { phone } })
    await grantClientAccess(clientUser.id, client.id, departmentId)
  }
  await prisma.notificationConfig.create({
    data: { organizationId: org.id, taskMoved: true, whatsappEnabled: opts.whatsapp ?? false, emailEnabled: opts.email ?? false, maximizebotToken: 'Bearer token' },
  })
  await enqueueNotification({
    event: 'TASK_MOVED', organizationId: org.id, clientId: client.id, taskId: task.id,
    metadata: { taskTitle: task.title, fromColumn: 'A', toColumn: 'B', dueDate: undefined },
  })
  const notice = await prisma.pendingNotice.findFirstOrThrow({ where: { organizationId: org.id } })
  return { org, client, task, id: notice.id }
}
const pending = (id: string) => prisma.pendingNotice.findUnique({ where: { id } })
const logs = (id: string) => prisma.notificationLog.findMany({ where: { noticeId: id }, orderBy: { recipient: 'asc' } })
// The time of the next attempt arrives
const due = (id: string) => prisma.pendingNotice.update({ where: { id }, data: { nextAttemptAt: new Date(Date.now() - 1000), lockedUntil: null } })

describe('aviso gravado antes de ir para a fila', () => {
  it('is saved and queued by id; when done, leaves only the history', async () => {
    const s = await setup({ email: true })
    expect(add).toHaveBeenCalledWith('notice', { noticeId: s.id }, expect.objectContaining({ jobId: `notice-${s.id}` }))
    await processNotice(s.id)
    expect(mailer.sendEmail).toHaveBeenCalledTimes(2)
    expect((await logs(s.id)).map((l) => l.status)).toEqual(['SENT', 'SENT'])
    expect(await pending(s.id)).toBeNull()
  })

  it('Redis down: the action goes on, the notice stays saved and the worker finds it later', async () => {
    add.mockRejectedValue(new Error('Connection is closed.'))
    const s = await setup({ email: true })
    expect(await pending(s.id)).not.toBeNull()
    add.mockReset().mockResolvedValue({} as never)
    await due(s.id)
    await enqueueDueNotices()
    expect(add).toHaveBeenCalledWith('notice', { noticeId: s.id }, expect.objectContaining({ jobId: `notice-${s.id}` }))
  })

  it('not saved (database failing): logged, never an error for the person', async () => {
    const error = vi.spyOn(logger, 'error').mockImplementation(() => undefined)
    await expect(enqueueNotification({ event: 'TASK_MOVED', organizationId: 'no-such-org', metadata: {} })).resolves.toBeUndefined()
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ event: 'TASK_MOVED', organizationId: 'no-such-org' }), 'notification not saved')
  })

  it('the search leaves out what waits for its time or is being processed', async () => {
    const [waiting, busy] = [await setup(), await setup()]
    await prisma.pendingNotice.update({ where: { id: waiting.id }, data: { nextAttemptAt: new Date(Date.now() + HOUR) } })
    await prisma.pendingNotice.update({ where: { id: busy.id }, data: { lockedUntil: new Date(Date.now() + HOUR) } })
    add.mockClear()
    await enqueueDueNotices()
    expect(add).not.toHaveBeenCalled()
  })

  it('two workers on the same notice: it goes out once', async () => {
    const s = await setup({ email: true })
    await Promise.all([processNotice(s.id), processNotice(s.id)])
    expect(mailer.sendEmail).toHaveBeenCalledTimes(2)
  })
})

describe('nova tentativa', () => {
  it('server key wrong for a while: nothing is lost, the notice goes out once it is fixed', async () => {
    const s = await setup({ whatsapp: true })
    await prisma.notificationConfig.update({ where: { organizationId: s.org.id }, data: { maximizebotToken: sealSecret('Bearer secreto') } })
    vi.mocked(maximizebot.sendWhatsApp).mockRestore()
    const post = vi.spyOn(axios, 'post').mockResolvedValue({ data: {} })
    vi.stubEnv('ENCRYPTION_KEY', '1'.repeat(64))
    await processNotice(s.id)
    vi.unstubAllEnvs()
    expect(post).not.toHaveBeenCalled()
    expect((await logs(s.id)).map((l) => [l.status, l.error?.startsWith('Não enviado: ')])).toEqual([['PENDING', true], ['PENDING', true]])
    await due(s.id)
    await processNotice(s.id)
    expect((await logs(s.id)).map((l) => l.status)).toEqual(['SENT', 'SENT'])
    expect(post.mock.calls[0][2]?.headers).toMatchObject({ Authorization: 'Bearer secreto' })
  })

  it('provider refusing connections: only who is left is tried again, with the waits 1, 5, 15 and 60 min', async () => {
    const s = await setup({ whatsapp: true })
    vi.mocked(maximizebot.sendWhatsApp).mockResolvedValueOnce(undefined).mockRejectedValue(refused())
    const waits: number[] = []
    for (let attempt = 1; attempt <= 4; attempt++) {
      const before = Date.now()
      await processNotice(s.id)
      const row = await pending(s.id)
      waits.push(Math.round((row!.nextAttemptAt.getTime() - before) / 60_000))
      expect((await logs(s.id)).map((l) => l.status).sort()).toEqual(['PENDING', 'SENT'])
      await due(s.id)
    }
    expect(waits).toEqual([1, 5, 15, 60])
    await processNotice(s.id) // fifth and last
    expect(await pending(s.id)).toBeNull()
    expect((await logs(s.id)).map((l) => l.status).sort()).toEqual(['FAILED', 'SENT'])
    expect(maximizebot.sendWhatsApp).toHaveBeenCalledTimes(1 + 5)
  })

  it.each([429, 503])('WhatsApp answering %i tries again and gets there', async (status) => {
    const s = await setup({ whatsapp: true })
    vi.mocked(maximizebot.sendWhatsApp).mockRejectedValueOnce(httpError(status))
    await processNotice(s.id)
    await due(s.id)
    await processNotice(s.id)
    expect((await logs(s.id)).map((l) => l.status)).toEqual(['SENT', 'SENT'])
    expect(maximizebot.sendWhatsApp).toHaveBeenCalledTimes(3)
    expect(await pending(s.id)).toBeNull()
  })

  it('WhatsApp refusing the number (4xx) is final', async () => {
    const s = await setup({ whatsapp: true })
    vi.mocked(maximizebot.sendWhatsApp).mockRejectedValue(httpError(400))
    await processNotice(s.id)
    expect((await logs(s.id)).map((l) => l.status)).toEqual(['FAILED', 'FAILED'])
    expect(await pending(s.id)).toBeNull()
  })

  it.each([['timeout', timeout()], ['502', httpError(502)], ['500', httpError(500)]])('WhatsApp without confirmation (%s) is never sent again', async (_case, error) => {
    const s = await setup({ whatsapp: true })
    vi.mocked(maximizebot.sendWhatsApp).mockRejectedValue(error)
    await processNotice(s.id)
    const rows = await logs(s.id)
    expect(rows.map((l) => l.status)).toEqual(['FAILED', 'FAILED'])
    expect(rows[0].error).toMatch(/^Sem confirmação do provedor/)
    expect(await pending(s.id)).toBeNull()
  })

  it('e-mail without an answer goes again with the same key and the same text, even if the template changed', async () => {
    const s = await setup({ email: true })
    vi.mocked(mailer.sendEmail).mockRejectedValueOnce(new Error('E-mail: o provedor não respondeu em 15 s'))
    await processNotice(s.id)
    const first = vi.mocked(mailer.sendEmail).mock.calls[0]
    await prisma.messageTemplate.create({ data: { organizationId: s.org.id, event: 'TASK_MOVED', channel: 'EMAIL', subject: 'Outro', body: 'Outro texto' } })
    await due(s.id)
    await processNotice(s.id)
    expect(first[5]).toEqual(expect.any(String))
    expect(vi.mocked(mailer.sendEmail).mock.calls[2]).toEqual(first)
    expect((await logs(s.id)).map((l) => l.status)).toEqual(['SENT', 'SENT'])
  })

  it('e-mail refused by the provider (422) is final', async () => {
    const s = await setup({ email: true })
    vi.mocked(mailer.sendEmail).mockRejectedValue(new ProviderError('Invalid `to` field', 'validation_error', 422))
    await processNotice(s.id)
    expect(await pending(s.id)).toBeNull()
    expect((await logs(s.id)).map((l) => l.status)).toEqual(['FAILED', 'FAILED'])
  })
})

describe('worker derrubado no meio do aviso', () => {
  // The row a worker leaves when it dies between handing the message over and recording the answer
  async function diedSending(s: Awaited<ReturnType<typeof setup>>, channel: 'EMAIL' | 'WHATSAPP') {
    const people = await prisma.clientUser.findMany({ where: { organizationId: s.org.id }, orderBy: { email: 'asc' } })
    const address = (p: (typeof people)[number]) => (channel === 'EMAIL' ? p.email : p.phone!)
    const base = { organizationId: s.org.id, clientId: s.client.id, event: 'TASK_MOVED' as const, channel, taskId: s.task.id, noticeId: s.id, message: 'texto', subject: 'assunto' }
    await prisma.notificationLog.create({ data: { ...base, recipient: address(people[0]), status: 'PENDING', sendingSince: new Date() } })
    await prisma.pendingNotice.update({ where: { id: s.id }, data: { attempts: 1, lockedUntil: new Date(Date.now() - 1000) } })
    return { interrupted: address(people[0]), other: address(people[1]) }
  }

  it('WhatsApp: the one cut in the middle is not repeated, the next person still gets it', async () => {
    const s = await setup({ whatsapp: true })
    const { interrupted, other } = await diedSending(s, 'WHATSAPP')
    await processNotice(s.id)
    expect(vi.mocked(maximizebot.sendWhatsApp).mock.calls.map(([, m]) => m.number)).toEqual([other])
    expect((await logs(s.id)).find((l) => l.recipient === interrupted)).toMatchObject({ status: 'FAILED', error: expect.stringMatching(/^Sem confirmação/) })
  })

  it('e-mail: goes again, the key makes the provider drop a repetition', async () => {
    const s = await setup({ email: true })
    await diedSending(s, 'EMAIL')
    await processNotice(s.id)
    expect(mailer.sendEmail).toHaveBeenCalledTimes(2)
    expect((await logs(s.id)).map((l) => l.status)).toEqual(['SENT', 'SENT'])
  })

  it('a worker stalled past its lock leaves the notice to the one that took over: nothing sent, nothing closed', async () => {
    const s = await setup({ whatsapp: true })
    vi.mocked(maximizebot.sendWhatsApp).mockRejectedValue(refused())
    await processNotice(s.id)
    await due(s.id)
    vi.mocked(maximizebot.sendWhatsApp).mockClear()
    // While this one builds the text, the other takes the notice and starts sending to everybody
    const original = template.getTemplate
    const theirs = new Date(Date.now() + 4 * 60_000)
    vi.spyOn(template, 'getTemplate').mockImplementationOnce(async (...args) => {
      await prisma.pendingNotice.update({ where: { id: s.id }, data: { attempts: { increment: 1 }, lockedUntil: theirs } })
      await prisma.notificationLog.updateMany({ where: { noticeId: s.id }, data: { sendingSince: new Date() } })
      return original(...args)
    })
    await processNotice(s.id)
    expect(maximizebot.sendWhatsApp).not.toHaveBeenCalled()
    expect((await logs(s.id)).every((l) => l.status === 'PENDING' && l.sendingSince !== null)).toBe(true)
    expect(await pending(s.id)).toMatchObject({ lockedUntil: theirs })
  })

  it('losing the turn during the last send does not close the notice of the one that took over', async () => {
    const s = await setup({ whatsapp: true })
    vi.mocked(maximizebot.sendWhatsApp).mockResolvedValueOnce(undefined).mockImplementationOnce(async () => {
      await prisma.pendingNotice.update({ where: { id: s.id }, data: { attempts: { increment: 1 } } })
    })
    // Stands for the other worker's send in flight, on a channel this one never touches
    await prisma.notificationLog.create({ data: {
      organizationId: s.org.id, event: 'TASK_MOVED', channel: 'EMAIL', noticeId: s.id, recipient: 'x@example.invalid', message: 'texto', status: 'PENDING', sendingSince: new Date(),
    } })
    await processNotice(s.id)
    expect(await pending(s.id)).toMatchObject({ attempts: 2 })
    expect((await logs(s.id)).find((l) => l.channel === 'EMAIL')).toMatchObject({ status: 'PENDING', sendingSince: expect.any(Date) })
  })

  it('a failure outside the providers (database, bug) keeps the notice for later', async () => {
    const s = await setup({ email: true })
    vi.spyOn(template, 'getTemplate').mockRejectedValueOnce(new Error('db'))
    await expect(processNotice(s.id)).resolves.toBeUndefined()
    expect(await pending(s.id)).toMatchObject({ lockedUntil: null, attempts: 1 })
    expect(mailer.sendEmail).not.toHaveBeenCalled()
  })
})

describe('aviso com mais de 24 horas', () => {
  it('one cut in the middle of a WhatsApp ends as unconfirmed even if the channel was turned off meanwhile', async () => {
    const s = await setup({ whatsapp: true })
    await prisma.notificationLog.create({ data: {
      organizationId: s.org.id, clientId: s.client.id, event: 'TASK_MOVED', channel: 'WHATSAPP', taskId: s.task.id, noticeId: s.id,
      recipient: '5582999990001', message: 'texto', status: 'PENDING', sendingSince: new Date(),
    } })
    await prisma.notificationConfig.update({ where: { organizationId: s.org.id }, data: { whatsappEnabled: false } })
    await processNotice(s.id)
    expect(await logs(s.id)).toMatchObject([{ status: 'FAILED', sendingSince: null, error: expect.stringMatching(/^Sem confirmação do provedor/) }])
  })

  it('dropped after an internal failure: says so in the log', async () => {
    const errorLog = vi.spyOn(logger, 'error').mockImplementation(() => undefined)
    const s = await setup({ email: true })
    await prisma.pendingNotice.update({ where: { id: s.id }, data: { createdAt: new Date(Date.now() - 25 * HOUR) } })
    vi.spyOn(template, 'getTemplate').mockRejectedValueOnce(new Error('db'))
    await processNotice(s.id)
    expect(await pending(s.id)).toBeNull()
    expect(errorLog).toHaveBeenCalledWith(expect.objectContaining({ noticeId: s.id, reason: 'expired' }), 'notice dropped')
  })

  it('does not go out and stays in the history as not sent', async () => {
    const s = await setup({ email: true, whatsapp: true })
    await prisma.pendingNotice.update({ where: { id: s.id }, data: { createdAt: new Date(Date.now() - 25 * HOUR) } })
    await processNotice(s.id)
    expect(mailer.sendEmail).not.toHaveBeenCalled()
    expect(maximizebot.sendWhatsApp).not.toHaveBeenCalled()
    const rows = await logs(s.id)
    expect(rows).toHaveLength(4)
    expect(rows.every((l) => l.status === 'FAILED' && l.error === 'Não enviado: o aviso passou de 24 horas na fila')).toBe(true)
    expect(await pending(s.id)).toBeNull()
  })

  it('who was waiting for another attempt when the channel was turned off ends as failed, not pending forever', async () => {
    const s = await setup({ whatsapp: true })
    vi.mocked(maximizebot.sendWhatsApp).mockRejectedValue(refused())
    await processNotice(s.id)
    await prisma.notificationConfig.update({ where: { organizationId: s.org.id }, data: { whatsappEnabled: false } })
    await due(s.id)
    await processNotice(s.id)
    expect((await logs(s.id)).map((l) => l.status)).toEqual(['FAILED', 'FAILED'])
    expect(await pending(s.id)).toBeNull()
  })
})
