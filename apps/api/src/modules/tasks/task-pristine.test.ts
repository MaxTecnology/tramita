import { describe, it, expect } from 'vitest'
import { UNCONFIRMED } from '@/lib/delivery-error'
import { prisma } from '@/lib/prisma'
import { isTaskPristine } from '@/modules/tasks/task-pristine'
import {
  createTestPlan,
  createTestOrg,
  createTestUser,
  createTestClient,
  createTestBoard,
  createTestColumn,
  createTestTask,
  createTestRequest,
} from '@/test/helpers'

async function setup() {
  const plan = await createTestPlan()
  const org = await createTestOrg(plan.id)
  const user = await createTestUser(org.id)
  const client = await createTestClient(org.id)
  const board = await createTestBoard(org.id, client.id)
  const column = await createTestColumn(board.id)
  const task = await createTestTask(column.id, user.id)
  return { org, user, client, board, column, task }
}

type Ctx = Awaited<ReturnType<typeof setup>>

const pristine = (taskId: string, opts?: { ignoreRequestId?: string; countSentNotices?: boolean }) =>
  prisma.$transaction((tx) => isTaskPristine(tx, taskId, opts))

async function attachment(c: Ctx, deleted = false) {
  return prisma.attachment.create({
    data: {
      taskId: c.task.id, filename: 'guia.pdf', mimeType: 'application/pdf', size: 10, storageKey: `k/${c.task.id}/${Math.random()}`,
      uploadedBy: c.user.id, ...(deleted ? { deletedAt: new Date(), deletedBy: c.user.id } : {}),
    },
  })
}

const notPristineCases: [string, (c: Ctx) => Promise<unknown>][] = [
  ['a history entry made by a person', (c) => prisma.taskHistory.create({
    data: { taskId: c.task.id, action: 'status_changed', fromValue: 'OPEN', toValue: 'STARTED', actorType: 'user', actorId: c.user.id, actorName: 'Ana' },
  })],
  ['a history entry made by the client', (c) => prisma.taskHistory.create({
    data: { taskId: c.task.id, action: 'document_uploaded', actorType: 'client', actorId: c.client.id, actorName: 'Cliente' },
  })],
  ['a comment', (c) => prisma.comment.create({ data: { taskId: c.task.id, content: 'oi', authorType: 'USER', userId: c.user.id } })],
  ['a removed comment', (c) => prisma.comment.create({
    data: { taskId: c.task.id, content: 'oi', authorType: 'USER', userId: c.user.id, deletedAt: new Date(), deletedBy: c.user.id, deletedByType: 'USER' },
  })],
  ['an attachment', (c) => attachment(c)],
  ['a removed attachment', (c) => attachment(c, true)],
  ['a delivered deliverable', (c) => prisma.taskDeliverable.create({ data: { taskId: c.task.id, name: 'DAS', position: 0, deliveredAt: new Date() } })],
  // An approval always carries its file, so this case also has an attachment.
  ['an approval', async (c) => {
    const file = await attachment(c)
    return prisma.taskApproval.create({
      data: { taskId: c.task.id, organizationId: c.org.id, title: 'Balanço', attachmentId: file.id, requestedById: c.user.id },
    })
  }],
  ['a protocol', (c) => prisma.protocol.create({
    data: { organizationId: c.org.id, number: `P-${c.task.id}`, clientId: c.client.id, taskId: c.task.id, title: 'Guia', createdById: c.user.id },
  })],
  ['an answered document request', (c) => prisma.taskDocumentRequirement.create({ data: { taskId: c.task.id, name: 'Extrato', position: 0, status: 'NOT_APPLICABLE' } })],
  ['a received document', (c) => prisma.receivedDocument.create({
    data: { organizationId: c.org.id, fileHash: `h-${c.task.id}`, storageKey: `r/${c.task.id}`, taskId: c.task.id },
  })],
  ['a notice sent to the client', (c) => prisma.notificationLog.create({
    data: { organizationId: c.org.id, taskId: c.task.id, event: 'TASK_CREATED', channel: 'WHATSAPP', recipient: '5511999999999', message: 'oi', status: 'SENT' },
  })],
  ['a request that created it (Task.sourceRequestId)', async (c) => {
    const request = await createTestRequest(c.org.id, c.client.id, { title: 'Abrir filial' })
    return prisma.task.update({ where: { id: c.task.id }, data: { sourceRequestId: request.id } })
  }],
  ['a request pointing at it (Request.taskId)', async (c) => {
    const request = await createTestRequest(c.org.id, c.client.id, { title: 'Abrir filial' })
    return prisma.request.update({ where: { id: request.id }, data: { taskId: c.task.id } })
  }],
]

