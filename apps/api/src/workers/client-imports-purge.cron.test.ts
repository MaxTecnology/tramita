import { describe, expect, it } from 'vitest'
import type { ClientImportStatus } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { createTestOrg, createTestPlan } from '@/test/helpers'
import { failStuckClientImports, purgeClientImports, runPurgeSteps } from './client-imports-purge.cron'
import { purgeTemplateImports } from '@/modules/template-imports/template-imports.service'

const DAY = 24 * 60 * 60 * 1000
const now = new Date('2026-12-19T07:00:00Z')
const at = (days: number) => new Date(now.getTime() - days * DAY)

async function clientImport(organizationId: string, status: ClientImportStatus, createdAt: Date, finishedAt: Date | null = null) {
  return prisma.clientImport.create({
    data: {
      organizationId, fileName: `${status}.xlsx`, status, createdAt, finishedAt,
      totalRows: 2, readyRows: 2, skippedRows: 0, errorRows: 0, createdCount: 2, headers: ['Código'],
      rows: { create: [2, 3].map((rowNumber) => ({ rowNumber, status: 'READY' as const, original: {}, problems: [] })) },
    },
  })
}

const rowCount = (importId: string) => prisma.clientImportRow.count({ where: { importId } })

describe('limpeza das importações de clientes', () => {
  it('removes previews older than 7 days with their rows, keeps newer ones and QUEUED/RUNNING', async () => {
    const org = await createTestOrg((await createTestPlan()).id)
    const oldPreview = await clientImport(org.id, 'PREVIEW', at(8))
    const recentPreview = await clientImport(org.id, 'PREVIEW', at(6))
    const queued = await clientImport(org.id, 'QUEUED', at(10))
    const running = await clientImport(org.id, 'RUNNING', at(10))

    const result = await purgeClientImports(now)

    expect(result.previews).toBe(1)
    expect(await prisma.clientImport.findUnique({ where: { id: oldPreview.id } })).toBeNull()
    expect(await rowCount(oldPreview.id)).toBe(0)
    for (const kept of [recentPreview, queued, running]) expect(await rowCount(kept.id)).toBe(2)
  })

  it('removes rows of imports finished more than 90 days ago, keeping the import and its totals', async () => {
    const org = await createTestOrg((await createTestPlan()).id)
    const oldDone = await clientImport(org.id, 'DONE', at(100), at(91))
    const oldFailed = await clientImport(org.id, 'FAILED', at(100), at(95))
    const recentDone = await clientImport(org.id, 'DONE', at(100), at(89))

    const result = await purgeClientImports(now)

    expect(result.rows).toBe(4)
    expect(await rowCount(oldDone.id)).toBe(0)
    expect(await rowCount(oldFailed.id)).toBe(0)
    expect(await rowCount(recentDone.id)).toBe(2)
    expect(await prisma.clientImport.findUniqueOrThrow({ where: { id: oldDone.id } })).toMatchObject({ totalRows: 2, createdCount: 2, status: 'DONE' })
  })
})

describe('limpeza das linhas já importadas (LGPD)', () => {
  it('clears the typed cells of CREATED and SKIPPED rows of finished imports, keeps ERROR rows and unfinished imports', async () => {
    const org = await createTestOrg((await createTestPlan()).id)
    const typed = { 'Código': '001', 'Contato do portal: e-mail': 'ana@cliente.com' }
    const done = await clientImport(org.id, 'DONE', at(2), at(1))
    const running = await clientImport(org.id, 'RUNNING', at(2))
    await prisma.clientImportRow.updateMany({ where: { importId: { in: [done.id, running.id] } }, data: { status: 'CREATED', original: typed, data: { contact: { email: 'ana@cliente.com' } } } })
    await prisma.clientImportRow.create({ data: { importId: done.id, rowNumber: 4, status: 'SKIPPED', original: typed, problems: [] } })
    await prisma.clientImportRow.create({ data: { importId: done.id, rowNumber: 5, status: 'ERROR', original: typed, problems: [] } })

    const result = await purgeClientImports(now)

    expect(result.cleared).toBe(3)
    const rows = await prisma.clientImportRow.findMany({ where: { importId: done.id }, orderBy: { rowNumber: 'asc' } })
    expect(rows.map((r) => [r.status, r.original, r.data])).toEqual([
      ['CREATED', {}, null], ['CREATED', {}, null], ['SKIPPED', {}, null], ['ERROR', typed, null],
    ])
    for (const row of await prisma.clientImportRow.findMany({ where: { importId: running.id } })) expect(row.original).toEqual(typed)
    expect((await purgeClientImports(now)).cleared).toBe(0)
  })
})

