import { prisma } from '@/lib/prisma'
import { createTestClient, createTestOrg, createTestPlan } from '@/test/helpers'

async function newImport() {
  const plan = await createTestPlan()
  const org = await createTestOrg(plan.id)
  const created = await prisma.clientImport.create({
    data: {
      organizationId: org.id,
      fileName: 'clientes.xlsx',
      totalRows: 1,
      readyRows: 1,
      skippedRows: 0,
      errorRows: 0,
      headers: ['Código'],
    },
  })
  return { org, created }
}

describe('client import tables', () => {
  it('refuses two rows with the same number in one import', async () => {
    const { created } = await newImport()
    const row = { importId: created.id, rowNumber: 2, status: 'READY' as const, original: {}, problems: [] }
    await prisma.clientImportRow.create({ data: row })
    await expect(prisma.clientImportRow.create({ data: row })).rejects.toMatchObject({ code: 'P2002' })
  })

  it('deleting the import deletes its rows', async () => {
    const { created } = await newImport()
    await prisma.clientImportRow.create({ data: { importId: created.id, rowNumber: 2, status: 'READY', original: {}, problems: [] } })
    await prisma.clientImport.delete({ where: { id: created.id } })
    expect(await prisma.clientImportRow.count({ where: { importId: created.id } })).toBe(0)
  })

  it('deleting a client keeps the row with clientId null', async () => {
    const { org, created } = await newImport()
    const client = await createTestClient(org.id)
    const row = await prisma.clientImportRow.create({
      data: { importId: created.id, rowNumber: 2, status: 'CREATED', original: {}, problems: [], clientId: client.id },
    })
    await prisma.client.delete({ where: { id: client.id } })
    const after = await prisma.clientImportRow.findUniqueOrThrow({ where: { id: row.id } })
    expect(after.clientId).toBeNull()
  })
})
