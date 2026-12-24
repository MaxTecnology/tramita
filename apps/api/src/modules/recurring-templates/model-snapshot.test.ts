import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import '@/test/setup'
import { prisma } from '@/lib/prisma'
import { noticeQueue } from '@/lib/queue'
import { createTestBoard, createTestColumn, createTestTask } from '@/test/helpers'
import { recurringOffice } from '@/test/recurring'
import { updateTask } from '@/modules/tasks/tasks.service'
import { isTaskPristine } from '@/modules/tasks/task-pristine'
import { readSnapshot } from './model-snapshot'

beforeEach(() => { vi.spyOn(noticeQueue, 'add').mockResolvedValue({} as never) })
afterEach(() => { vi.restoreAllMocks() })

describe('what the template gave the task', () => {
  it('is kept with the task when it is created', async () => {
    const o = await recurringOffice()
    const { taskId } = await o.generated({ description: 'Conferir', documentRequests: [{ name: 'Extrato' }], documentDeliveries: [{ name: 'Guia', requiresPayment: false }] })
    const task = await prisma.task.findUniqueOrThrow({ where: { id: taskId } })
    expect(readSnapshot(task.modelSnapshot)).toEqual({ title: 'DAS', description: 'Conferir', priority: 'MEDIUM', requests: ['Extrato'], deliveries: ['Guia'] })
  })

  it.each([null, 'x', { title: 1 }, []])('%j is no record', (value) => {
    expect(readSnapshot(value)).toBeNull()
  })
})

describe('editing the text of a recurring task by hand', () => {
  it('goes to the history and counts as movement', async () => {
    const o = await recurringOffice()
    const { taskId } = await o.generated()
    await updateTask(taskId, o.org.id, { title: 'DAS (parcelado)', description: 'Ligar antes', competence: '2027-05-01T00:00:00.000Z', visibleToClient: false }, o.actor)
    const history = await prisma.taskHistory.findMany({ where: { taskId, action: 'details_changed' } })
    expect(history.map((h) => h.toValue)).toEqual(['título, instruções, competência, visibilidade para o cliente'])
    expect(await prisma.$transaction((tx) => isTaskPristine(tx, taskId))).toBe(false)
  })

  it('saving the same values is not an edit', async () => {
    const o = await recurringOffice()
    const { taskId } = await o.generated()
    const task = await prisma.task.findUniqueOrThrow({ where: { id: taskId } })
    await updateTask(taskId, o.org.id, { title: task.title, visibleToClient: true, competence: task.competence!.toISOString() }, o.actor)
    expect(await prisma.$transaction((tx) => isTaskPristine(tx, taskId))).toBe(true)
  })

  it('other tasks stay as they were', async () => {
    const o = await recurringOffice()
    const column = await createTestColumn((await createTestBoard(o.org.id, o.client.id)).id)
    const task = await createTestTask(column.id, o.admin.id)
    await updateTask(task.id, o.org.id, { title: 'Outro' }, o.actor)
    expect(await prisma.taskHistory.count({ where: { taskId: task.id, action: 'details_changed' } })).toBe(0)
  })
})
