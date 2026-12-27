import { describe, it, expect, vi, beforeEach } from 'vitest'
import { prisma } from '@/lib/prisma'
import * as maximizebot from '@/lib/maximizebot'
import * as mailer from '@/lib/mailer'
import { deliverNow } from '@/test/notice-helpers'
import { logger } from '@/lib/logger'
import type { NotificationJob } from '@/lib/queue'
import {
  createTestPlan,
  createTestOrg,
  createTestUser,
  createTestClient,
  createTestBoard,
  createTestColumn,
  createTestTask,
  createTestPortalRecipient,
} from '@/test/helpers'

vi.mock('@/lib/maximizebot', () => ({ sendWhatsApp: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/mailer', () => ({ sendEmail: vi.fn().mockResolvedValue(undefined) }))

async function setup(taskMoved: boolean) {
  const plan = await createTestPlan()
  const org = await createTestOrg(plan.id)
  const user = await createTestUser(org.id)
  const client = await createTestClient(org.id)
  await prisma.client.update({ where: { id: client.id }, data: { whatsapp: '5511999999999' } })
  const board = await createTestBoard(org.id, client.id)
  const column = await createTestColumn(board.id)
  const task = await createTestTask(column.id, user.id)
  await createTestPortalRecipient(org.id, client.id, task.departmentId, '5511999999999')

  await prisma.notificationConfig.create({
    data: {
      organizationId: org.id,
      whatsappEnabled: true,
      emailEnabled: true,
      taskMoved,
      maximizebotToken: 'Bearer fake-token',
    },
  })

  return { org, client, task }
}

describe('deliverNotification — Column.notifyClient forceChannels', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('sends TASK_MOVED even when config.taskMoved is off, when forceChannels is present', async () => {
    const { org, client, task } = await setup(false)

    const job: { data: NotificationJob } = {
      data: {
        event: 'TASK_MOVED',
        organizationId: org.id,
        clientId: client.id,
        taskId: task.id,
        forceChannels: ['WHATSAPP', 'EMAIL'],
        metadata: { taskTitle: task.title, fromColumn: 'A', toColumn: 'B' },
      },
    }

    await deliverNow(job.data)

    expect(maximizebot.sendWhatsApp).toHaveBeenCalledTimes(1)
    const logs = await prisma.notificationLog.findMany({ where: { taskId: task.id, event: 'TASK_MOVED' } })
    expect(logs.some((l) => l.channel === 'WHATSAPP' && l.status === 'SENT')).toBe(true)
  })

  it('PROTOCOL_CREATED interpola o título do protocolo na mensagem (não manda {{protocolTitle}} vazio)', async () => {
    const { org, client, task } = await setup(false)

    const job: { data: NotificationJob } = {
      data: {
        event: 'PROTOCOL_CREATED',
        organizationId: org.id,
        clientId: client.id,
        taskId: task.id,
        forceChannels: ['WHATSAPP'],
        metadata: { protocolTitle: 'Guia DARF outubro/2026' },
      },
    }

    await deliverNow(job.data)

    expect(maximizebot.sendWhatsApp).toHaveBeenCalledTimes(1)
    const sentBody = (maximizebot.sendWhatsApp as ReturnType<typeof vi.fn>).mock.calls[0][1].body as string
    expect(sentBody).toContain('Guia DARF outubro/2026')
  })

  it('PROTOCOL_UPDATED goes out with its own text, and follows the "protocolCreated" switch', async () => {
    const { org, client, task } = await setup(false)
    const data: NotificationJob = {
      event: 'PROTOCOL_UPDATED', organizationId: org.id, clientId: client.id, taskId: task.id,
      metadata: { protocolTitle: 'Guia DAS', paymentInfo: '\nValor: R$ 12,00' },
    }
    await prisma.notificationConfig.update({ where: { organizationId: org.id }, data: { protocolCreated: false } })
    await deliverNow(data)
    expect(maximizebot.sendWhatsApp).not.toHaveBeenCalled()

    await prisma.notificationConfig.update({ where: { organizationId: org.id }, data: { protocolCreated: true } })
    await deliverNow(data)
    expect(maximizebot.sendWhatsApp).toHaveBeenCalledTimes(1)
    const body = (maximizebot.sendWhatsApp as ReturnType<typeof vi.fn>).mock.calls[0][1].body as string
    expect(body).toContain('*Guia DAS* foi atualizado.\nValor: R$ 12,00')
  })

  it('an event this version does not know is an error (kept for another try), not a notice switched off', async () => {
    const { org, client, task } = await setup(false)
    const fromNewerApi = JSON.parse(JSON.stringify({ event: 'EVENT_OF_A_NEWER_VERSION', organizationId: org.id, clientId: client.id, taskId: task.id, metadata: {} }))
    await expect(deliverNow(fromNewerApi)).rejects.toThrow('EVENT_OF_A_NEWER_VERSION')
  })

  it('does nothing for TASK_MOVED when config.taskMoved is off and no forceChannels is present (no behavior change)', async () => {
    const { org, client, task } = await setup(false)

    const job: { data: NotificationJob } = {
      data: {
        event: 'TASK_MOVED',
        organizationId: org.id,
        clientId: client.id,
        taskId: task.id,
        metadata: { taskTitle: task.title, fromColumn: 'A', toColumn: 'B' },
      },
    }

    await deliverNow(job.data)

    expect(maximizebot.sendWhatsApp).not.toHaveBeenCalled()
    const logs = await prisma.notificationLog.findMany({ where: { taskId: task.id, event: 'TASK_MOVED' } })
    expect(logs).toHaveLength(0)
  })

  it('still sends TASK_MOVED normally when config.taskMoved is on (existing behavior preserved)', async () => {
    const { org, client, task } = await setup(true)

    const job: { data: NotificationJob } = {
      data: {
        event: 'TASK_MOVED',
        organizationId: org.id,
        clientId: client.id,
        taskId: task.id,
        metadata: { taskTitle: task.title, fromColumn: 'A', toColumn: 'B' },
      },
    }

    await deliverNow(job.data)

    expect(maximizebot.sendWhatsApp).toHaveBeenCalledTimes(1)
  })
})

describe('deliverNotification — TASK_BLOCKED respeita config.taskBlocked', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  async function setupTaskBlocked(taskBlocked: boolean) {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const user = await createTestUser(org.id)
    const client = await createTestClient(org.id)
    await prisma.client.update({ where: { id: client.id }, data: { whatsapp: '5511999999999' } })
    const board = await createTestBoard(org.id, client.id)
    const column = await createTestColumn(board.id)
    const task = await createTestTask(column.id, user.id)
    await createTestPortalRecipient(org.id, client.id, task.departmentId, '5511999999999')

    await prisma.notificationConfig.create({
      data: {
        organizationId: org.id,
        whatsappEnabled: true,
        emailEnabled: true,
        taskBlocked,
        maximizebotToken: 'Bearer fake-token',
      },
    })

    return { org, client, task }
  }

  it('envia TASK_BLOCKED quando config.taskBlocked está ligado', async () => {
    const { org, client, task } = await setupTaskBlocked(true)

    await deliverNow({ event: 'TASK_BLOCKED', organizationId: org.id, clientId: client.id, taskId: task.id, metadata: {} })

    expect(maximizebot.sendWhatsApp).toHaveBeenCalledTimes(1)
    const logs = await prisma.notificationLog.findMany({ where: { taskId: task.id, event: 'TASK_BLOCKED' } })
    expect(logs.some((l) => l.channel === 'WHATSAPP' && l.status === 'SENT')).toBe(true)
  })

  it('não envia nada quando config.taskBlocked está desligado — nunca usa forceChannels pra contornar', async () => {
    const { org, client, task } = await setupTaskBlocked(false)

    await deliverNow({ event: 'TASK_BLOCKED', organizationId: org.id, clientId: client.id, taskId: task.id, metadata: {} })

    expect(maximizebot.sendWhatsApp).not.toHaveBeenCalled()
    const logs = await prisma.notificationLog.findMany({ where: { taskId: task.id, event: 'TASK_BLOCKED' } })
    expect(logs).toHaveLength(0)
  })
})

describe('deliverNotification — WhatsApp respeita visibleToClient (igual ao branch de EMAIL)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('não envia WhatsApp pra uma tarefa marcada como controle interno (visibleToClient=false)', async () => {
    const { org, client, task } = await setup(true)
    await prisma.task.update({ where: { id: task.id }, data: { visibleToClient: false } })

    await deliverNow({
      event: 'TASK_MOVED',
      organizationId: org.id,
      clientId: client.id,
      taskId: task.id,
      metadata: { taskTitle: task.title, fromColumn: 'A', toColumn: 'B' },
    })

    expect(maximizebot.sendWhatsApp).not.toHaveBeenCalled()
    const logs = await prisma.notificationLog.findMany({ where: { taskId: task.id, event: 'TASK_MOVED', channel: 'WHATSAPP' } })
    expect(logs).toHaveLength(0)
  })

  it('envia WhatsApp normalmente quando visibleToClient=true (comportamento preservado)', async () => {
    const { org, client, task } = await setup(true)

    await deliverNow({
      event: 'TASK_MOVED',
      organizationId: org.id,
      clientId: client.id,
      taskId: task.id,
      metadata: { taskTitle: task.title, fromColumn: 'A', toColumn: 'B' },
    })

    expect(maximizebot.sendWhatsApp).toHaveBeenCalledTimes(1)
    const logs = await prisma.notificationLog.findMany({ where: { taskId: task.id, event: 'TASK_MOVED', channel: 'WHATSAPP' } })
    expect(logs.some((l) => l.status === 'SENT')).toBe(true)
  })
})

