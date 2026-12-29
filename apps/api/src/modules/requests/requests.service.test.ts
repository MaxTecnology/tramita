import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { prisma } from '@/lib/prisma'
import { redis } from '@/lib/redis'
import {
  createTestPlan,
  createTestOrg,
  createTestUser,
  createTestClient,
  createTestDepartment,
  createTestClientUser,
  grantClientAccess,
  serveClientDepartment,
  createTestRequest,
} from '@/test/helpers'
import * as queue from '@/lib/queue'
import * as inbox from '@/modules/inbox/inbox.service'
import {
  createRequest,
  listRequestsForOrg,
  listRequestsForClient,
  getRequestById,
  cancelRequest,
  approveRequest,
  rejectRequest,
  countPendingRequests,
  markNeedsInfo,
  cancelApprovedRequest,
} from './requests.service'
import { createBoard } from '@/modules/boards/boards.service'
import { createProcessTemplate } from '@/modules/process-templates/process-templates.service'

beforeEach(() => {
  vi.spyOn(queue, 'enqueueNotification').mockResolvedValue(undefined)
})

afterEach(() => vi.restoreAllMocks())

// The notices to the office written together with the request
const told = async (organizationId: string) =>
  (await prisma.pendingNotice.findMany({ where: { organizationId } })).map((n) => n.payload as { event?: string; userId?: string }).filter((n) => n.event === 'REQUEST_CREATED')

describe('createRequest', () => {
  it('cria a request como PENDING e notifica só o responsável do departamento', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const responsible = await createTestUser(org.id, { role: 'ORG_MEMBER' })
    await createTestUser(org.id, { role: 'ORG_ADMIN' }) // não é responsável → não recebe
    await createTestUser(org.id, { role: 'ORG_MANAGER' }) // idem
    const client = await createTestClient(org.id)
    const department = await createTestDepartment(org.id)
    await serveClientDepartment(client.id, department.id, responsible.id)

    const request = await createTestRequest(org.id, client.id, { title: 'Abertura de LTDA', departmentId: department.id })

    expect(request.status).toBe('PENDING')
    expect(request.clientId).toBe(client.id)
    expect((await told(org.id)).map((n) => n.userId)).toEqual([responsible.id])
  })

  it('lança 404 se o cliente não pertence à org', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const otherOrg = await createTestOrg(plan.id, { slug: 'other-org' })
    const client = await createTestClient(otherOrg.id)

    await expect(createTestRequest(org.id, client.id, { title: 'X' })).rejects.toMatchObject({ statusCode: 404 })
  })

  it('lança 404 se o departmentId pertence a outra organização', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const otherOrg = await createTestOrg(plan.id, { slug: 'other-org-dept' })
    const client = await createTestClient(org.id)
    const departmentOfOther = await createTestDepartment(otherOrg.id)

    await expect(
      createTestRequest(org.id, client.id, { title: 'X', departmentId: departmentOfOther.id }),
    ).rejects.toMatchObject({ statusCode: 404 })
  })
})

describe('listRequestsForOrg / listRequestsForClient / getRequestById', () => {
  it('lista requests da org e filtra por status', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const client = await createTestClient(org.id)
    await createTestRequest(org.id, client.id, { title: 'Pedido 1' })
    const r2 = await createTestRequest(org.id, client.id, { title: 'Pedido 2' })
    await cancelRequest(r2.id, org.id, client.id)

    const all = await listRequestsForOrg(org.id)
    expect(all).toHaveLength(2)

    const onlyCancelled = await listRequestsForOrg(org.id, { status: 'CANCELLED' })
    expect(onlyCancelled).toHaveLength(1)
    expect(onlyCancelled[0].title).toBe('Pedido 2')
  })

  it('brings the name of the process model the client chose (the approval says what will open)', async () => {
    const org = await createTestOrg((await createTestPlan()).id)
    const client = await createTestClient(org.id)
    const template = await prisma.processTemplate.create({ data: { organizationId: org.id, name: 'Abertura de empresa' } })
    const r = await createTestRequest(org.id, client.id, { title: 'Abrir empresa' })
    await prisma.request.update({ where: { id: r.id }, data: { processTemplateId: template.id } })
    const [listed] = await listRequestsForOrg(org.id)
    expect(listed.processTemplate).toEqual({ id: template.id, name: 'Abertura de empresa' })
  })

  it('cliente só vê as próprias requests', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const clientA = await createTestClient(org.id, { name: 'a@test.com' })
    const clientB = await createTestClient(org.id, { name: 'b@test.com' })
    await createTestRequest(org.id, clientA.id, { title: 'Da A' })
    await createTestRequest(org.id, clientB.id, { title: 'Da B' })

    const result = await listRequestsForClient(org.id, clientA.id)
    expect(result).toHaveLength(1)
    expect(result[0].title).toBe('Da A')
  })

  it('getRequestById lança 404 quando clientId não é o dono', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const clientA = await createTestClient(org.id, { name: 'a2@test.com' })
    const clientB = await createTestClient(org.id, { name: 'b2@test.com' })
    const request = await createTestRequest(org.id, clientA.id, { title: 'Da A' })

    await expect(getRequestById(request.id, org.id, clientB.id)).rejects.toMatchObject({ statusCode: 404 })
  })
})