describe('isTaskPristine', () => {
  it('a brand new task is pristine', async () => {
    const { task } = await setup()
    expect(await pristine(task.id)).toBe(true)
  })

  it.each(notPristineCases)('a task with %s is not pristine', async (_, add) => {
    const c = await setup()
    await add(c)
    expect(await pristine(c.task.id)).toBe(false)
  })

  it('a recurring task born BLOCKED by the system is pristine', async () => {
    const { task } = await setup()
    await prisma.task.update({ where: { id: task.id }, data: { status: 'BLOCKED' } })
    await prisma.taskHistory.createMany({
      data: [
        { taskId: task.id, action: 'created', actorType: 'system', actorId: 'system', actorName: 'Sistema' },
        { taskId: task.id, action: 'status_changed', fromValue: 'OPEN', toValue: 'BLOCKED', actorType: 'system', actorId: 'system', actorName: 'Sistema' },
      ],
    })
    expect(await pristine(task.id)).toBe(true)
  })

  it('the person who created it does not make it lose pristine (created entry)', async () => {
    const { task, user } = await setup()
    await prisma.taskHistory.create({ data: { taskId: task.id, action: 'created', actorType: 'user', actorId: user.id, actorName: 'Ana' } })
    expect(await pristine(task.id)).toBe(true)
  })

  it('an OS paused automatically is pristine', async () => {
    const { task } = await setup()
    await prisma.taskPause.create({ data: { taskId: task.id, startedAt: new Date() } })
    expect(await pristine(task.id)).toBe(true)
  })

  it('a configured, unanswered document request keeps it pristine', async () => {
    const { task } = await setup()
    await prisma.taskDocumentRequirement.create({ data: { taskId: task.id, name: 'Extrato', position: 0 } })
    await prisma.taskDeliverable.create({ data: { taskId: task.id, name: 'DAS', position: 0 } })
    expect(await pristine(task.id)).toBe(true)
  })

  it('a notice still pending or failed keeps it pristine', async () => {
    const { task, org } = await setup()
    for (const status of ['PENDING', 'FAILED'] as const) {
      await prisma.notificationLog.create({
        data: { organizationId: org.id, taskId: task.id, event: 'TASK_CREATED', channel: 'EMAIL', recipient: 'a@b.c', message: 'oi', status },
      })
    }
    expect(await pristine(task.id)).toBe(true)
  })

  it.each([
    ['being sent now', { status: 'PENDING' as const, sendingSince: new Date() }],
    ['without confirmation', { status: 'FAILED' as const, error: `${UNCONFIRMED} (timeout)` }],
  ])('a notice %s may have reached the client: not pristine', async (_case, state) => {
    const { task, org } = await setup()
    await prisma.notificationLog.create({
      data: { organizationId: org.id, taskId: task.id, event: 'TASK_CREATED', channel: 'WHATSAPP', recipient: '5511999999999', message: 'oi', ...state },
    })
    expect(await pristine(task.id)).toBe(false)
  })

  it('a push on the phone keeps it pristine: like the bell, it always goes and says nothing of the task', async () => {
    const { task, org } = await setup()
    await prisma.notificationLog.create({ data: { organizationId: org.id, taskId: task.id, event: 'TASK_CREATED', channel: 'PUSH', status: 'SENT', recipient: 'x', message: 'x' } })
    expect(await pristine(task.id)).toBe(true)
  })

  it('an OS with dependencies is pristine', async () => {
    const { task, column, user } = await setup()
    const other = await createTestTask(column.id, user.id, { title: 'Outra OS' })
    await prisma.taskDependency.createMany({
      data: [{ taskId: task.id, dependsOnTaskId: other.id }, { taskId: other.id, dependsOnTaskId: task.id }],
    })
    expect(await pristine(task.id)).toBe(true)
  })

  it('countSentNotices: false (cancelling a request) lets a notice sent to the client pass, and nothing else', async () => {
    const c = await setup()
    await prisma.notificationLog.create({
      data: { organizationId: c.org.id, taskId: c.task.id, event: 'TASK_CREATED', channel: 'WHATSAPP', recipient: '5511999999999', message: 'oi', status: 'SENT' },
    })
    expect(await pristine(c.task.id, { countSentNotices: false })).toBe(true)
    await prisma.comment.create({ data: { taskId: c.task.id, content: 'oi', authorType: 'USER', userId: c.user.id } })
    expect(await pristine(c.task.id, { countSentNotices: false })).toBe(false)
  })

  it('ignoreRequestId lets the request that created it pass', async () => {
    const c = await setup()
    const request = await createTestRequest(c.org.id, c.client.id, { title: 'Abrir filial' })
    await prisma.task.update({ where: { id: c.task.id }, data: { sourceRequestId: request.id } })
    await prisma.request.update({ where: { id: request.id }, data: { taskId: c.task.id } })
    expect(await pristine(c.task.id, { ignoreRequestId: request.id })).toBe(true)
    expect(await pristine(c.task.id)).toBe(false)
  })
})
