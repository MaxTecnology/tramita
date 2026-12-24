import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { Prisma } from '@prisma/client'
import '@/test/setup'
import { prisma } from '@/lib/prisma'
import { noticeQueue } from '@/lib/queue'
import { createTestClient } from '@/test/helpers'
import { recurringOffice } from '@/test/recurring'
import { addDocumentRequirement } from '@/modules/task-documents/task-documents.service'
import { updateTask } from '@/modules/tasks/tasks.service'
import { updateTemplate } from './recurring-templates.service'
import { MAYBE_EDITED, planTaskUpdates } from './task-updates.plan'

beforeEach(() => { vi.spyOn(noticeQueue, 'add').mockResolvedValue({} as never) })
afterEach(() => { vi.restoreAllMocks() })

const talk = (taskId: string, userId: string) => prisma.comment.create({ data: { taskId, content: 'oi', authorType: 'USER', userId } })
const forget = (taskId: string) => prisma.task.update({ where: { id: taskId }, data: { modelSnapshot: Prisma.DbNull } })

async function setup(over: Parameters<Awaited<ReturnType<typeof recurringOffice>>['generated']>[0] = {}) {
  const o = await recurringOffice()
  const { template, taskId } = await o.generated(over)
  const plan = async (overwriteText = false) => planTaskUpdates(prisma, o.org.id, { templateId: template.id, months: ['2027-02'], overwriteText })
  const row = async (overwriteText = false) => (await plan(overwriteText)).rows[0]
  const change = (data: Parameters<typeof updateTemplate>[2]) => updateTemplate(template.id, o.org.id, data)
  return { ...o, template, taskId, plan, row, change }
}

describe('groups', () => {
  it('same as the template: nothing to do', async () => {
    const s = await setup()
    expect(await s.row()).toMatchObject({ taskId: s.taskId, clientName: 'ACME', duePeriod: '2027-02', group: 'EQUAL', changes: [] })
  })

  it('nothing happened to it: clean, with before and after', async () => {
    const s = await setup()
    await s.change({ dueDayOfPeriod: 15, title: 'DAS mensal' })
    const row = await s.row()
    expect(row.group).toBe('CLEAN')
    expect(row.changes).toEqual([
      { field: 'Título', before: 'DAS', after: 'DAS mensal' },
      { field: 'Vencimento', before: '10/02/2027', after: '15/02/2027' },
      { field: 'Meta', before: '10/02/2027', after: '15/02/2027' },
    ])
  })

  it('something happened: moved, saying what', async () => {
    const s = await setup()
    await talk(s.taskId, s.admin.id)
    await s.change({ dueDayOfPeriod: 15 })
    expect(await s.row()).toMatchObject({ group: 'MOVED', movements: ['conversa'] })
  })

  it.each(['DONE', 'DISREGARDED'] as const)('%s: closed', async (status) => {
    const s = await setup()
    await prisma.task.update({ where: { id: s.taskId }, data: { status } })
    await s.change({ dueDayOfPeriod: 15 })
    expect(await s.row()).toMatchObject({ group: 'CLOSED', changes: [] })
  })

  it('cannot be updated: periodicity, link, client, department', async () => {
    const s = await setup()
    const link = { templateId_clientId: { templateId: s.template.id, clientId: s.client.id } }
    await s.change({ dueDayOfPeriod: 15 })
    await prisma.recurringTaskAssignment.update({ where: link, data: { isActive: false } })
    expect(await s.row()).toMatchObject({ group: 'BLOCKED', reason: 'Cliente ACME não está vinculado a esta recorrência' })
    await prisma.recurringTaskAssignment.update({ where: link, data: { isActive: true } })
    await prisma.client.update({ where: { id: s.client.id }, data: { isActive: false } })
    expect(await s.row()).toMatchObject({ group: 'BLOCKED', reason: 'Cliente ACME está desativado' })
    await prisma.client.update({ where: { id: s.client.id }, data: { isActive: true } })
    await prisma.clientAssignment.deleteMany({ where: { clientId: s.client.id } })
    expect((await s.row()).reason).toContain('não atende mais o cliente ACME')
    await prisma.recurringTaskTemplate.update({ where: { id: s.template.id }, data: { periodicity: 'WEEKLY', dueDayOfPeriod: 5 } })
    expect((await s.row()).reason).toContain('não vence mais no período')
  })

  it('a second task of the same due month is shown, not touched', async () => {
    const s = await setup()
    await prisma.recurringGenerationLog.updateMany({ where: { taskId: s.taskId }, data: { duePeriod: null, dueMonth: null } })
    await s.change({ dueDayOfPeriod: 15 })
    expect(await s.row()).toMatchObject({ group: 'BLOCKED', reason: expect.stringContaining('outra tarefa para o mesmo vencimento') })
  })
})