describe('cancelRequest', () => {
  it('cancela uma request PENDING', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const client = await createTestClient(org.id)
    const request = await createTestRequest(org.id, client.id, { title: 'Pedido' })

    const cancelled = await cancelRequest(request.id, org.id, client.id)
    expect(cancelled.status).toBe('CANCELLED')
  })

  it('grava cancelledByType CLIENT e cancelledById do cliente que cancelou', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const client = await createTestClient(org.id)
    const request = await createTestRequest(org.id, client.id, { title: 'Pedido' })

    const cancelled = await cancelRequest(request.id, org.id, client.id)

    expect(cancelled.cancelledByType).toBe('CLIENT')
    expect(cancelled.cancelledById).toBe(client.id)
  })

  it('lança 422 ao tentar cancelar uma request já cancelada', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const client = await createTestClient(org.id)
    const request = await createTestRequest(org.id, client.id, { title: 'Pedido' })
    await cancelRequest(request.id, org.id, client.id)

    await expect(cancelRequest(request.id, org.id, client.id)).rejects.toMatchObject({ statusCode: 422 })
  })
})

describe('approveRequest', () => {
  it('mode NEW_BOARD cria board com 3 colunas padrão e task na primeira coluna', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const client = await createTestClient(org.id)
    const request = await createTestRequest(org.id, client.id, { title: 'Abertura de LTDA', description: 'Detalhes' })

    const approved = await approveRequest(request.id, org.id, admin.id, 'ORG_ADMIN', { mode: 'NEW_BOARD' })

    expect(approved.status).toBe('APPROVED')
    expect(approved.taskId).not.toBeNull()
    expect(approved.reviewedById).toBe(admin.id)

    const task = await prisma.task.findUnique({ where: { id: approved.taskId! } })
    expect(task?.title).toBe('Abertura de LTDA')
    expect(task?.sourceRequestId).toBe(request.id)

    const board = await prisma.board.findFirst({ where: { clientId: client.id } })
    expect(board?.title).toBe('Abertura de LTDA')
  })

  it('mode NEW_BOARD com processTemplateId cria board com as colunas do template e título com prefixo do código do cliente', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const client = await createTestClient(org.id, { name: 'Empresa X', codigo: 'CLI-001' })
    // A process the client can ask for brings the department that evaluates it
    const department = await createTestDepartment(org.id)
    const template = await createProcessTemplate(org.id, {
      name: 'Abertura de Empresa',
      isActive: true,
      departmentId: department.id,
      clientCanRequest: true,
      columns: [
        { title: 'Documentação', statusEffect: 'NONE', notifyClient: false, documents: [{ name: 'RG' }] },
        { title: 'Concluído', statusEffect: 'DONE', notifyClient: true, documents: [] },
      ],
    })
    const request = await createTestRequest(org.id, client.id, {
      title: 'Abertura de LTDA',
      processTemplateId: template.id,
      departmentId: department.id,
    })

    const approved = await approveRequest(request.id, org.id, admin.id, 'ORG_ADMIN', { mode: 'NEW_BOARD' })

    const board = await prisma.board.findFirst({
      where: { clientId: client.id },
      include: { columns: { orderBy: { position: 'asc' } } },
    })
    expect(board?.processTemplateId).toBe(template.id)
    expect(board?.title).toBe('CLI-001 - Empresa X — Abertura de Empresa')
    expect(board?.columns).toHaveLength(2)
    expect(board?.columns.map((c) => c.title)).toEqual(['Documentação', 'Concluído'])

    const task = await prisma.task.findUnique({ where: { id: approved.taskId! } })
    expect(task?.columnId).toBe(board?.columns[0].id)
  })

  it('mode EXISTING_BOARD cria task na coluna informada de um board já existente do cliente', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const client = await createTestClient(org.id)
    const existingBoard = await createBoard(org.id, admin.id, 'ORG_ADMIN', { title: 'Processo já aberto', clientId: client.id })
    const request = await createTestRequest(org.id, client.id, { title: 'Documento extra' })

    const approved = await approveRequest(request.id, org.id, admin.id, 'ORG_ADMIN', {
      mode: 'EXISTING_BOARD',
      boardId: existingBoard.id,
      columnId: existingBoard.columns[0].id,
    })

    const task = await prisma.task.findUnique({ where: { id: approved.taskId! } })
    expect(task?.columnId).toBe(existingBoard.columns[0].id)
  })

  it('lança 404 se o board existente não pertence ao cliente da request', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const clientA = await createTestClient(org.id, { name: 'a3@test.com' })
    const clientB = await createTestClient(org.id, { name: 'b3@test.com' })
    const boardOfB = await createBoard(org.id, admin.id, 'ORG_ADMIN', { title: 'Board de B', clientId: clientB.id })
    const request = await createTestRequest(org.id, clientA.id, { title: 'Pedido de A' })

    await expect(
      approveRequest(request.id, org.id, admin.id, 'ORG_ADMIN', {
        mode: 'EXISTING_BOARD',
        boardId: boardOfB.id,
        columnId: boardOfB.columns[0].id,
      }),
    ).rejects.toMatchObject({ statusCode: 404 })
  })

  it('lança 422 ao aprovar uma request que já foi avaliada', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const client = await createTestClient(org.id)
    const request = await createTestRequest(org.id, client.id, { title: 'Pedido' })
    await approveRequest(request.id, org.id, admin.id, 'ORG_ADMIN', { mode: 'NEW_BOARD' })

    await expect(
      approveRequest(request.id, org.id, admin.id, 'ORG_ADMIN', { mode: 'NEW_BOARD' }),
    ).rejects.toMatchObject({ statusCode: 422 })
  })

  it('mode NEW_BOARD herda o departmentId da request para a task criada', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const client = await createTestClient(org.id)
    const department = await createTestDepartment(org.id)
    const request = await createTestRequest(org.id, client.id, { title: 'Abertura de LTDA', departmentId: department.id })

    const approved = await approveRequest(request.id, org.id, admin.id, 'ORG_ADMIN', { mode: 'NEW_BOARD' })

    const task = await prisma.task.findUnique({ where: { id: approved.taskId! } })
    expect(task?.departmentId).toBe(department.id)
  })

  it('mode EXISTING_BOARD herda o departmentId da request para a task criada', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const client = await createTestClient(org.id)
    const department = await createTestDepartment(org.id)
    const existingBoard = await createBoard(org.id, admin.id, 'ORG_ADMIN', { title: 'Processo já aberto', clientId: client.id })
    const request = await createTestRequest(org.id, client.id, { title: 'Documento extra', departmentId: department.id })

    const approved = await approveRequest(request.id, org.id, admin.id, 'ORG_ADMIN', {
      mode: 'EXISTING_BOARD',
      boardId: existingBoard.id,
      columnId: existingBoard.columns[0].id,
    })

    const task = await prisma.task.findUnique({ where: { id: approved.taskId! } })
    expect(task?.departmentId).toBe(department.id)
  })
})

