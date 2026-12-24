import { describe, it, expect, vi, beforeEach } from 'vitest'
import { prisma } from '@/lib/prisma'
import {
  createTestPlan,
  createTestOrg,
  createTestUser,
  createTestClient,
  createTestBoard,
  createTestColumn,
  createTestTask,
  createTestDepartment,
  createTestClientUser,
  grantClientAccess,
} from '@/test/helpers'
import { runSlaDigest } from './sla-digest.cron'
import { createProtocol, registerView } from '@/modules/protocols/protocols.service'

vi.mock('@/lib/queue', () => ({ enqueueNotification: vi.fn().mockResolvedValue(undefined) }))

describe('runSlaDigest', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('enfileira digest pro assignee quando a task está em alerta', async () => {
    const { enqueueNotification } = await import('@/lib/queue')
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const assignee = await createTestUser(org.id, { role: 'ORG_MEMBER' })
    const client = await createTestClient(org.id)
    const board = await createTestBoard(org.id, client.id)
    const column = await createTestColumn(board.id)
    const task = await createTestTask(column.id, assignee.id)

    // dueDate = rótulo "2026-10-20" (meia-noite UTC); now = meio-dia BRT do dia 19, 1 dia antes
    // — dentro da janela crítica padrão (1 dia). Datas fixas (não Date.now()) pra não depender
    // do instante real de execução do teste frente ao limite de dia UTC vs. BRT.
    const dueDate = new Date(Date.UTC(2026, 9, 20))
    await prisma.task.update({ where: { id: task.id }, data: { dueDate, assigneeId: assignee.id } })

    await runSlaDigest(new Date(Date.UTC(2026, 9, 19, 15, 0, 0)))

    expect(enqueueNotification).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'SLA_DIGEST', userId: assignee.id }),
    )
  })

  it('não enfileira nada quando nenhuma task está em alerta', async () => {
    const { enqueueNotification } = await import('@/lib/queue')
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const user = await createTestUser(org.id, { role: 'ORG_MEMBER' })
    const client = await createTestClient(org.id)
    const board = await createTestBoard(org.id, client.id)
    const column = await createTestColumn(board.id)
    const task = await createTestTask(column.id, user.id)

    const farDueDate = new Date()
    farDueDate.setUTCDate(farDueDate.getUTCDate() + 60)
    await prisma.task.update({ where: { id: task.id }, data: { dueDate: farDueDate } })

    await runSlaDigest(new Date())

    expect(enqueueNotification).not.toHaveBeenCalled()
  })

  it('não enfileira nada quando slaDigestEnabled está desligado', async () => {
    const { enqueueNotification } = await import('@/lib/queue')
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    await prisma.notificationConfig.upsert({
      where: { organizationId: org.id },
      create: { organizationId: org.id, slaDigestEnabled: false },
      update: { slaDigestEnabled: false },
    })
    const user = await createTestUser(org.id, { role: 'ORG_MEMBER' })
    const client = await createTestClient(org.id)
    const board = await createTestBoard(org.id, client.id)
    const column = await createTestColumn(board.id)
    const task = await createTestTask(column.id, user.id)

    const dueDate = new Date()
    await prisma.task.update({ where: { id: task.id }, data: { dueDate } })

    await runSlaDigest(new Date())

    expect(enqueueNotification).not.toHaveBeenCalled()
  })

  it('cai para os admins/managers da org quando a task não tem assignee', async () => {
    const { enqueueNotification } = await import('@/lib/queue')
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const client = await createTestClient(org.id)
    const board = await createTestBoard(org.id, client.id)
    const column = await createTestColumn(board.id)
    const task = await createTestTask(column.id, admin.id) // sem assigneeId

    const dueDate = new Date()
    await prisma.task.update({ where: { id: task.id }, data: { dueDate } })

    await runSlaDigest(new Date())

    expect(enqueueNotification).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'SLA_DIGEST', userId: admin.id }),
    )
  })

  it('sem responsável ativo, vai para os admins e só para os gerentes do departamento da tarefa', async () => {
    const { enqueueNotification } = await import('@/lib/queue')
    const org = await createTestOrg((await createTestPlan()).id)
    const fiscal = await createTestDepartment(org.id, { name: 'Fiscal' })
    const folha = await createTestDepartment(org.id, { name: 'Folha' })
    const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const gerenteFiscal = await createTestUser(org.id, { role: 'ORG_MANAGER', departmentIds: [fiscal.id] })
    const gerenteFolha = await createTestUser(org.id, { role: 'ORG_MANAGER', departmentIds: [folha.id] })
    const client = await createTestClient(org.id)
    const column = await createTestColumn((await createTestBoard(org.id, client.id)).id)
    const task = await createTestTask(column.id, admin.id, { departmentId: fiscal.id }) // sem assignee
    await prisma.task.update({ where: { id: task.id }, data: { dueDate: new Date() } })

    await runSlaDigest(new Date())

    const recipients = vi.mocked(enqueueNotification).mock.calls.map((c) => c[0].userId)
    expect(recipients).toEqual(expect.arrayContaining([admin.id, gerenteFiscal.id]))
    expect(recipients).not.toContain(gerenteFolha.id)
  })

  it('não enfileira pro assignee desativado — cai pro fallback de admins ativos', async () => {
    const { enqueueNotification } = await import('@/lib/queue')
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const inactiveAssignee = await createTestUser(org.id, { role: 'ORG_MEMBER', isActive: false })
    const activeAdmin = await createTestUser(org.id, { role: 'ORG_ADMIN', isActive: true })
    const client = await createTestClient(org.id)
    const board = await createTestBoard(org.id, client.id)
    const column = await createTestColumn(board.id)
    const task = await createTestTask(column.id, activeAdmin.id)
    await prisma.task.update({ where: { id: task.id }, data: { dueDate: new Date(), assigneeId: inactiveAssignee.id } })

    await runSlaDigest(new Date())

    expect(enqueueNotification).not.toHaveBeenCalledWith(
      expect.objectContaining({ userId: inactiveAssignee.id }),
    )
    expect(enqueueNotification).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'SLA_DIGEST', userId: activeAdmin.id }),
    )
  })

  it('não usa admin desativado no fallback', async () => {
    const { enqueueNotification } = await import('@/lib/queue')
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const inactiveAdmin = await createTestUser(org.id, { role: 'ORG_ADMIN', isActive: false })
    const client = await createTestClient(org.id)
    const board = await createTestBoard(org.id, client.id)
    const column = await createTestColumn(board.id)
    const task = await createTestTask(column.id, inactiveAdmin.id) // sem assignee

    await prisma.task.update({ where: { id: task.id }, data: { dueDate: new Date() } })

    await runSlaDigest(new Date())

    expect(enqueueNotification).not.toHaveBeenCalled()
  })

  it('não enfileira nada pra organização inativa ou com assinatura suspensa', async () => {
    const { enqueueNotification } = await import('@/lib/queue')
    const plan = await createTestPlan()
    const suspendedOrg = await createTestOrg(plan.id, { subscriptionStatus: 'SUSPENDED' })
    const user = await createTestUser(suspendedOrg.id, { role: 'ORG_ADMIN' })
    const client = await createTestClient(suspendedOrg.id)
    const board = await createTestBoard(suspendedOrg.id, client.id)
    const column = await createTestColumn(board.id)
    const task = await createTestTask(column.id, user.id)
    await prisma.task.update({ where: { id: task.id }, data: { dueDate: new Date() } })

    await runSlaDigest(new Date())

    expect(enqueueNotification).not.toHaveBeenCalled()
  })

  it('provisiona NotificationConfig com defaults pra org que nunca configurou nada, garantindo que o worker de envio não descarte o job por falta de config', async () => {
    const { enqueueNotification } = await import('@/lib/queue')
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const user = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const client = await createTestClient(org.id)
    const board = await createTestBoard(org.id, client.id)
    const column = await createTestColumn(board.id)
    const task = await createTestTask(column.id, user.id)
    await prisma.task.update({ where: { id: task.id }, data: { dueDate: new Date() } })

    const before = await prisma.notificationConfig.findUnique({ where: { organizationId: org.id } })
    expect(before).toBeNull()

    await runSlaDigest(new Date())

    expect(enqueueNotification).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'SLA_DIGEST', userId: user.id }),
    )
    const after = await prisma.notificationConfig.findUnique({ where: { organizationId: org.id } })
    expect(after).not.toBeNull()
    expect(after?.slaDigestEnabled).toBe(true)
  })
})

