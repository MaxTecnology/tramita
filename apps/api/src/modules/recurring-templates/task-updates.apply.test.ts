import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import '@/test/setup'
import { prisma } from '@/lib/prisma'
import { noticeQueue } from '@/lib/queue'
import { recurringOffice } from '@/test/recurring'
import * as auditService from '@/modules/audit/audit.service'
import * as deadline from '@/modules/os/os-deadline.service'
import { addDocumentRequirement } from '@/modules/task-documents/task-documents.service'
import { deleteTask, getTaskActions, moveTask, reconsiderTask, updateTask } from '@/modules/tasks/tasks.service'
import { updateTemplate } from './recurring-templates.service'
import { runDailyCheck } from './daily-check'
import { applyTaskUpdate, type UpdateAction } from './task-updates.apply'
import { planTaskUpdates } from './task-updates.plan'

beforeEach(() => { vi.spyOn(noticeQueue, 'add').mockResolvedValue({} as never) })
afterEach(() => { vi.restoreAllMocks() })

async function setup(over: Parameters<Awaited<ReturnType<typeof recurringOffice>>['generated']>[0] = {}) {
  const o = await recurringOffice()
  const { template, taskId } = await o.generated(over)
  const talk = (id = taskId) => prisma.comment.create({ data: { taskId: id, content: 'oi', authorType: 'USER', userId: o.admin.id } })
  const change = (data: Parameters<typeof updateTemplate>[2]) => updateTemplate(template.id, o.org.id, data)
  const apply = (action: UpdateAction, extra: Partial<Parameters<typeof applyTaskUpdate>[0]> = {}) =>
    applyTaskUpdate({ organizationId: o.org.id, taskId, action, overwriteText: false, actor: o.actor, reason: 'Vencimento errado', ...extra })
  const task = (id = taskId) => prisma.task.findUniqueOrThrow({ where: { id }, include: { documentRequirements: { orderBy: { position: 'asc' } }, history: true, comments: true } })
  const active = () => prisma.task.findMany({ where: { recurringTemplateId: template.id, status: { not: 'DISREGARDED' } }, select: { id: true } })
  const log = () => prisma.recurringGenerationLog.findFirstOrThrow({ where: { templateId: template.id, duePeriod: '2027-02' } })
  return { ...o, template, taskId, talk, change, apply, task, active, log }
}
const audit = (orgId: string, action: string) =>
  prisma.$queryRaw<{ entity_id: string; snapshot: unknown; changes: unknown; reason: string | null }[]>`SELECT entity_id, snapshot, changes, reason FROM audit.events WHERE chain_key = ${orgId} AND action = ${action}`

describe('clean: created again', () => {
  it('takes the place of the old one', async () => {
    const s = await setup()
    await s.change({ dueDayOfPeriod: 15 })
    const result = await s.apply('REGENERATE')
    expect(result.status).toBe('CREATED')
    const [only] = await s.active()
    expect(only.id).not.toBe(s.taskId)
    expect((await s.task(only.id)).dueDate?.toISOString()).toContain('2027-02-15')
    expect((await s.log()).taskId).toBe(only.id)
  })

  it('something happened since the preview: left as it was', async () => {
    const s = await setup()
    await s.change({ dueDayOfPeriod: 15 })
    await s.talk()
    expect(await s.apply('REGENERATE')).toEqual({ status: 'MOVED', taskId: s.taskId })
    const task = await s.task()
    expect(task.comments).toHaveLength(1)
    expect(task.dueDate?.toISOString()).toContain('2027-02-10')
  })

  it('the copy of the old one, as it was when removed, goes to the trail, tied to the new one', async () => {
    const s = await setup()
    await s.change({ dueDayOfPeriod: 15 })
    const result = await s.apply('REGENERATE')
    if (result.status !== 'CREATED') throw new Error(result.status)
    expect(await audit(s.org.id, 'task.regenerated')).toMatchObject([
      { entity_id: s.taskId, snapshot: { title: 'DAS', clientId: s.client.id, competence: '2027-01-01T00:00:00.000Z', dueDate: '2027-02-10T00:00:00.000Z' } },
    ])
    expect(await audit(s.org.id, 'task.regenerated_linked')).toMatchObject([{ entity_id: s.taskId, changes: { taskId: [s.taskId, result.taskId] } }])
  })

  it('the trail cannot be written: the old one stays', async () => {
    const s = await setup()
    await s.change({ dueDayOfPeriod: 15 })
    const real = auditService.recordAudit
    vi.spyOn(auditService, 'recordAudit').mockImplementation((tx, actor, event) =>
      event.action === 'task.regenerated_linked' ? Promise.reject(new Error('chain busy')) : real(tx, actor, event))
    expect((await s.apply('REGENERATE')).status).toBe('FAILED')
    expect(await s.active()).toEqual([{ id: s.taskId }])
    expect((await s.log()).taskId).toBe(s.taskId)
    expect(await audit(s.org.id, 'task.regenerated')).toEqual([])
  })

  it('department no longer served: the old one stays, and it says why', async () => {
    const s = await setup()
    await s.change({ dueDayOfPeriod: 15 })
    const before = await s.log()
    await prisma.clientAssignment.deleteMany({ where: { clientId: s.client.id } })
    expect(await s.apply('REGENERATE')).toMatchObject({ status: 'FAILED', errorMessage: expect.stringContaining('não atende mais') })
    expect(await s.active()).toEqual([{ id: s.taskId }])
    expect(await s.log()).toEqual(before)
    expect(await audit(s.org.id, 'task.regenerated')).toEqual([])
  })

  it('client no longer linked: the old one stays', async () => {
    const s = await setup()
    await s.change({ dueDayOfPeriod: 15 })
    await prisma.recurringTaskAssignment.deleteMany({ where: { templateId: s.template.id } })
    expect(await s.apply('REGENERATE')).toMatchObject({ status: 'FAILED', errorMessage: expect.stringContaining('não está vinculado') })
    expect(await s.active()).toEqual([{ id: s.taskId }])
  })

  it('already equal: not created again', async () => {
    const s = await setup()
    expect(await s.apply('REGENERATE')).toEqual({ status: 'EQUAL', taskId: s.taskId })
    expect(await s.active()).toEqual([{ id: s.taskId }])
  })
})