describe('rejectRequest', () => {
  it('rejeita com motivo e grava reviewedBy/reviewedAt', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const client = await createTestClient(org.id)
    const request = await createTestRequest(org.id, client.id, { title: 'Pedido' })

    const rejected = await rejectRequest(request.id, org.id, admin.id, { reason: 'Fora de escopo' })

    expect(rejected.status).toBe('REJECTED')
    expect(rejected.rejectionReason).toBe('Fora de escopo')
    expect(rejected.reviewedById).toBe(admin.id)
  })
})

describe('publishOrgEvent ao mudar status da request', () => {
  it('createRequest publica request:changed no canal da org', async () => {
    const publishSpy = vi.spyOn(redis, 'publish').mockResolvedValue(0 as unknown as number)
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const client = await createTestClient(org.id)

    await createTestRequest(org.id, client.id, { title: 'Pedido com evento' })

    expect(publishSpy).toHaveBeenCalledWith(
      `org:${org.id}:requests`,
      expect.stringContaining('"request:changed"'),
    )
    publishSpy.mockRestore()
  })

  it('approveRequest e rejectRequest publicam request:changed', async () => {
    const publishSpy = vi.spyOn(redis, 'publish').mockResolvedValue(0 as unknown as number)
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const client = await createTestClient(org.id)

    const r1 = await createTestRequest(org.id, client.id, { title: 'Pedido 1' })
    await approveRequest(r1.id, org.id, admin.id, 'ORG_ADMIN', { mode: 'NEW_BOARD' })

    const r2 = await createTestRequest(org.id, client.id, { title: 'Pedido 2' })
    await rejectRequest(r2.id, org.id, admin.id, { reason: 'Teste' })

    const orgChannelCalls = publishSpy.mock.calls.filter(([channel]) => channel === `org:${org.id}:requests`)
    expect(orgChannelCalls.length).toBeGreaterThanOrEqual(4) // create x2, approve, reject
    publishSpy.mockRestore()
  })

  it('cancelRequest publica request:changed', async () => {
    const publishSpy = vi.spyOn(redis, 'publish').mockResolvedValue(0 as unknown as number)
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const client = await createTestClient(org.id)
    const request = await createTestRequest(org.id, client.id, { title: 'Pedido a cancelar' })
    publishSpy.mockClear() // ignora o publish do createRequest, foca no do cancelRequest

    await cancelRequest(request.id, org.id, client.id)

    expect(publishSpy).toHaveBeenCalledWith(
      `org:${org.id}:requests`,
      expect.stringContaining('"request:changed"'),
    )
    publishSpy.mockRestore()
  })
})