describe('importação de clientes parada na fila ou no meio', () => {
  const HOUR = 60 * 60 * 1000
  const hoursAgo = (h: number) => new Date(now.getTime() - h * HOUR)

  it('an import QUEUED or RUNNING with no activity for 6 hours becomes FAILED, its pending rows go to the errors file', async () => {
    const org = await createTestOrg((await createTestPlan()).id)
    const lostQueued = await clientImport(org.id, 'QUEUED', at(1))
    const lostRunning = await clientImport(org.id, 'RUNNING', at(1))
    const working = await clientImport(org.id, 'RUNNING', at(1))
    const done = await clientImport(org.id, 'DONE', at(1), at(1))
    await prisma.clientImport.updateMany({ where: { id: { in: [lostQueued.id, lostRunning.id, done.id] } }, data: { updatedAt: hoursAgo(7) } })
    await prisma.clientImport.update({ where: { id: working.id }, data: { updatedAt: hoursAgo(5) } })

    expect(await failStuckClientImports(now)).toBe(2)

    for (const lost of [lostQueued, lostRunning]) {
      expect(await prisma.clientImport.findUniqueOrThrow({ where: { id: lost.id } })).toMatchObject({ status: 'FAILED', errorRows: 2 })
      const rows = await prisma.clientImportRow.findMany({ where: { importId: lost.id } })
      expect(rows.map((r) => r.status)).toEqual(['ERROR', 'ERROR'])
    }
    expect((await prisma.clientImport.findUniqueOrThrow({ where: { id: working.id } })).status).toBe('RUNNING')
    expect((await prisma.clientImport.findUniqueOrThrow({ where: { id: done.id } })).status).toBe('DONE')
  })

  it('every change to the import counts as activity (updatedAt follows the writes)', async () => {
    const org = await createTestOrg((await createTestPlan()).id)
    const running = await clientImport(org.id, 'RUNNING', at(1))
    await prisma.clientImport.update({ where: { id: running.id }, data: { updatedAt: hoursAgo(7) } })

    await prisma.clientImport.updateMany({ where: { id: running.id }, data: { createdCount: 1 } })

    const after = await prisma.clientImport.findUniqueOrThrow({ where: { id: running.id } })
    expect(after.updatedAt.getTime()).toBeGreaterThan(hoursAgo(1).getTime())
  })
})

describe('limpeza das importações de tarefas e OS', () => {
  async function templateImport(organizationId: string, status: 'PREVIEW' | 'IMPORTED', createdAt: Date) {
    return prisma.templateImport.create({
      data: {
        organizationId, fileName: `${status}.xlsx`, fileSha256: 'ab'.repeat(32), status, createdAt,
        payload: { recurring: [], os: [] }, preview: { rows: [], problems: [], next: {} },
        recurringToCreate: 1, osToCreate: 0, skipped: 0, errors: 0,
      },
    })
  }

  it('clears the payload of previews older than 7 days, keeping the preview for the history', async () => {
    const org = await createTestOrg((await createTestPlan()).id)
    const old = await templateImport(org.id, 'PREVIEW', at(8))
    const recent = await templateImport(org.id, 'PREVIEW', at(1))
    const imported = await templateImport(org.id, 'IMPORTED', at(30))

    expect(await purgeTemplateImports(now)).toEqual({ payloads: 1 })

    expect(await prisma.templateImport.findUniqueOrThrow({ where: { id: old.id } })).toMatchObject({ payload: null, preview: { rows: [] } })
    for (const kept of [recent, imported]) {
      expect((await prisma.templateImport.findUniqueOrThrow({ where: { id: kept.id } })).payload).toEqual({ recurring: [], os: [] })
    }
  })
})

describe('passos da limpeza', () => {
  it('a failing step does not stop the next ones, and the job still fails at the end', async () => {
    const ran: string[] = []
    const steps = [
      { name: 'clientes', run: async () => { ran.push('clientes'); throw new Error('banco fora') } },
      { name: 'tarefas e OS', run: async () => { ran.push('tarefas e OS'); return { payloads: 1 } } },
    ]

    await expect(runPurgeSteps(steps)).rejects.toThrow('1 passo(s) da limpeza falharam: clientes')
    expect(ran).toEqual(['clientes', 'tarefas e OS'])
  })

  it('all steps ok: resolves with each result by name', async () => {
    const result = await runPurgeSteps([
      { name: 'a', run: async () => ({ n: 1 }) },
      { name: 'b', run: async () => ({ n: 2 }) },
    ])
    expect(result).toEqual({ a: { n: 1 }, b: { n: 2 } })
  })
})