describe('adjusting keeps the work of people', () => {
  it('a title edited by hand stays', async () => {
    const s = await setup()
    await updateTask(s.taskId, s.org.id, { title: 'DAS parcelado' }, s.actor)
    await s.change({ title: 'DAS mensal', description: 'Nova', dueDayOfPeriod: 15 })
    const row = await s.row()
    expect(row.group).toBe('MOVED')
    expect(row.changes.map((c) => c.field)).toEqual(['Instruções', 'Vencimento', 'Meta'])
  })

  it('from before the record: text only when asked, and it says so', async () => {
    const s = await setup()
    await forget(s.taskId)
    await talk(s.taskId, s.admin.id)
    await s.change({ title: 'DAS mensal', dueDayOfPeriod: 15 })
    const kept = await s.row()
    expect(kept.changes.map((c) => c.field)).toEqual(['Vencimento', 'Meta'])
    expect(kept.notes).toEqual(['Título fica como está'])
    expect((await s.plan()).withoutRecord).toBe(1)
    expect((await s.row(true)).changes.map((c) => c.field)).toEqual(['Título', 'Vencimento', 'Meta'])
  })

  it('from before the record, with nothing else on it: text or visibility that differ may be of a person, so it is not deleted', async () => {
    const s = await setup()
    await prisma.task.update({ where: { id: s.taskId }, data: { modelSnapshot: Prisma.DbNull, description: 'Pagar pelo banco do sócio' } })
    await s.change({ dueDayOfPeriod: 15 })
    expect(await s.row()).toMatchObject({ group: 'MOVED', movements: [MAYBE_EDITED], notes: ['Instruções ficam como estão'] })
    expect((await s.plan()).withoutRecord).toBe(1)
    // Giving the text up is a choice; showing the client a hidden task is not part of it
    expect(await s.row(true)).toMatchObject({ group: 'CLEAN' })
    expect((await s.plan(true)).withoutRecord).toBe(1)
    await prisma.task.update({ where: { id: s.taskId }, data: { visibleToClient: false } })
    expect(await s.row(true)).toMatchObject({ group: 'MOVED', movements: [MAYBE_EDITED] })
  })

  it('from before the record, only the dates differ: clean', async () => {
    const s = await setup()
    await forget(s.taskId)
    await s.change({ dueDayOfPeriod: 15 })
    expect(await s.row()).toMatchObject({ group: 'CLEAN' })
  })

  it('a document asked by hand never leaves; one of the template leaves only untouched', async () => {
    const s = await setup({ documentRequests: [{ name: 'Extrato' }, { name: 'Notas' }] })
    await addDocumentRequirement(s.taskId, s.org.id, 'Contrato', s.admin.id)
    await prisma.taskDocumentRequirement.updateMany({ where: { taskId: s.taskId, name: 'Notas' }, data: { status: 'APPROVED' } })
    await s.change({ documentRequests: [{ name: 'Folha' }] })
    expect((await s.row()).changes).toEqual([
      { field: 'Documento do cliente', before: null, after: 'Folha' },
      { field: 'Documento do cliente', before: 'Extrato', after: null },
    ])
  })

  it('asked by hand with the name of one still in the template: both stay', async () => {
    const s = await setup({ documentRequests: [{ name: 'Extrato' }] })
    await addDocumentRequirement(s.taskId, s.org.id, 'Extrato', s.admin.id)
    await s.change({ dueDayOfPeriod: 15 })
    expect((await s.row()).changes.map((c) => c.field)).toEqual(['Vencimento', 'Meta'])
  })

  it('from before the record: documents are added, never removed', async () => {
    const s = await setup({ documentRequests: [{ name: 'Extrato' }] })
    await forget(s.taskId)
    await talk(s.taskId, s.admin.id)
    await s.change({ documentRequests: [{ name: 'Folha' }] })
    expect((await s.row(true)).changes).toEqual([{ field: 'Documento do cliente', before: null, after: 'Folha' }])
  })

  it('a delivery not made yet follows the payment choice; one already made does not', async () => {
    const s = await setup({ documentDeliveries: [{ name: 'Guia', requiresPayment: false }, { name: 'Recibo', requiresPayment: false }] })
    await prisma.taskDeliverable.updateMany({ where: { taskId: s.taskId, name: 'Recibo' }, data: { deliveredAt: new Date() } })
    await s.change({ documentDeliveries: [{ name: 'Guia', requiresPayment: true }, { name: 'Recibo', requiresPayment: true }] })
    expect((await s.row()).changes).toEqual([{ field: 'Entrega "Guia"', before: 'sem pagamento', after: 'com pagamento' }])
  })

  it('another department in the template: the task keeps its own, with a note', async () => {
    const s = await setup()
    await talk(s.taskId, s.admin.id)
    const other = await prisma.department.create({ data: { organizationId: s.org.id, name: 'Fiscal' } })
    await prisma.recurringTaskTemplate.update({ where: { id: s.template.id }, data: { departmentId: other.id } })
    const row = await s.row()
    expect(row.group).toBe('MOVED')
    expect(row.notes[0]).toContain('continua no departamento')
    expect(row.replaceProblem).toContain('Fiscal não atende')
  })
})

