import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BusinessDayRoll, GenerationStatus, RecurrencePeriodicity } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { todayInBRT } from '@/lib/date-only'
import {
  createTestPlan, createTestOrg, createTestUser, createTestDepartment, createTestClient, createTestBoard, createTestColumn,
} from '@/test/helpers'

// The data part of the migration, run again over rows in the old shape
async function backfill(migration = '20261224150100_recurring_due_period') {
  const sql = readFileSync(join(__dirname, `../../../prisma/migrations/${migration}/migration.sql`), 'utf8')
  const part = sql.split('-- backfill:start')[1].split('-- backfill:end')[0]
  const statements = part.split('\n').filter((l) => !l.startsWith('--')).join('\n').split(';').map((s) => s.trim()).filter(Boolean)
  for (const statement of statements) await prisma.$executeRawUnsafe(statement)
}

const utc = (y: number, m: number, d = 1) => new Date(Date.UTC(y, m - 1, d))

async function office() {
  const org = await createTestOrg((await createTestPlan()).id)
  const dept = await createTestDepartment(org.id)
  const client = await createTestClient(org.id)
  const column = await createTestColumn((await createTestBoard(org.id, client.id)).id)
  const user = await createTestUser(org.id)

  const template = (o: { periodicity?: RecurrencePeriodicity; day?: number; roll?: BusinessDayRoll; competenceMonthOffset?: number; generationMonthOffset?: number } = {}) =>
    prisma.recurringTaskTemplate.create({
      data: {
        organizationId: org.id, departmentId: dept.id, title: 'T', periodicity: o.periodicity ?? 'MONTHLY',
        dueDayOfPeriod: o.day ?? 10, dueBusinessDayRoll: o.roll ?? 'NONE', competenceMonthOffset: o.competenceMonthOffset ?? 1,
        generationMonthOffset: o.generationMonthOffset ?? 1, generationDayOfPeriod: 20,
      },
    })
  const log = async (templateId: string, competence: Date, o: { due?: Date; status?: GenerationStatus; taskId?: string; createdAt?: Date } = {}) => {
    const task = o.due
      ? await prisma.task.create({
          data: { title: 'T', position: 0, columnId: column.id, departmentId: dept.id, creatorId: user.id, recurringTemplateId: templateId, competence, dueDate: o.due },
        })
      : null
    return prisma.recurringGenerationLog.create({
      data: { templateId, clientId: client.id, competence, status: o.status ?? 'SUCCESS', taskId: task?.id ?? o.taskId, createdAt: o.createdAt },
    })
  }
  return { org, client, template, log }
}
const stored = (id: string) => prisma.recurringGenerationLog.findUniqueOrThrow({ where: { id } })