describe('markNeedsInfo', () => {
  it('move PENDING → NEEDS_INFO e registra o comentário obrigatório', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const client = await createTestClient(org.id)
    const request = await createTestRequest(org.id, client.id, { title: 'Pedido' })

    const updated = await markNeedsInfo(request.id, org.id, admin.id, 'Qual o CNPJ?')

    expect(updated.status).toBe('NEEDS_INFO')
    const comment = await prisma.requestComment.findFirst({ where: { requestId: request.id } })
    expect(comment?.content).toBe('Qual o CNPJ?')
    expect(comment?.authorType).toBe('USER')
  })

  it('lança 422 se a request não está PENDING', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const client = await createTestClient(org.id)
    const request = await createTestRequest(org.id, client.id, { title: 'Pedido' })
    await rejectRequest(request.id, org.id, admin.id, {})

    await expect(markNeedsInfo(request.id, org.id, admin.id, 'x')).rejects.toMatchObject({ statusCode: 422 })
  })
})

describe('cancelApprovedRequest', () => {
  it('cancela a request aprovada e marca a task como DISREGARDED quando não há atividade', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const client = await createTestClient(org.id)
    const request = await createTestRequest(org.id, client.id, { title: 'Pedido' })
    const approved = await approveRequest(request.id, org.id, admin.id, 'ORG_ADMIN', { mode: 'NEW_BOARD' })

    const cancelled = await cancelApprovedRequest(request.id, org.id, admin.id, 'Cliente desistiu')

    expect(cancelled.status).toBe('CANCELLED')
    expect(cancelled.cancelledByType).toBe('USER')
    expect(cancelled.cancelledById).toBe(admin.id)
    expect(cancelled.cancellationReason).toBe('Cliente desistiu')
    const task = await prisma.task.findUniqueOrThrow({ where: { id: approved.taskId! } })
    expect(task.status).toBe('DISREGARDED')
  })

  it('grava TaskHistory status_changed e publica task:updated no board ao cancelar', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const client = await createTestClient(org.id)
    const request = await createTestRequest(org.id, client.id, { title: 'Pedido' })
    const approved = await approveRequest(request.id, org.id, admin.id, 'ORG_ADMIN', { mode: 'NEW_BOARD' })
    const taskBefore = await prisma.task.findUniqueOrThrow({ where: { id: approved.taskId! } })
    const publishSpy = vi.spyOn(redis, 'publish').mockResolvedValue(0 as unknown as number)

    await cancelApprovedRequest(request.id, org.id, admin.id, 'Cliente desistiu')

    const history = await prisma.taskHistory.findFirst({
      where: { taskId: approved.taskId!, action: 'status_changed' },
      orderBy: { createdAt: 'desc' },
    })
    expect(history?.fromValue).toBe(taskBefore.status)
    expect(history?.toValue).toBe('DISREGARDED')
    expect(history?.actorType).toBe('user')
    expect(history?.actorId).toBe(admin.id)

    const column = await prisma.column.findUniqueOrThrow({ where: { id: taskBefore.columnId } })
    expect(publishSpy).toHaveBeenCalledWith(
      `board:${column.boardId}`,
      expect.stringContaining('"task:updated"'),
    )
    publishSpy.mockRestore()
  })

  it('lança 409 se a task já teve movimentação (history além de created)', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const client = await createTestClient(org.id)
    const request = await createTestRequest(org.id, client.id, { title: 'Pedido' })
    const approved = await approveRequest(request.id, org.id, admin.id, 'ORG_ADMIN', { mode: 'NEW_BOARD' })
    await prisma.taskHistory.create({
      data: { taskId: approved.taskId!, action: 'moved', actorType: 'user', actorId: admin.id, actorName: 'Admin' },
    })

    await expect(cancelApprovedRequest(request.id, org.id, admin.id, 'Motivo')).rejects.toMatchObject({ statusCode: 409 })
  })

  it('lança 409 se a task já tem comentário', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const client = await createTestClient(org.id)
    const request = await createTestRequest(org.id, client.id, { title: 'Pedido' })
    const approved = await approveRequest(request.id, org.id, admin.id, 'ORG_ADMIN', { mode: 'NEW_BOARD' })
    await prisma.comment.create({ data: { taskId: approved.taskId!, content: 'x', authorType: 'USER', userId: admin.id } })

    await expect(cancelApprovedRequest(request.id, org.id, admin.id, 'Motivo')).rejects.toMatchObject({ statusCode: 409 })
  })

  it('lança 409 se a task já tem documento a cobrar configurado (checklist de OS)', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const client = await createTestClient(org.id)
    const request = await createTestRequest(org.id, client.id, { title: 'Pedido' })
    const approved = await approveRequest(request.id, org.id, admin.id, 'ORG_ADMIN', { mode: 'NEW_BOARD' })
    await prisma.taskDocumentRequirement.create({ data: { taskId: approved.taskId!, name: 'Contrato', position: 0 } })

    await expect(cancelApprovedRequest(request.id, org.id, admin.id, 'Motivo')).rejects.toMatchObject({ statusCode: 409 })
  })

  it('lança 422 se a request não está APPROVED', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const client = await createTestClient(org.id)
    const request = await createTestRequest(org.id, client.id, { title: 'Pedido' })

    await expect(cancelApprovedRequest(request.id, org.id, admin.id, 'Motivo')).rejects.toMatchObject({ statusCode: 422 })
  })
})