describe('scope and hash', () => {
  it('only the months and clients asked', async () => {
    const s = await setup()
    const other = await createTestClient(s.org.id, { name: 'Beta' })
    const ask = (over: object) => planTaskUpdates(prisma, s.org.id, { templateId: s.template.id, months: ['2027-02'], overwriteText: false, ...over })
    expect((await ask({ months: ['2027-03'] })).rows).toEqual([])
    expect((await ask({ clientIds: [other.id] })).rows).toEqual([])
    expect((await ask({ clientIds: [s.client.id] })).rows).toHaveLength(1)
  })

  it('another office: 404 for the template, the task and the client', async () => {
    const s = await setup()
    const b = await recurringOffice()
    await expect(planTaskUpdates(prisma, b.org.id, { templateId: s.template.id, months: ['2027-02'], overwriteText: false })).rejects.toMatchObject({ statusCode: 404 })
    await expect(planTaskUpdates(prisma, b.org.id, { taskId: s.taskId, overwriteText: false })).rejects.toMatchObject({ statusCode: 404 })
    await expect(planTaskUpdates(prisma, s.org.id, { templateId: s.template.id, months: ['2027-02'], clientIds: [b.client.id], overwriteText: false })).rejects.toMatchObject({ statusCode: 404 })
  })

  it('the hash changes with the template and with what happens to a task', async () => {
    const s = await setup()
    await s.change({ dueDayOfPeriod: 15 })
    const first = (await s.plan()).hash
    expect((await s.plan()).hash).toBe(first)
    await talk(s.taskId, s.admin.id)
    const second = (await s.plan()).hash
    expect(second).not.toBe(first)
    await s.change({ autoCompleteOnAllActivitiesDone: true, dueDayOfPeriod: 16 })
    expect((await s.plan()).hash).not.toBe(second)
  })

  it('one task alone', async () => {
    const s = await setup()
    await s.change({ dueDayOfPeriod: 15 })
    expect((await planTaskUpdates(prisma, s.org.id, { taskId: s.taskId, overwriteText: false })).rows).toMatchObject([{ taskId: s.taskId, group: 'CLEAN' }])
  })
})