describe('adjusted in place', () => {
  it('a document asked by hand that the template came to ask too does not leave with it', async () => {
    const s = await setup()
    await addDocumentRequirement(s.taskId, s.org.id, 'Balanço', s.admin.id)
    await s.change({ documentRequests: [{ name: 'Balanço' }, { name: 'Extrato' }] })
    expect((await s.apply('ADJUST')).status).toBe('UPDATED')
    await s.change({ documentRequests: [], dueDayOfPeriod: 15 })
    expect((await s.apply('ADJUST')).status).toBe('UPDATED')
    expect((await s.task()).documentRequirements.map((d) => d.name)).toEqual(['Balanço'])
  })

  it('a document answered while adjusting: nothing changes', async () => {
    const s = await setup({ documentRequests: [{ name: 'Extrato' }] })
    await s.talk()
    await s.change({ documentRequests: [], dueDayOfPeriod: 15 })
    let running: ReturnType<typeof s.apply> | undefined
    await prisma.$transaction(async (tx) => {
      await tx.taskDocumentRequirement.updateMany({ where: { taskId: s.taskId }, data: { status: 'NOT_APPLICABLE' } })
      running = s.apply('ADJUST')
      // It plans with the document still pending, and then waits for this row
      await vi.waitFor(async () => {
        const [{ n }] = await prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE '%task_document_requirements%'`
        expect(Number(n)).toBe(1)
      }, { timeout: 4_000, interval: 50 })
    }, { timeout: 8_000 })
    expect(await running).toEqual({ status: 'MOVED', taskId: s.taskId })
    const task = await s.task()
    expect(task.documentRequirements).toMatchObject([{ name: 'Extrato', status: 'NOT_APPLICABLE' }])
    expect(task.dueDate?.toISOString()).toContain('2027-02-10')
  })

  it('what comes after saving fails: the task is adjusted, and it says so', async () => {
    const s = await setup()
    await s.talk()
    await s.change({ dueDayOfPeriod: 15 })
    vi.spyOn(deadline, 'afterStatusChange').mockRejectedValue(new Error('redis'))
    expect(await s.apply('ADJUST')).toEqual({ status: 'UPDATED', taskId: s.taskId })
  })

  it('changes what came from the template, keeps the rest and says what changed', async () => {
    const s = await setup({ documentRequests: [{ name: 'Extrato' }] })
    await s.talk()
    await s.change({ title: 'DAS mensal', dueDayOfPeriod: 15, competenceMonthOffset: 0, documentRequests: [{ name: 'Folha' }] })
    expect(await s.apply('ADJUST')).toEqual({ status: 'UPDATED', taskId: s.taskId })
    const task = await s.task()
    expect(task).toMatchObject({ title: 'DAS mensal', dueDate: new Date('2027-02-15T00:00:00.000Z'), competence: new Date('2027-02-01T00:00:00.000Z') })
    expect(task.documentRequirements.map((d) => d.name)).toEqual(['Folha'])
    expect(task.comments).toHaveLength(1)
    const entry = task.history.find((h) => h.action === 'adjusted_to_model')
    expect(entry?.toValue).toContain('Vencimento: 10/02/2027 → 15/02/2027')
    expect(await audit(s.org.id, 'task.adjusted')).toMatchObject([{ entity_id: s.taskId }])
    expect((await s.log()).competence.toISOString()).toContain('2027-02-01')
    // The record follows: nothing left to do
    expect((await planTaskUpdates(prisma, s.org.id, { taskId: s.taskId, overwriteText: false })).rows[0].group).toBe('EQUAL')
  })

  it('a new document blocks the task without telling the client', async () => {
    const s = await setup()
    await s.talk()
    await prisma.pendingNotice.deleteMany()
    await s.change({ documentRequests: [{ name: 'Folha' }] })
    await s.apply('ADJUST')
    expect((await s.task()).status).toBe('BLOCKED')
    expect(await prisma.pendingNotice.count()).toBe(0)
  })

  it('the last pending document left: open again, never finished', async () => {
    const s = await setup({ documentRequests: [{ name: 'Extrato' }], autoCompleteOnAllActivitiesDone: true })
    await s.talk()
    expect((await s.task()).status).toBe('BLOCKED')
    await s.change({ documentRequests: [] })
    await s.apply('ADJUST')
    expect((await s.task()).status).toBe('OPEN')
  })

  it('a person took it out of blocked: changing only the date does not put it back', async () => {
    const s = await setup({ documentRequests: [{ name: 'Extrato' }] })
    await updateTask(s.taskId, s.org.id, { status: 'STARTED' }, s.actor)
    await s.change({ dueDayOfPeriod: 15 })
    await s.apply('ADJUST')
    expect((await s.task()).status).toBe('STARTED')
  })

  it('a title edited by hand stays out of reach the next times too', async () => {
    const s = await setup()
    await updateTask(s.taskId, s.org.id, { title: 'DAS parcelado' }, s.actor)
    await s.change({ title: 'DAS mensal', dueDayOfPeriod: 15 })
    await s.apply('ADJUST')
    await s.change({ title: 'DAS 2027', dueDayOfPeriod: 16 })
    await s.apply('ADJUST')
    expect(await s.task()).toMatchObject({ title: 'DAS parcelado', dueDate: new Date('2027-02-16T00:00:00.000Z') })
  })

  it('finished meanwhile: refused', async () => {
    const s = await setup()
    await s.talk()
    await s.change({ dueDayOfPeriod: 15 })
    await prisma.task.update({ where: { id: s.taskId }, data: { status: 'DONE' } })
    expect(await s.apply('ADJUST')).toMatchObject({ status: 'FAILED', errorMessage: expect.stringContaining('concluída ou desconsiderada') })
  })

  it('the template changed after the choice: refused', async () => {
    const s = await setup()
    await s.talk()
    await s.change({ dueDayOfPeriod: 15 })
    const { templateHash } = await planTaskUpdates(prisma, s.org.id, { taskId: s.taskId, overwriteText: false })
    await s.change({ dueDayOfPeriod: 16 })
    for (const action of ['ADJUST', 'REPLACE', 'REGENERATE'] as const) {
      expect(await s.apply(action, { expectedTemplate: templateHash })).toMatchObject({ status: 'FAILED', errorMessage: expect.stringContaining('recorrência mudou') })
    }
    expect((await s.task()).dueDate?.toISOString()).toContain('2027-02-10')
  })
})

describe('disregarded, and another in its place', () => {
  const replaced = async () => {
    const s = await setup()
    await s.talk()
    await s.change({ dueDayOfPeriod: 15 })
    const result = await s.apply('REPLACE')
    if (result.status !== 'CREATED') throw new Error('not replaced')
    return { ...s, newId: result.taskId }
  }

  it('keeps the old one with its history and ties the two', async () => {
    const s = await replaced()
    const old = await s.task()
    expect(old).toMatchObject({ status: 'DISREGARDED', dueDate: new Date('2027-02-10T00:00:00.000Z') })
    expect(old.comments).toHaveLength(1)
    expect(old.history.find((h) => h.toValue === 'DISREGARDED')?.reason).toBe('Vencimento errado')
    expect(await s.task(s.newId)).toMatchObject({ replacesTaskId: s.taskId, dueDate: new Date('2027-02-15T00:00:00.000Z') })
    expect(await audit(s.org.id, 'task.disregarded')).toMatchObject([{ entity_id: s.taskId, reason: 'Vencimento errado' }])
    expect(await audit(s.org.id, 'task.replaced')).toMatchObject([{ entity_id: s.taskId, changes: { taskId: [s.taskId, s.newId] } }])
    expect(await getTaskActions(s.taskId, s.org.id, s.actor, null)).toMatchObject({ canReconsider: false, replacedBy: { id: s.newId } })
    expect(await getTaskActions(s.newId, s.org.id, s.actor, null)).toMatchObject({ replaces: { id: s.taskId } })
  })

  it('the other one is of a department this person cannot open: not named', async () => {
    const s = await replaced()
    const other = await prisma.department.create({ data: { organizationId: s.org.id, name: 'Fiscal' } })
    await prisma.task.update({ where: { id: s.newId }, data: { departmentId: other.id, assigneeId: null } })
    const scope = { kind: 'LIMITED' as const, role: 'ORG_MANAGER' as const, userId: s.manager.id, organizationId: s.org.id, departmentIds: [s.dept.id], seesDepartment: true, assignments: [] }
    const actor = { ...s.actor, id: s.manager.id, role: 'ORG_MANAGER' }
    expect((await getTaskActions(s.taskId, s.org.id, actor, scope)).replacedBy).toBeNull()
    expect((await getTaskActions(s.newId, s.org.id, actor, scope)).replaces).toMatchObject({ id: s.taskId })
  })

  it.each([undefined, '  ', 'abc'])('reason %j is refused', async (reason) => {
    const s = await setup()
    await s.talk()
    await s.change({ dueDayOfPeriod: 15 })
    expect(await s.apply('REPLACE', { reason })).toMatchObject({ status: 'FAILED', errorMessage: 'Informe o motivo para desconsiderar a tarefa' })
    expect((await s.task()).status).not.toBe('DISREGARDED')
  })

  it('the new one cannot be created: the old one stays active', async () => {
    const s = await setup()
    await s.talk()
    await s.change({ dueDayOfPeriod: 15 })
    await prisma.clientAssignment.deleteMany({ where: { clientId: s.client.id } })
    expect(await s.apply('REPLACE')).toMatchObject({ status: 'FAILED' })
    expect(await s.active()).toEqual([{ id: s.taskId }])
    expect((await s.log()).status).toBe('SUCCESS')
  })

  it('asked twice at the same time: one active', async () => {
    const s = await setup()
    await s.talk()
    await s.change({ dueDayOfPeriod: 15 })
    const results = await Promise.all([s.apply('REPLACE'), s.apply('REPLACE')])
    expect(results.map((r) => r.status).sort()).toEqual(['CREATED', 'FAILED'])
    expect(await s.active()).toHaveLength(1)
  })

  it('cannot be brought back while the other exists, by any path', async () => {
    const s = await replaced()
    const conflict = { statusCode: 409, message: expect.stringContaining('substituída') }
    await expect(reconsiderTask(s.taskId, s.org.id, 'Voltar atrás', s.actor)).rejects.toMatchObject(conflict)
    await expect(updateTask(s.taskId, s.org.id, { status: 'OPEN', reason: 'Voltar atrás' }, s.actor)).rejects.toMatchObject(conflict)
    const { column } = await prisma.task.findUniqueOrThrow({ where: { id: s.taskId }, select: { column: { select: { boardId: true } } } })
    const other = await prisma.column.create({ data: { boardId: column.boardId, title: 'Outra', position: 9, statusEffect: 'STARTED' } })
    await expect(moveTask(s.taskId, s.org.id, { columnId: other.id, position: 0, reason: 'Voltar atrás' }, s.actor)).rejects.toMatchObject(conflict)
  })

  it('the new one created again keeps the tie', async () => {
    const s = await replaced()
    await s.change({ dueDayOfPeriod: 16 })
    const again = await s.apply('REGENERATE', { taskId: s.newId })
    expect(again.status).toBe('CREATED')
    if (again.status === 'CREATED') expect((await s.task(again.taskId)).replacesTaskId).toBe(s.taskId)
  })

  it('the new one deleted: the old one answers for the month and can come back', async () => {
    const s = await replaced()
    await deleteTask(s.newId, s.org.id, s.actor)
    expect(await s.log()).toMatchObject({ status: 'SUCCESS', taskId: s.taskId })
    await reconsiderTask(s.taskId, s.org.id, 'Voltar atrás', s.actor)
    await runDailyCheck(new Date('2027-02-01T00:00:00.000Z'))
    const ofMonth = await prisma.task.findMany({ where: { recurringTemplateId: s.template.id, dueDate: { gte: new Date('2027-02-01'), lt: new Date('2027-03-01') } } })
    expect(ofMonth.map((t) => t.id)).toEqual([s.taskId])
  })
})

it('another office: not found, nothing changes', async () => {
  const s = await setup()
  const b = await recurringOffice()
  await s.change({ dueDayOfPeriod: 15 })
  for (const action of ['ADJUST', 'REPLACE', 'REGENERATE'] as const) {
    expect(await s.apply(action, { organizationId: b.org.id, actor: b.actor })).toMatchObject({ status: 'FAILED', errorMessage: 'Tarefa não encontrada' })
  }
  expect(await s.active()).toEqual([{ id: s.taskId }])
})