describe('runSlaDigest — protocolos', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('inclui protocolo sem visualização dentro da janela de aviso no digest do assignee da task', async () => {
    const { enqueueNotification } = await import('@/lib/queue')
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const assignee = await createTestUser(org.id, { role: 'ORG_MEMBER' })
    const client = await createTestClient(org.id)
    const board = await createTestBoard(org.id, client.id)
    const column = await createTestColumn(board.id)
    const task = await createTestTask(column.id, assignee.id)
    await prisma.task.update({ where: { id: task.id }, data: { assigneeId: assignee.id } })
    const attachment = await prisma.attachment.create({
      data: { taskId: task.id, filename: 'guia.pdf', mimeType: 'application/pdf', size: 10, storageKey: 'k', uploadedBy: assignee.id },
    })
    const dueDate = new Date()
    dueDate.setUTCDate(dueDate.getUTCDate() + 1)
    await createProtocol(task.id, org.id, assignee.id, { title: 'Guia DARF', attachmentId: attachment.id, dueDate })

    await runSlaDigest(new Date())

    expect(enqueueNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'SLA_DIGEST',
        userId: assignee.id,
        metadata: expect.objectContaining({ taskListText: expect.stringContaining('Guia DARF') }),
      }),
    )
  })

  it('guia já paga pelo cliente não entra no digest nem expira', async () => {
    const { enqueueNotification } = await import('@/lib/queue')
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const assignee = await createTestUser(org.id, { role: 'ORG_MEMBER' })
    const client = await createTestClient(org.id)
    const board = await createTestBoard(org.id, client.id)
    const column = await createTestColumn(board.id)
    const task = await createTestTask(column.id, assignee.id)
    await prisma.task.update({ where: { id: task.id }, data: { assigneeId: assignee.id } })
    const dueDate = new Date()
    dueDate.setUTCDate(dueDate.getUTCDate() - 2)
    const p = await createProtocol(task.id, org.id, assignee.id, { title: 'Guia FGTS paga', content: 'x', dueDate })
    await prisma.protocol.update({ where: { id: p.id }, data: { requiresPayment: true, amount: '10', paidAt: new Date(), paidAmount: '10' } })

    await runSlaDigest(new Date())

    const digestCalls = vi.mocked(enqueueNotification).mock.calls.filter(([j]) => j.event === 'SLA_DIGEST')
    expect(JSON.stringify(digestCalls)).not.toContain('Guia FGTS paga')
    expect((await prisma.protocol.findUniqueOrThrow({ where: { id: p.id } })).status).toBe('SENT')
  })

  it('marca protocolo vencido como EXPIRED e inclui no digest com a tag de vencido', async () => {
    const { enqueueNotification } = await import('@/lib/queue')
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const client = await createTestClient(org.id)
    const board = await createTestBoard(org.id, client.id)
    const column = await createTestColumn(board.id)
    const task = await createTestTask(column.id, admin.id)
    const attachment = await prisma.attachment.create({
      data: { taskId: task.id, filename: 'guia.pdf', mimeType: 'application/pdf', size: 10, storageKey: 'k', uploadedBy: admin.id },
    })
    // Datas fixas (não Date.now()) pra não depender do instante real de execução frente ao
    // limite de dia UTC vs. BRT — vence 2 dias antes de "now", seguramente no passado em BRT.
    const past = new Date(Date.UTC(2026, 9, 18))
    const protocol = await createProtocol(task.id, org.id, admin.id, { title: 'Guia vencida', attachmentId: attachment.id, dueDate: past })

    await runSlaDigest(new Date(Date.UTC(2026, 9, 20, 11, 0, 0)))

    expect((await prisma.protocol.findUniqueOrThrow({ where: { id: protocol.id } })).status).toBe('EXPIRED')
    expect(enqueueNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ taskListText: expect.stringContaining('vencido sem visualização') }),
      }),
    )
  })

  it('dateLabel do protocolo no digest não sofre off-by-one de fuso (rótulo UTC, não BRT)', async () => {
    const { enqueueNotification } = await import('@/lib/queue')
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const assignee = await createTestUser(org.id, { role: 'ORG_MEMBER' })
    const client = await createTestClient(org.id)
    const board = await createTestBoard(org.id, client.id)
    const column = await createTestColumn(board.id)
    const task = await createTestTask(column.id, assignee.id)
    await prisma.task.update({ where: { id: task.id }, data: { assigneeId: assignee.id } })
    const attachment = await prisma.attachment.create({
      data: { taskId: task.id, filename: 'guia.pdf', mimeType: 'application/pdf', size: 10, storageKey: 'k', uploadedBy: assignee.id },
    })
    // dueDate = rótulo "20/10/2026" (meia-noite UTC); formatar com fuso BRT mostraria "19/10/2026".
    const dueDate = new Date(Date.UTC(2026, 9, 20))
    await createProtocol(task.id, org.id, assignee.id, { title: 'Guia DARF', attachmentId: attachment.id, dueDate })

    await runSlaDigest(new Date(Date.UTC(2026, 9, 19, 11, 0, 0)))

    expect(enqueueNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ taskListText: expect.stringContaining('20/10/2026') }),
      }),
    )
  })

  it('não inclui protocolo já visualizado no digest', async () => {
    const { enqueueNotification } = await import('@/lib/queue')
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const client = await createTestClient(org.id)
    const department = await createTestDepartment(org.id)
    const board = await createTestBoard(org.id, client.id)
    const column = await createTestColumn(board.id)
    const task = await createTestTask(column.id, admin.id, { departmentId: department.id })
    const { clientUser } = await createTestClientUser(org.id)
    await grantClientAccess(clientUser.id, client.id, department.id)
    const attachment = await prisma.attachment.create({
      data: { taskId: task.id, filename: 'guia.pdf', mimeType: 'application/pdf', size: 10, storageKey: 'k', uploadedBy: admin.id },
    })
    const dueDate = new Date()
    dueDate.setUTCDate(dueDate.getUTCDate() + 1)
    const protocol = await createProtocol(task.id, org.id, admin.id, { title: 'Já visto', attachmentId: attachment.id, dueDate })
    await registerView(protocol.id, org.id, clientUser.id, '1.2.3.4', 'ua')

    await runSlaDigest(new Date())

    expect(enqueueNotification).not.toHaveBeenCalledWith(
      expect.objectContaining({ metadata: expect.objectContaining({ taskListText: expect.stringContaining('Já visto') }) }),
    )
  })

  it('expira protocolo vencido mesmo com slaDigestEnabled desligado — expiração não é uma função do email', async () => {
    const { enqueueNotification } = await import('@/lib/queue')
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    await prisma.notificationConfig.upsert({
      where: { organizationId: org.id },
      create: { organizationId: org.id, slaDigestEnabled: false },
      update: { slaDigestEnabled: false },
    })
    const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const client = await createTestClient(org.id)
    const board = await createTestBoard(org.id, client.id)
    const column = await createTestColumn(board.id)
    const task = await createTestTask(column.id, admin.id)
    const attachment = await prisma.attachment.create({
      data: { taskId: task.id, filename: 'guia.pdf', mimeType: 'application/pdf', size: 10, storageKey: 'k', uploadedBy: admin.id },
    })
    // Datas fixas, mesmo motivo do teste acima.
    const past = new Date(Date.UTC(2026, 9, 18))
    const protocol = await createProtocol(task.id, org.id, admin.id, { title: 'x', attachmentId: attachment.id, dueDate: past })

    await runSlaDigest(new Date(Date.UTC(2026, 9, 20, 11, 0, 0)))

    expect((await prisma.protocol.findUniqueOrThrow({ where: { id: protocol.id } })).status).toBe('EXPIRED')
    expect(enqueueNotification).not.toHaveBeenCalled() // digest desligado, mas expiração aconteceu
  })
})

