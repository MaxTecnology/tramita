import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import '@/test/setup'
import { prisma } from '@/lib/prisma'
import * as mailer from '@/lib/mailer'
import * as maximizebot from '@/lib/maximizebot'
import * as sse from '@/lib/sse'
import * as queue from '@/lib/queue'
import { todayInBRT } from '@/lib/date-only'
import { processNotice } from '@/workers/notices.worker'
import { previewTemplate } from '@/modules/notifications/notifications.service'
import { runDueReminders } from '@/modules/notifications/due-reminders'
import {
  createTestPlan, createTestOrg, createTestUser, createTestDepartment, createTestClient, createTestBoard, createTestColumn,
  serveClientDepartment, createTestClientUser, grantClientAccess,
} from '@/test/helpers'

// The day before: unpaid guides and documents still to be sent, one message per person and company. Message and
// bell apart, like every other notice
beforeEach(() => {
  vi.spyOn(queue.noticeQueue, 'add').mockResolvedValue({} as never)
  vi.spyOn(sse, 'publishInboxEvent').mockResolvedValue(undefined)
  vi.spyOn(mailer, 'sendEmail').mockResolvedValue(undefined as never)
  vi.spyOn(maximizebot, 'sendWhatsApp').mockResolvedValue(undefined as never)
})
afterEach(async () => {
  vi.restoreAllMocks()
  await prisma.clientDueReminder.deleteMany()
})

const day = (offset: number) => new Date(todayInBRT(new Date()) + offset * 86_400_000)
const shown = (d: Date) => d.toISOString().slice(0, 10).split('-').reverse().join('/')
const mails = () => vi.mocked(mailer.sendEmail).mock.calls.map(([to, subject, body]) => ({ to, subject, body }))
let sequence = 0

async function office(config: { dueReminder?: boolean; emailEnabled?: boolean } = {}) {
  const org = await createTestOrg((await createTestPlan()).id)
  const [fiscal, folha] = [await createTestDepartment(org.id, { name: 'Fiscal' }), await createTestDepartment(org.id, { name: 'Folha' })]
  const admin = await createTestUser(org.id, { role: 'ORG_ADMIN', name: 'Admin' })
  await prisma.notificationConfig.create({ data: { organizationId: org.id, emailEnabled: true, whatsappEnabled: true, maximizebotToken: 'token', ...config } })

  const company = async (name: string) => {
    const client = await createTestClient(org.id, { name })
    for (const d of [fiscal, folha]) await serveClientDepartment(client.id, d.id, admin.id)
    await prisma.clientUserAccess.deleteMany({ where: { clientId: client.id } })
    const board = await createTestBoard(org.id, client.id)
    await prisma.board.update({ where: { id: board.id }, data: { type: 'RECURRING_SYSTEM' } })
    const column = await createTestColumn(board.id, { position: 0 })
    const person = async (departments: string[]) => {
      const { clientUser } = await createTestClientUser(org.id)
      for (const d of departments) await grantClientAccess(clientUser.id, client.id, d)
      return clientUser
    }
    const task = (title: string, dueDate: Date | null, over: { departmentId?: string; visibleToClient?: boolean; status?: 'DONE' | 'DISREGARDED' | 'BLOCKED' } = {}) => prisma.task.create({
      data: { columnId: column.id, title, position: 0, departmentId: fiscal.id, dueDate, competence: new Date('2026-12-01'), ...over },
    })
    const guide = async (title: string, dueDate: Date | null, over: { departmentId?: string; hiddenTask?: boolean; paidAt?: Date; cancelledAt?: Date; requiresPayment?: boolean; amount?: string } = {}) => {
      const { departmentId, hiddenTask, ...rest } = over
      const { id: taskId } = await task(`Tarefa ${title}`, day(20), { ...(departmentId ? { departmentId } : {}), visibleToClient: !hiddenTask })
      return prisma.protocol.create({
        data: { organizationId: org.id, number: `P-${++sequence}`, clientId: client.id, taskId, title, dueDate, requiresPayment: true, createdById: admin.id, ...rest },
      })
    }
    const request = async (name: string, taskId: string, status: 'PENDING' | 'REJECTED' | 'UPLOADED' = 'PENDING') =>
      prisma.taskDocumentRequirement.create({ data: { taskId, name, status, position: 0 } })
    return { client, person, task, guide, request }
  }
  const waiting = () => prisma.pendingNotice.findMany({ where: { organizationId: org.id }, orderBy: { createdAt: 'asc' } })
  const sendNow = async () => { for (const { id } of await waiting()) await processNotice(id) }
  const bell = (clientUserId: string) => prisma.inAppNotification.findMany({ where: { recipientClientUserId: clientUserId }, orderBy: { createdAt: 'asc' } })
  return { org, fiscal, folha, company, waiting, sendNow, bell }
}