describe('getRequestById / listRequestsForOrg — boardId', () => {
  it('expõe boardId quando a request tem task associada, e null quando não tem', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const client = await createTestClient(org.id)
    const pending = await createTestRequest(org.id, client.id, { title: 'Ainda pendente' })
    const toApprove = await createTestRequest(org.id, client.id, { title: 'Vai ser aprovada' })
    const approved = await approveRequest(toApprove.id, org.id, admin.id, 'ORG_ADMIN', { mode: 'NEW_BOARD' })

    const pendingFetched = await getRequestById(pending.id, org.id)
    expect(pendingFetched.boardId).toBeNull()

    const approvedFetched = await getRequestById(approved.id, org.id)
    const task = await prisma.task.findUniqueOrThrow({ where: { id: approved.taskId! } })
    expect(approvedFetched.boardId).toBe(task.columnId ? (await prisma.column.findUniqueOrThrow({ where: { id: task.columnId } })).boardId : null)

    const list = await listRequestsForOrg(org.id)
    expect(list.find((r) => r.id === approved.id)?.boardId).toBe(approvedFetched.boardId)
  })
})

describe('countPendingRequests', () => {
  it('conta apenas requests PENDING da org', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const client = await createTestClient(org.id)

    await createTestRequest(org.id, client.id, { title: 'Pendente 1' })
    const r2 = await createTestRequest(org.id, client.id, { title: 'Pendente 2' })
    const r3 = await createTestRequest(org.id, client.id, { title: 'Vai ser rejeitada' })
    await rejectRequest(r3.id, org.id, admin.id, {})

    expect(await countPendingRequests(org.id)).toBe(2)

    await cancelRequest(r2.id, org.id, client.id)
    expect(await countPendingRequests(org.id)).toBe(1)
  })

  it('não conta requests de outra organização', async () => {
    const plan = await createTestPlan()
    const orgA = await createTestOrg(plan.id)
    const orgB = await createTestOrg(plan.id, { slug: 'org-b-count' })
    const clientA = await createTestClient(orgA.id)
    await createTestClient(orgB.id)

    await createTestRequest(orgA.id, clientA.id, { title: 'Da A' })

    expect(await countPendingRequests(orgB.id)).toBe(0)
  })
})

