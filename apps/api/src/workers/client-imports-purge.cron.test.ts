import { describe, expect, it } from 'vitest'
import type { ClientImportStatus } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { createTestOrg, createTestPlan } from '@/test/helpers'
import { purgeClientImports } from './client-imports-purge.cron'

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