describe('deliverNotification — SLA_DIGEST por usuário', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('envia por EMAIL e WHATSAPP quando o usuário tem phone e a org tem WhatsApp configurado', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    await prisma.notificationConfig.upsert({
      where: { organizationId: org.id },
      create: { organizationId: org.id, whatsappEnabled: true, maximizebotToken: 'Bearer test-token', slaDigestEnabled: true },
      update: { whatsappEnabled: true, maximizebotToken: 'Bearer test-token', slaDigestEnabled: true },
    })
    const user = await createTestUser(org.id, { role: 'ORG_ADMIN', phone: '5511999999999' })

    await deliverNow({
      event: 'SLA_DIGEST',
      organizationId: org.id,
      recipientType: 'USER',
      userId: user.id,
      metadata: { taskCount: '2', criticalCount: '1', taskListText: '- Tarefa X — crítico' },
    })

    const logs = await prisma.notificationLog.findMany({ where: { organizationId: org.id, event: 'SLA_DIGEST' } })
    expect(logs.map((l) => l.channel).sort()).toEqual(['EMAIL', 'WHATSAPP'])
  })

  it('envia só por EMAIL quando o usuário não tem phone cadastrado', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    await prisma.notificationConfig.upsert({
      where: { organizationId: org.id },
      create: { organizationId: org.id, whatsappEnabled: true, maximizebotToken: 'Bearer test-token' },
      update: { whatsappEnabled: true, maximizebotToken: 'Bearer test-token' },
    })
    const user = await createTestUser(org.id, { role: 'ORG_ADMIN' }) // sem phone

    await deliverNow({
      event: 'SLA_DIGEST',
      organizationId: org.id,
      recipientType: 'USER',
      userId: user.id,
      metadata: { taskCount: '1', criticalCount: '0', taskListText: '- Tarefa Y — atenção' },
    })

    const logs = await prisma.notificationLog.findMany({ where: { organizationId: org.id, event: 'SLA_DIGEST' } })
    expect(logs.map((l) => l.channel)).toEqual(['EMAIL'])
  })

  it('não envia nada pra um usuário desativado, mesmo com phone e WhatsApp configurados', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    await prisma.notificationConfig.upsert({
      where: { organizationId: org.id },
      create: { organizationId: org.id, whatsappEnabled: true, maximizebotToken: 'Bearer test-token' },
      update: { whatsappEnabled: true, maximizebotToken: 'Bearer test-token' },
    })
    const user = await createTestUser(org.id, { role: 'ORG_ADMIN', phone: '5511999999999', isActive: false })

    await deliverNow({
      event: 'SLA_DIGEST',
      organizationId: org.id,
      recipientType: 'USER',
      userId: user.id,
      metadata: { taskCount: '1', criticalCount: '0', taskListText: '- Tarefa Z — atenção' },
    })

    const logs = await prisma.notificationLog.findMany({ where: { organizationId: org.id, event: 'SLA_DIGEST' } })
    expect(logs).toHaveLength(0)
  })
})