describe('runSlaDigest — recorrentes não geradas', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  async function setupFailure(digestEnabled: boolean) {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const manager = await createTestUser(org.id, { role: 'ORG_MANAGER' })
    const member = await createTestUser(org.id, { role: 'ORG_MEMBER' })
    const dept = await createTestDepartment(org.id)
    await prisma.userDepartment.create({ data: { userId: manager.id, departmentId: dept.id } })
    const client = await createTestClient(org.id, { name: 'ACME' })
    await prisma.clientAssignment.create({ data: { clientId: client.id, departmentId: dept.id, userId: admin.id } })
    const template = await prisma.recurringTaskTemplate.create({
      data: { organizationId: org.id, departmentId: dept.id, title: 'DAS mensal', periodicity: 'MONTHLY', dueDayOfPeriod: 10, generationDayOfPeriod: 1 },
    })
    await prisma.recurringTaskAssignment.create({ data: { templateId: template.id, clientId: client.id } })
    await prisma.recurringGenerationLog.create({
      data: {
        templateId: template.id, clientId: client.id, competence: new Date(Date.UTC(2026, 9, 1)), duePeriod: '2026-11',
        status: 'FAILED', errorMessage: 'O departamento X não atende mais o cliente ACME.',
      },
    })
    await prisma.notificationConfig.create({ data: { organizationId: org.id, slaDigestEnabled: digestEnabled } })
    return { org, admin, manager, member }
  }

  it('lista a falha no topo do resumo de admins e gerentes', async () => {
    const { enqueueNotification } = await import('@/lib/queue')
    const { admin, manager, member } = await setupFailure(true)

    await runSlaDigest(new Date(Date.UTC(2026, 9, 19, 15, 0, 0)))

    const calls = vi.mocked(enqueueNotification).mock.calls.map((c) => c[0])
    const recipients = calls.map((c) => c.userId)
    expect(recipients).toEqual(expect.arrayContaining([admin.id, manager.id]))
    expect(recipients).not.toContain(member.id)
    const adminCall = calls.find((c) => c.userId === admin.id)!
    expect((adminCall.metadata.taskListText ?? '').split('\n')[0]).toBe(
      '- [recorrente não gerada] DAS mensal (ACME) — vencimento 11/2026: O departamento X não atende mais o cliente ACME.',
    )
  })

  it('o gerente só recebe a falha de cliente que ele acompanha', async () => {
    const { enqueueNotification } = await import('@/lib/queue')
    const { org, admin, manager } = await setupFailure(true)
    const outsider = await createTestUser(org.id, { role: 'ORG_MANAGER' })

    await runSlaDigest(new Date(Date.UTC(2026, 9, 19, 15, 0, 0)))

    const recipients = vi.mocked(enqueueNotification).mock.calls.map((c) => c[0].userId)
    expect(recipients.sort()).toEqual([admin.id, manager.id].sort())
    expect(recipients).not.toContain(outsider.id)
  })

  it('não envia nada com o resumo desligado', async () => {
    const { enqueueNotification } = await import('@/lib/queue')
    await setupFailure(false)

    await runSlaDigest(new Date(Date.UTC(2026, 9, 19, 15, 0, 0)))

    expect(enqueueNotification).not.toHaveBeenCalled()
  })
})

describe('runSlaDigest — falha sem como reprocessar', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('não entra no resumo quando o cliente foi desativado', async () => {
    const { enqueueNotification } = await import('@/lib/queue')
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const dept = await createTestDepartment(org.id)
    const client = await createTestClient(org.id, { name: 'Antiga', isActive: false })
    const template = await prisma.recurringTaskTemplate.create({
      data: { organizationId: org.id, departmentId: dept.id, title: 'DAS', periodicity: 'MONTHLY', dueDayOfPeriod: 10, generationDayOfPeriod: 1 },
    })
    await prisma.recurringTaskAssignment.create({ data: { templateId: template.id, clientId: client.id } })
    await prisma.recurringGenerationLog.create({
      data: { templateId: template.id, clientId: client.id, competence: new Date(Date.UTC(2026, 9, 1)), duePeriod: '2026-11', status: 'FAILED', errorMessage: 'x' },
    })
    await prisma.notificationConfig.create({ data: { organizationId: org.id, slaDigestEnabled: true } })

    await runSlaDigest(new Date(Date.UTC(2026, 9, 19, 15, 0, 0)))

    expect(enqueueNotification).not.toHaveBeenCalled()
  })
})