describe('migration: due period of what was already generated', () => {
  it('takes the month from the due date of the task, not from the competence rule of today', async () => {
    const o = await office()
    const t = await o.template({ competenceMonthOffset: 0 }) // it was 1 when the task was created
    const log = await o.log(t.id, utc(2027, 1), { due: utc(2027, 2, 10) })
    await backfill()
    expect((await stored(log.id)).duePeriod).toBe('2027-02')
  })

  it('undoes the weekend roll that crossed the month, both ways', async () => {
    const o = await office()
    const forward = await o.log((await o.template({ day: 31, roll: 'FORWARD' })).id, utc(2026, 12), { due: utc(2027, 2, 1) })
    const backward = await o.log((await o.template({ day: 1, roll: 'BACKWARD' })).id, utc(2027, 4), { due: utc(2027, 4, 30) })
    const early = await o.log((await o.template({ day: 1, roll: 'FORWARD' })).id, utc(2027, 1), { due: utc(2027, 2, 1) })
    await backfill()
    expect((await stored(forward.id)).duePeriod).toBe('2027-01')
    expect((await stored(backward.id)).duePeriod).toBe('2027-05')
    expect((await stored(early.id)).duePeriod).toBe('2027-02')
  })

  it('only the rule of the client place counts, not the exception of another state', async () => {
    const o = await office() // client in SE
    const other = await o.template({ day: 5 })
    const own = await o.template({ day: 5 })
    await prisma.recurringTaskTemplate.updateMany({ where: { id: { in: [other.id, own.id] } }, data: { dueScope: 'STATE' } })
    await prisma.recurringDueRule.create({ data: { templateId: other.id, uf: 'SP', dueDayOfPeriod: 28, dueBusinessDayRoll: 'FORWARD' } })
    await prisma.recurringDueRule.create({ data: { templateId: own.id, uf: 'SE', dueDayOfPeriod: 28, dueBusinessDayRoll: 'FORWARD' } })
    const a = await o.log(other.id, utc(2027, 1), { due: utc(2027, 2, 5) })
    const b = await o.log(own.id, utc(2027, 1), { due: utc(2027, 3, 1) })
    await backfill()
    expect((await stored(a.id)).duePeriod).toBe('2027-02')
    expect((await stored(b.id)).duePeriod).toBe('2027-02')
  })

  it('weekly keeps its ISO week; a failure without a task uses competence + offset', async () => {
    const o = await office()
    const weekly = await o.log((await o.template({ periodicity: 'WEEKLY', day: 5 })).id, utc(2027, 2, 1), { due: utc(2027, 2, 5) })
    const failed = await o.log((await o.template({ competenceMonthOffset: 2 })).id, utc(2026, 12), { status: 'FAILED' })
    await backfill()
    expect((await stored(weekly.id)).duePeriod).toBe('2027-W05')
    const f = await stored(failed.id)
    expect(f.duePeriod).toBe('2027-02')
    expect(f.failureNotifiedAt).not.toBeNull()
  })

  it('two tasks of the same period stay: the oldest answers for it, the other has no period', async () => {
    const o = await office()
    const t = await o.template()
    const second = await o.log(t.id, utc(2027, 2), { due: utc(2027, 2, 10), createdAt: utc(2027, 1, 21) })
    const first = await o.log(t.id, utc(2027, 1), { due: utc(2027, 2, 10), createdAt: utc(2027, 1, 20) })
    await backfill()
    expect((await stored(first.id)).duePeriod).toBe('2027-02')
    expect((await stored(second.id)).duePeriod).toBeNull()
    expect(await prisma.task.count({ where: { recurringTemplateId: t.id } })).toBe(2)
  })

  it('a deleted task becomes a skipped occurrence', async () => {
    const o = await office()
    const log = await o.log((await o.template()).id, utc(2027, 1), { taskId: 'gone' })
    await backfill()
    expect(await stored(log.id)).toMatchObject({ status: 'SKIPPED', duePeriod: '2027-02', taskId: null })
  })

  it('keeps the extra months ahead and starts each link at the first month not open yet', async () => {
    const o = await office()
    const today = new Date(todayInBRT(new Date()))
    const opened = today.getUTCDate() >= 20 ? 1 : 0
    for (const [offset, extra] of [[0, 0], [1, 0], [3, 2]] as const) {
      const t = await o.template({ generationMonthOffset: offset })
      const link = await prisma.recurringTaskAssignment.create({ data: { templateId: t.id, clientId: o.client.id } })
      await backfill()
      expect((await prisma.recurringTaskTemplate.findUniqueOrThrow({ where: { id: t.id } })).extraLeadMonths).toBe(extra)
      expect((await prisma.recurringTaskAssignment.findUniqueOrThrow({ where: { id: link.id } })).startMonth)
        .toEqual(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + opened + extra + 1, 1)))
    }
  })
})

describe('migration: due month of each record', () => {
  it('a month is itself; a week is the month of its due day, by the rule of the client\'s place', async () => {
    const o = await office()
    await prisma.client.update({ where: { id: o.client.id }, data: { estado: 'SP' } })
    const [monthly, byDefault, byState] = [await o.template(), await o.template({ periodicity: 'WEEKLY', day: 1 }), await o.template({ periodicity: 'WEEKLY', day: 1 })]
    await prisma.recurringTaskTemplate.update({ where: { id: byState.id }, data: { dueScope: 'STATE', dueRules: { create: { uf: 'SP', dueDayOfPeriod: 5, dueBusinessDayRoll: 'NONE' } } } })
    const month = async (templateId: string, duePeriod: string | null) => {
      const { id } = await prisma.recurringGenerationLog.create({ data: { templateId, clientId: o.client.id, competence: utc(2027, 1), duePeriod, status: 'SUCCESS' } })
      return async () => (await stored(id)).dueMonth
    }
    // 2027-W13 starts on Monday 29/03: Friday is already April
    const logs = [await month(monthly.id, '2027-02'), await month(monthly.id, null), await month(byDefault.id, '2027-W13'), await month(byState.id, '2027-W13'), await month(byState.id, '2026-W53')]
    await backfill('20261224180000_recurring_log_due_month')
    expect(await Promise.all(logs.map((read) => read()))).toEqual([utc(2027, 2), null, utc(2027, 3), utc(2027, 4), utc(2027, 1)])
  })
})