describe('deliverNotification — eventos USER pré-existentes nunca ganham WHATSAPP de volta', () => {
  it('TASK_COMMENT_ADDED continua só por EMAIL mesmo com WhatsApp da org configurado e usuário com phone', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    await prisma.notificationConfig.upsert({
      where: { organizationId: org.id },
      create: { organizationId: org.id, whatsappEnabled: true, maximizebotToken: 'Bearer test-token', commentAdded: true },
      update: { whatsappEnabled: true, maximizebotToken: 'Bearer test-token', commentAdded: true },
    })
    const user = await createTestUser(org.id, { role: 'ORG_ADMIN', phone: '5511999999999' })

    await deliverNow({
      event: 'TASK_COMMENT_ADDED',
      organizationId: org.id,
      recipientType: 'USER',
      userId: user.id,
      metadata: { taskTitle: 'Tarefa X', commentText: 'oi', commentAuthorName: 'Fulano' },
    })

    const logs = await prisma.notificationLog.findMany({ where: { organizationId: org.id, event: 'TASK_COMMENT_ADDED' } })
    expect(logs.map((l) => l.channel)).toEqual(['EMAIL'])
  })
})

describe('deliverNotification — falha no envio aparece no log da aplicação, não só no banco', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('cliente: registra logger.warn com evento, canal e motivo (sem o número do destinatário)', async () => {
    const warn = vi.spyOn(logger, 'warn')
    const { org, client, task } = await setup(true)
    vi.mocked(maximizebot.sendWhatsApp).mockRejectedValueOnce(new Error('Request failed with status code 401'))

    await deliverNow({
      event: 'TASK_MOVED',
      organizationId: org.id,
      clientId: client.id,
      taskId: task.id,
      metadata: { taskTitle: task.title, fromColumn: 'A', toColumn: 'B' },
    })

    const call = warn.mock.calls.find(([, msg]) => msg === 'Falha ao enviar notificação')
    expect(call).toBeDefined()
    expect(call![0]).toMatchObject({
      organizationId: org.id,
      event: 'TASK_MOVED',
      channel: 'WHATSAPP',
      reason: 'Request failed with status code 401',
    })
    expect(JSON.stringify(call![0])).not.toContain('5511999999999')
  })

  it('usuário do escritório: registra logger.warn quando o e-mail falha', async () => {
    const warn = vi.spyOn(logger, 'warn')
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    await prisma.notificationConfig.upsert({
      where: { organizationId: org.id },
      create: { organizationId: org.id, slaDigestEnabled: true },
      update: { slaDigestEnabled: true },
    })
    const user = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    vi.mocked(mailer.sendEmail).mockRejectedValueOnce(new Error('API key is invalid'))

    await deliverNow({
      event: 'SLA_DIGEST',
      organizationId: org.id,
      recipientType: 'USER',
      userId: user.id,
      metadata: { taskCount: '1', criticalCount: '0', taskListText: '- X' },
    })

    const call = warn.mock.calls.find(([, msg]) => msg === 'Falha ao enviar notificação')
    expect(call?.[0]).toMatchObject({ organizationId: org.id, event: 'SLA_DIGEST', channel: 'EMAIL', reason: 'API key is invalid' })
  })
})

