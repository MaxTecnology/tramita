import { describe, it, expect } from 'vitest'
import { prisma } from '@/lib/prisma'
import { recordAudit } from '@/modules/audit/audit.service'
import { createTestOrg, createTestPlan, createTestUser } from '@/test/helpers'

async function newImport() {
  const org = await createTestOrg((await createTestPlan()).id)
  const user = await createTestUser(org.id, { role: 'ORG_ADMIN' })
  const imp = await prisma.templateImport.create({
    data: {
      organizationId: org.id, createdById: user.id, fileName: 'tarefas.xlsx', fileSha256: 'ab'.repeat(32),
      payload: { recurring: [{ rowNumber: 2, name: 'Folha' }], os: [] },
      preview: { rows: [], problems: [], next: {} },
      recurringToCreate: 1, osToCreate: 0, skipped: 0, errors: 0,
    },
  })
  return { org, user, imp }
}

describe('TemplateImport', () => {
  it('stores payload and preview as Json and reads them back, starting as PREVIEW', async () => {
    const { imp } = await newImport()
    const got = await prisma.templateImport.findUniqueOrThrow({ where: { id: imp.id } })
    expect(got).toMatchObject({
      status: 'PREVIEW', payload: { recurring: [{ rowNumber: 2, name: 'Folha' }], os: [] },
      preview: { rows: [], problems: [], next: {} }, result: null, confirmedById: null, confirmedAt: null,
    })
  })

  it('deleting the user keeps the import without the author', async () => {
    const { user, imp } = await newImport()
    await prisma.user.delete({ where: { id: user.id } })
    expect(await prisma.templateImport.findUniqueOrThrow({ where: { id: imp.id } })).toMatchObject({ createdById: null })
  })

  it('deleting the office deletes its imports', async () => {
    const { org, imp } = await newImport()
    await prisma.user.deleteMany({ where: { organizationId: org.id } })
    await prisma.organization.delete({ where: { id: org.id } })
    expect(await prisma.templateImport.findUnique({ where: { id: imp.id } })).toBeNull()
  })

  it('the confirmation goes to the office audit chain and the chain stays valid', async () => {
    const { org, user, imp } = await newImport()
    await prisma.$transaction((tx) => recordAudit(tx,
      { type: 'user', id: user.id, name: 'Admin', role: 'ORG_ADMIN', ip: null, userAgent: null },
      {
        action: 'template_import.confirmed', entityType: 'template_import', entityId: imp.id,
        organizationId: org.id, clientId: null, summary: 'Importou 2 tarefas recorrentes e 1 modelo de OS',
      }))
    const events = await prisma.$queryRaw<{ action: string; entity_type: string }[]>`
      SELECT action, entity_type FROM audit.events WHERE chain_key = ${org.id}`
    expect(events).toEqual([{ action: 'template_import.confirmed', entity_type: 'template_import' }])
    const [chain] = await prisma.$queryRaw<{ ok: boolean }[]>`SELECT ok FROM audit.verify_chain(${org.id})`
    expect(chain?.ok).toBe(true)
  })
})