describe('departamento atendido na solicitação', () => {
  it('approveRequest recusa quando o departamento deixou de atender o cliente desde a abertura', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const client = await createTestClient(org.id, { name: 'ACME' })
    const request = await createTestRequest(org.id, client.id, { title: 'Pedido' })
    const dept = await prisma.department.findUniqueOrThrow({ where: { id: request.departmentId! } })
    await prisma.clientAssignment.deleteMany({ where: { clientId: client.id, departmentId: dept.id } })

    await expect(
      approveRequest(request.id, org.id, admin.id, 'ORG_ADMIN', { mode: 'NEW_BOARD' }),
    ).rejects.toMatchObject({
      statusCode: 409,
      message: `O departamento ${dept.name} não atende mais o cliente ACME. Ajuste o cadastro do cliente antes de aprovar.`,
    })
  })

  it('createRequest recusa departamento sem acesso do usuário do cliente', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const staff = await createTestUser(org.id)
    const client = await createTestClient(org.id)
    const fiscal = await createTestDepartment(org.id)
    const folha = await createTestDepartment(org.id)
    await serveClientDepartment(client.id, fiscal.id, staff.id)
    await serveClientDepartment(client.id, folha.id, staff.id)
    const { clientUser } = await createTestClientUser(org.id)
    await grantClientAccess(clientUser.id, client.id, fiscal.id)

    await expect(
      createRequest(org.id, client.id, clientUser.id, { title: 'X', departmentId: folha.id }),
    ).rejects.toMatchObject({ statusCode: 403, message: 'Você não tem acesso a este departamento' })
  })
})

describe('sem fallback para admins/gerentes', () => {
  it('solicitação num departamento sem responsável não notifica admins nem gerentes', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    await createTestUser(org.id, { role: 'ORG_ADMIN' })
    await createTestUser(org.id, { role: 'ORG_MANAGER' })
    const client = await createTestClient(org.id)
    const department = await createTestDepartment(org.id)
    const { clientUser } = await createTestClientUser(org.id)
    await grantClientAccess(clientUser.id, client.id, department.id)

    await createRequest(org.id, client.id, clientUser.id, { title: 'X', departmentId: department.id })

    expect(await told(org.id)).toHaveLength(0)
  })
})