describe('deliverNotification — o que o emissor manda chega ao texto', () => {
  beforeEach(() => { vi.clearAllMocks() })

  it('DOCUMENT_REJECTED diz qual documento foi recusado', async () => {
    const { org, client, task } = await setup(false)
    await deliverNow({
      event: 'DOCUMENT_REJECTED', organizationId: org.id, clientId: client.id, taskId: task.id,
      metadata: { taskTitle: task.title, documentName: 'Extrato de outubro', rejectionReason: 'Ilegível' },
    })
    const sentBody = (maximizebot.sendWhatsApp as ReturnType<typeof vi.fn>).mock.calls[0][1].body as string
    expect(sentBody).toContain('Extrato de outubro')
  })

  it('RECURRING_GENERATION_FAILED diz qual recorrente falhou e por quê', async () => {
    const org = await createTestOrg((await createTestPlan()).id)
    await prisma.notificationConfig.create({ data: { organizationId: org.id, emailEnabled: true } })
    const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    await deliverNow({
      event: 'RECURRING_GENERATION_FAILED', organizationId: org.id, recipientType: 'USER', userId: admin.id,
      metadata: { templateTitle: 'ICMS mensal', errorMessage: 'Cliente sem departamento' },
    })
    const [, subject, text] = (mailer.sendEmail as ReturnType<typeof vi.fn>).mock.calls[0] as [string, string, string]
    expect(`${subject} ${text}`).toContain('ICMS mensal')
    expect(text).toContain('Cliente sem departamento')
  })
})