describe('lembrete na véspera do vencimento', () => {
  it('guides and documents due tomorrow: one e-mail and one ring, with all of them', async () => {
    const o = await office()
    const c = await o.company('Padaria Central')
    const ana = await c.person([o.fiscal.id])
    await c.guide('DAS 12/2026', day(1), { amount: '123.45' })
    await c.guide('INSS 12/2026', day(1))
    await c.request('Extrato bancário', (await c.task('Fechamento', day(1), { status: 'BLOCKED' })).id)
    await c.guide('Vence hoje', day(0))
    await c.guide('Vence depois', day(2))

    await runDueReminders()
    await o.sendNow()

    expect(mails()).toHaveLength(1)
    const [mail] = mails()
    expect(mail.to).toBe(ana.email)
    expect(mail.subject).toContain(shown(day(1)))
    expect(mail.body).toContain('- Pagar: DAS 12/2026 — R$ 123,45')
    expect(mail.body).toContain('- Pagar: INSS 12/2026')
    expect(mail.body).toContain('- Enviar: Extrato bancário (Fechamento)')
    expect(mail.body).not.toContain('Vence hoje')
    expect(mail.body).not.toContain('Vence depois')
    const rings = await o.bell(ana.id)
    expect(rings).toHaveLength(1)
    expect(rings[0]).toMatchObject({ type: 'DUE_REMINDER', title: `3 vencimentos em ${shown(day(1))}`, link: '/portal/home', clientId: c.client.id })
    expect(maximizebot.sendWhatsApp).not.toHaveBeenCalled()
  })

  it('told once, even with the routine running again', async () => {
    const o = await office()
    const c = await o.company('Padaria Central')
    const ana = await c.person([o.fiscal.id])
    await c.guide('DAS', day(1))
    await Promise.all([runDueReminders(), runDueReminders()])
    await o.sendNow()
    await runDueReminders()
    await o.sendNow()
    expect(mails()).toHaveLength(1)
    expect(await o.bell(ana.id)).toHaveLength(1)
  })

  it('a due date moved by the office is reminded again, the day before the new one', async () => {
    const o = await office()
    const c = await o.company('Padaria Central')
    await c.person([o.fiscal.id])
    const guide = await c.guide('DAS', day(1))
    await runDueReminders()
    await prisma.protocol.update({ where: { id: guide.id }, data: { dueDate: day(6) } })
    await runDueReminders(new Date(Date.now() + 5 * 86_400_000))
    expect((await o.waiting()).map((n) => (n.payload as { metadata: { dueDate: string } }).metadata.dueDate).sort())
      .toEqual([day(1), day(1), day(6), day(6)].map((d) => d.toISOString().slice(0, 10)))
  })

  it('one item alone opens it: the guide, or the month of the document', async () => {
    const o = await office()
    const c = await o.company('Padaria Central')
    const [ana, bia] = [await c.person([o.fiscal.id]), await c.person([o.folha.id])]
    const guide = await c.guide('DAS', day(1))
    const task = await c.task('Folha', day(1), { departmentId: o.folha.id })
    await c.request('Ponto', task.id, 'REJECTED')
    await runDueReminders()
    await o.sendNow()
    expect(await o.bell(ana.id)).toMatchObject([{ title: `"DAS" vence em ${shown(day(1))}`, body: 'Padaria Central', link: `/portal/documents/${guide.id}`, protocolId: guide.id }])
    expect(await o.bell(bia.id)).toMatchObject([{ title: `Enviar "Ponto" até ${shown(day(1))}`, body: 'Padaria Central', link: `/portal/send?competence=2026-12&task=${task.id}`, taskId: task.id }])
    expect(mails().find((m) => m.to === ana.email)?.body).not.toContain('Ponto')
    expect(mails().find((m) => m.to === bia.email)?.body).not.toContain('DAS')
  })

  it('nothing to remind: paid, cancelled, not a payment, already sent, closed or internal task', async () => {
    const o = await office()
    const c = await o.company('Padaria Central')
    await c.person([o.fiscal.id])
    await c.guide('Paga', day(1), { paidAt: new Date() })
    await c.guide('Cancelada', day(1), { cancelledAt: new Date() })
    await c.guide('Contrato', day(1), { requiresPayment: false })
    await c.guide('Sem data', null)
    await c.request('Enviado', (await c.task('A', day(1))).id, 'UPLOADED')
    await c.request('De tarefa concluída', (await c.task('B', day(1), { status: 'DONE' })).id)
    await c.request('De tarefa interna', (await c.task('C', day(1), { visibleToClient: false })).id)
    await runDueReminders()
    expect(await o.waiting()).toEqual([])
  })

  it('what was solved between the routine and the sending is left out', async () => {
    const o = await office()
    const c = await o.company('Padaria Central')
    const ana = await c.person([o.fiscal.id])
    const [das, inss] = [await c.guide('DAS', day(1)), await c.guide('INSS', day(1))]
    await runDueReminders()
    await prisma.protocol.update({ where: { id: das.id }, data: { paidAt: new Date() } })
    await o.sendNow()
    expect(mails()[0].body).not.toContain('DAS')
    expect(await o.bell(ana.id)).toMatchObject([{ protocolId: inss.id }])
  })

  it('everything solved before the sending: silence', async () => {
    const o = await office()
    const c = await o.company('Padaria Central')
    const ana = await c.person([o.fiscal.id])
    await c.guide('DAS', day(1))
    await runDueReminders()
    await prisma.protocol.updateMany({ data: { paidAt: new Date() } })
    await o.sendNow()
    expect(mails()).toEqual([])
    expect(await o.bell(ana.id)).toEqual([])
    expect(await o.waiting()).toEqual([])
  })

  it('still waiting after the due date: old news, nothing goes out', async () => {
    const o = await office()
    const c = await o.company('Padaria Central')
    const ana = await c.person([o.fiscal.id])
    await c.guide('DAS', day(-1))
    await runDueReminders(new Date(Date.now() - 2 * 86_400_000))
    expect(await o.waiting()).toHaveLength(2)
    await o.sendNow()
    expect(mails()).toEqual([])
    expect(await o.bell(ana.id)).toEqual([])
  })

  it('the office switch holds the e-mail, never the bell', async () => {
    const o = await office({ dueReminder: false })
    const c = await o.company('Padaria Central')
    const ana = await c.person([o.fiscal.id])
    await c.guide('DAS', day(1))
    await runDueReminders()
    await o.sendNow()
    expect(mails()).toEqual([])
    expect(await o.bell(ana.id)).toHaveLength(1)
  })

  it('the e-mail refused does not hold the bell', async () => {
    const o = await office()
    const c = await o.company('Padaria Central')
    const ana = await c.person([o.fiscal.id])
    await c.guide('DAS', day(1))
    vi.mocked(mailer.sendEmail).mockRejectedValue(new Error('down'))
    await runDueReminders()
    await o.sendNow()
    expect(await o.bell(ana.id)).toHaveLength(1)
  })

  it('a deactivated company, a deactivated person and a suspended office hear nothing', async () => {
    const o = await office()
    const c = await o.company('Fechada')
    await c.person([o.fiscal.id])
    await c.guide('DAS', day(1))
    await prisma.client.update({ where: { id: c.client.id }, data: { isActive: false } })
    const d = await o.company('Aberta')
    const gone = await d.person([o.fiscal.id])
    await d.guide('DAS', day(1))
    await prisma.clientUser.update({ where: { id: gone.id }, data: { isActive: false } })
    await runDueReminders()
    await o.sendNow()
    expect(mails()).toEqual([])
    expect(await prisma.inAppNotification.count()).toBe(0)

    const s = await office()
    const e = await s.company('Suspensa')
    await e.person([s.fiscal.id])
    await e.guide('DAS', day(1))
    await prisma.organization.update({ where: { id: s.org.id }, data: { subscriptionStatus: 'SUSPENDED' } })
    await runDueReminders()
    expect(await s.waiting()).toEqual([])
  })

  it.each([{ subscriptionStatus: 'CANCELLED' as const }, { isActive: false }])('an office that left hears nothing: %o', async (state) => {
    const o = await office()
    const c = await o.company('Padaria Central')
    await c.person([o.fiscal.id])
    await c.guide('DAS', day(1))
    await prisma.organization.update({ where: { id: o.org.id }, data: state })
    await runDueReminders()
    expect(await o.waiting()).toEqual([])
  })

  it('an office suspended with the reminder still waiting: nothing goes out', async () => {
    const o = await office()
    const c = await o.company('Padaria Central')
    const ana = await c.person([o.fiscal.id])
    await c.guide('DAS', day(1))
    await runDueReminders()
    await prisma.organization.update({ where: { id: o.org.id }, data: { subscriptionStatus: 'SUSPENDED' } })
    await o.sendNow()
    expect(mails()).toEqual([])
    expect(await o.bell(ana.id)).toEqual([])
  })

  it('one company that fails does not hold the others, and the next try tells only the one left', async () => {
    const o = await office()
    const companies = [await o.company('Padaria Central'), await o.company('Mercado Sol')]
    for (const c of companies) { await c.person([o.fiscal.id]); await c.guide('DAS', day(1)) }
    vi.spyOn(queue, 'saveNotice').mockRejectedValueOnce(new Error('down'))
    await expect(runDueReminders()).rejects.toThrow('due reminders')
    expect(await o.waiting()).toHaveLength(2)
    await runDueReminders()
    const told = (await o.waiting()).map((n) => (n.payload as { clientId: string }).clientId)
    expect(told.sort()).toEqual(companies.flatMap((c) => [c.client.id, c.client.id]).sort())
  })

  it('an e-mail that fails for one person is tried again only for them', async () => {
    const o = await office()
    const c = await o.company('Padaria Central')
    const [ana, bia] = [await c.person([o.fiscal.id]), await c.person([o.fiscal.id])]
    await c.guide('DAS', day(1))
    let down = true
    vi.mocked(mailer.sendEmail).mockImplementation(async (to) => { if (to === ana.email && down) throw new Error('down') })
    await runDueReminders()
    await o.sendNow()
    down = false
    await prisma.pendingNotice.updateMany({ data: { nextAttemptAt: new Date(0) } })
    await o.sendNow()
    expect(mails().map((m) => m.to).sort()).toEqual([ana.email, ana.email, bia.email].sort())
    expect(await o.waiting()).toEqual([])
  })

  it('tomorrow is the one of Brasília: at 23h30 there it is already the next day in UTC', async () => {
    const o = await office()
    const c = await o.company('Padaria Central')
    await c.person([o.fiscal.id])
    await c.guide('DAS', new Date('2027-03-10'))
    await runDueReminders(new Date('2027-03-09T02:30:00Z')) // still the 8th
    expect(await o.waiting()).toEqual([])
    await runDueReminders(new Date('2027-03-10T02:30:00Z')) // the 9th
    expect(await o.waiting()).toHaveLength(2)
  })

  it('each office tells only its own clients, of its own items', async () => {
    const [o, other] = [await office(), await office()]
    const [a, b] = [await o.company('Padaria Central'), await other.company('Mercado Sol')]
    const [ana, bia] = [await a.person([o.fiscal.id]), await b.person([other.fiscal.id])]
    await a.guide('DAS da padaria', day(1))
    await b.guide('DAS do mercado', day(1))
    await runDueReminders()
    await o.sendNow()
    await other.sendNow()
    expect(mails()).toHaveLength(2)
    expect(mails().find((m) => m.to === ana.email)?.body).not.toContain('mercado')
    expect(mails().find((m) => m.to === bia.email)?.body).not.toContain('padaria')
  })

  it('the preview shows what the client will get, not the internal summary', async () => {
    const o = await office()
    const { rendered } = await previewTemplate(o.org.id, 'DUE_REMINDER', 'EMAIL')
    expect(rendered).toContain('- Pagar: ')
    expect(rendered).toContain('- Enviar: ')
    expect(rendered).not.toContain('crítico')
  })

  it('a guide stays with the client when its task is hidden: reminded, without pointing at the task', async () => {
    const o = await office()
    const c = await o.company('Padaria Central')
    const ana = await c.person([o.fiscal.id])
    const guide = await c.guide('DAS', day(1), { hiddenTask: true })
    await runDueReminders()
    await o.sendNow()
    expect(mails()[0].body).toContain('- Pagar: DAS')
    expect(mails()[0].body).not.toContain('Tarefa DAS')
    expect(await o.bell(ana.id)).toMatchObject([{ protocolId: guide.id, taskId: null }])
  })

  it('a long list is cut in the e-mail, saying how many are left', async () => {
    const o = await office()
    const c = await o.company('Padaria Central')
    await c.person([o.fiscal.id])
    for (let i = 1; i <= 23; i++) await c.guide(`Guia ${i}`, day(1))
    await runDueReminders()
    await o.sendNow()
    const { body } = mails()[0]
    expect(body.match(/- Pagar:/g)).toHaveLength(20)
    expect(body).toContain('- e mais 3, no portal')
  })

  it('two companies of the same person: one message for each, never mixed', async () => {
    const o = await office()
    const [a, b] = [await o.company('Padaria Central'), await o.company('Mercado Sol')]
    const ana = await a.person([o.fiscal.id])
    await grantClientAccess(ana.id, b.client.id, o.fiscal.id)
    await a.guide('DAS da padaria', day(1))
    await b.guide('DAS do mercado', day(1))
    await runDueReminders()
    await o.sendNow()
    expect(mails()).toHaveLength(2)
    for (const { body } of mails()) expect(body.includes('DAS da padaria')).toBe(!body.includes('DAS do mercado'))
    expect(await o.bell(ana.id)).toHaveLength(2)
  })

  it('old marks are thrown away', async () => {
    const o = await office()
    const c = await o.company('Padaria Central')
    await prisma.clientDueReminder.createMany({ data: [{ clientId: c.client.id, dueDate: day(-40) }, { clientId: c.client.id, dueDate: day(-5) }] })
    await runDueReminders()
    expect(await prisma.clientDueReminder.findMany({ select: { dueDate: true } })).toEqual([{ dueDate: day(-5) }])
  })
})