describe('the same request sent again (idempotencyKey)', () => {
  const KEY = 'k3y-0123456789abcdef'
  async function setup() {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const staff = await createTestUser(org.id)
    const client = await createTestClient(org.id)
    const department = await createTestDepartment(org.id)
    await serveClientDepartment(client.id, department.id, staff.id)
    const { clientUser } = await createTestClientUser(org.id)
    await grantClientAccess(clientUser.id, client.id, department.id)
    const send = (over: object = {}, clientId = client.id) => createRequest(org.id, clientId, clientUser.id, { title: 'Certidão negativa', departmentId: department.id, idempotencyKey: KEY, ...over })
    const notices = async () => (await told(org.id)).length
    return { org, staff, client, department, clientUser, send, notices }
  }

  it('returns the one that exists, without telling the office twice', async () => {
    const { send, notices, client } = await setup()
    const before = await notices()
    const first = await send()
    expect((await send()).id).toBe(first.id)
    expect(await prisma.request.count({ where: { clientId: client.id } })).toBe(1)
    expect((await notices()) - before).toBe(1)
  })

  it('two at the same time create one', async () => {
    const { send, notices, client } = await setup()
    const before = await notices()
    const [a, b] = await Promise.all([send(), send()])
    expect(a.id).toBe(b.id)
    expect(await prisma.request.count({ where: { clientId: client.id } })).toBe(1)
    expect((await notices()) - before).toBe(1)
  })

  it('with something changed since: refuses, instead of dropping the change in silence', async () => {
    const { send, client } = await setup()
    await send()
    for (const over of [{ title: 'Outra' }, { description: 'Para o banco' }, { competence: '2026-11' }]) {
      await expect(send(over)).rejects.toMatchObject({ statusCode: 409 })
    }
    expect(await prisma.request.count({ where: { clientId: client.id } })).toBe(1)
  })

  it('the service was turned off, or moved to another department, after it arrived: still returns it', async () => {
    const { org, department, send, client } = await setup()
    const model = await prisma.oSModel.create({ data: { organizationId: org.id, departmentId: department.id, name: 'Certidão', usableStandalone: true } })
    const service = { departmentId: undefined, osModelId: model.id }
    const first = await send(service)
    await prisma.oSModel.update({ where: { id: model.id }, data: { isActive: false, departmentId: (await createTestDepartment(org.id)).id } })
    expect((await send(service)).id).toBe(first.id)
    expect(await prisma.request.count({ where: { clientId: client.id } })).toBe(1)
  })

  it('who no longer reaches the department does not get it back', async () => {
    const { send, clientUser } = await setup()
    await send()
    await prisma.clientUserAccess.deleteMany({ where: { clientUserId: clientUser.id } })
    await expect(send()).rejects.toMatchObject({ statusCode: 403 })
  })

  it('another key, or none, is another request, even with the same title', async () => {
    const { send, client } = await setup()
    await send()
    await send({ idempotencyKey: 'another-0123456789' })
    await send({ idempotencyKey: undefined })
    await send({ idempotencyKey: undefined })
    expect(await prisma.request.count({ where: { clientId: client.id } })).toBe(4)
  })

  it('the key of one company does not reach the request of another', async () => {
    const { send, org, staff, department, clientUser } = await setup()
    const first = await send()
    const other = await createTestClient(org.id)
    await serveClientDepartment(other.id, department.id, staff.id)
    await grantClientAccess(clientUser.id, other.id, department.id)
    expect((await send({}, other.id)).id).not.toBe(first.id)
  })
})

describe('the request and its notice to the office are one thing', () => {
  async function setup() {
    const org = await createTestOrg((await createTestPlan()).id)
    const staff = await createTestUser(org.id)
    const client = await createTestClient(org.id)
    const department = await createTestDepartment(org.id)
    await serveClientDepartment(client.id, department.id, staff.id)
    const { clientUser } = await createTestClientUser(org.id)
    await grantClientAccess(clientUser.id, client.id, department.id)
    const send = () => createRequest(org.id, client.id, clientUser.id, { title: 'Certidão', departmentId: department.id })
    const bells = () => prisma.inAppNotification.count({ where: { recipientUserId: staff.id, type: 'REQUEST_CREATED' } })
    return { org, client, send, bells }
  }

  it('with the queue down: created, on the bell, and the message waits for the worker', async () => {
    const c = await setup()
    vi.spyOn(queue.noticeQueue, 'add').mockRejectedValue(new Error('redis down'))
    await c.send()
    expect([await told(c.org.id), await c.bells()]).toEqual([[expect.objectContaining({ event: 'REQUEST_CREATED' })], 1])
  })

  it('when the notice cannot be written there is no request either: sent again, it goes whole', async () => {
    const c = await setup()
    const save = vi.spyOn(inbox, 'saveInApp').mockRejectedValueOnce(new Error('database fell'))
    await expect(c.send()).rejects.toThrow('database fell')
    expect([await prisma.request.count({ where: { clientId: c.client.id } }), await told(c.org.id), await c.bells()]).toEqual([0, [], 0])
    save.mockRestore()
    await c.send()
    expect([await prisma.request.count({ where: { clientId: c.client.id } }), (await told(c.org.id)).length, await c.bells()]).toEqual([1, 1, 1])
  })
})
