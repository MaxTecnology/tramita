import { describe, it, expect, vi, afterEach } from 'vitest'
import ExcelJS from 'exceljs'
import { app } from '@/test/setup'
import { prisma } from '@/lib/prisma'
import { toJson } from '@/lib/json'
import * as catalogLock from '@/lib/catalog-lock'
import { AppError } from '@/errors/AppError'
import { createTestDepartment, createTestUser, getAuthHeader } from '@/test/helpers'
import { catalogOffice, catalogTemplate, catalogXlsx, fillCatalog, uploadCatalog } from '@/test/template-import-helpers'
import { toArrayBuffer } from '@/modules/client-imports/read-sheet-core'
import { createTemplate } from '@/modules/recurring-templates/recurring-templates.service'
import * as osModels from '@/modules/os-models/os-models.service'
import * as holidays from '@/modules/holidays/holidays.service'
import { Prisma } from '@prisma/client'
import type { Actor } from '@/modules/tasks/tasks.service'
import { obligationLabel } from './catalog-template'
import { confirmImport, createPreview, getCatalogTemplate, getImport, type TemplateImportView } from './template-imports.service'
import { catalogPayloadSchema } from './template-imports.schema'

const CHANGED = 'Algo mudou desde a prévia. Confira a prévia atualizada antes de importar.'
const FOLHA = { 'Nome*': 'Folha', 'Departamento*': 'Fiscal', 'Periodicidade*': 'Mensal', 'Dia do vencimento*': '15' }
const ABERTURA = { 'Nome*': 'Abertura', 'Departamento*': 'Fiscal' }
const FOLHA_2 = { ...FOLHA, 'Nome*': 'Pró-labore' }

type Data = Parameters<typeof fillCatalog>[1]
const view = (body: string): TemplateImportView => JSON.parse(body) as TemplateImportView

async function preview(auth: string, data: Data): Promise<TemplateImportView> {
  const wb = await catalogTemplate(auth)
  fillCatalog(wb, data)
  const res = await uploadCatalog(auth, await catalogXlsx(wb))
  expect(res.statusCode, res.body).toBe(201)
  const body = view(res.body)
  expect(body.canConfirm, JSON.stringify(body.preview.problems)).toBe(true)
  return body
}

const confirm = (auth: string, id: string) =>
  app.inject({ method: 'POST', url: `/template-imports/${id}/confirm`, headers: { authorization: auth } })

const actorOf = (userId: string): Actor => ({ id: userId, type: 'user', role: 'ORG_ADMIN', ip: null, userAgent: null })

const catalogCounts = async (organizationId: string) => ({
  recurring: await prisma.recurringTaskTemplate.count({ where: { organizationId } }),
  os: await prisma.oSModel.count({ where: { organizationId } }),
})

// Holds the office catalog lock in another transaction until release()
async function holdLock(organizationId: string) {
  let release!: () => void
  let locked = false
  const held = prisma.$transaction(async (tx) => {
    await catalogLock.lockOrgCatalog(tx, organizationId)
    locked = true
    await new Promise<void>((r) => { release = r })
  })
  await vi.waitFor(() => expect(locked).toBe(true))
  return { release: () => release(), held }
}

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('POST /template-imports/:id/confirm', { timeout: 30_000 }, () => {
  it('creates the tasks (places and documents in order) and the OS models, and records it in the audit trail', async () => {
    const { org, auth } = await catalogOffice()
    const imported = await preview(auth, {
      recurring: [FOLHA],
      os: [ABERTURA],
      local: [{ 'Tarefa*': 'Folha', UF: 'SP', 'Dia do vencimento*': '10' }],
      documents: [
        { 'Tarefa ou OS*': 'Folha', 'Tipo*': 'Pedido ao cliente', 'Documento*': 'Ponto' },
        { 'Tarefa ou OS*': 'Folha', 'Tipo*': 'Pedido ao cliente', 'Documento*': 'Férias' },
        { 'Tarefa ou OS*': 'Folha', 'Tipo*': 'Entregue', 'Documento*': 'Holerite' },
        { 'Tarefa ou OS*': 'Abertura', 'Tipo*': 'Pedido ao cliente', 'Documento*': 'Contrato social' },
      ],
    })

    const res = await confirm(auth, imported.id)
    expect(res.statusCode, res.body).toBe(200)
    const body = view(res.body)
    expect(body).toMatchObject({ status: 'IMPORTED', canConfirm: false, confirmedBy: 'Ana Admin' })

    const template = await prisma.recurringTaskTemplate.findFirstOrThrow({
      where: { organizationId: org.id },
      include: { dueRules: true, documentRequests: { orderBy: { position: 'asc' } }, documentDeliveries: true },
    })
    expect(template).toMatchObject({ title: 'Folha', dueScope: 'STATE', isActive: true })
    expect(template.dueRules).toEqual([expect.objectContaining({ uf: 'SP', dueDayOfPeriod: 10 })])
    expect(template.documentRequests.map((d) => [d.name, d.position])).toEqual([['Ponto', 0], ['Férias', 1]])
    expect(template.documentDeliveries.map((d) => d.name)).toEqual(['Holerite'])
    const model = await prisma.oSModel.findFirstOrThrow({ where: { organizationId: org.id }, include: { documentRequests: true } })
    expect(model.documentRequests.map((d) => d.name)).toEqual(['Contrato social'])
    expect(body.result).toEqual({ recurring: [{ id: template.id, name: 'Folha' }], os: [{ id: model.id, name: 'Abertura' }] })

    const stored = await prisma.templateImport.findUniqueOrThrow({ where: { id: imported.id } })
    expect(stored.payload).toBeNull()
    expect(stored.confirmedAt).not.toBeNull()
    const events = await prisma.$queryRaw<{ action: string; entity_id: string; summary: string }[]>`
      SELECT action, entity_id, summary FROM audit.events WHERE chain_key = ${org.id}`
    expect(events).toEqual([{ action: 'template_import.confirmed', entity_id: imported.id, summary: 'Importou 1 tarefa recorrente e 1 modelo de OS' }])
  })

  it('all or nothing: a failure on the second OS leaves nothing created and the import as a preview', async () => {
    const { org, admin, auth } = await catalogOffice()
    const imported = await preview(auth, { recurring: [FOLHA], os: [ABERTURA, { 'Nome*': 'Baixa', 'Departamento*': 'Fiscal' }] })
    const real = osModels.insertOSModel
    let calls = 0
    vi.spyOn(osModels, 'insertOSModel').mockImplementation(async (...args) => {
      calls++
      if (calls === 2) throw new Error('conexão perdida')
      return real(...args)
    })

    await expect(confirmImport(imported.id, org.id, actorOf(admin.id))).rejects.toThrow('conexão perdida')
    expect(await catalogCounts(org.id)).toEqual({ recurring: 0, os: 0 })
    expect((await getImport(imported.id, org.id)).status).toBe('PREVIEW')
  })

  it('a department deleted since the preview: 409, the row shows the error, nothing created', async () => {
    const { org, auth } = await catalogOffice()
    const pessoal = await createTestDepartment(org.id, { name: 'Pessoal' })
    const imported = await preview(auth, { recurring: [{ ...FOLHA, 'Departamento*': 'Pessoal' }], os: [ABERTURA] })
    await prisma.department.delete({ where: { id: pessoal.id } })

    const res = await confirm(auth, imported.id)
    expect(res.statusCode).toBe(409)
    expect(JSON.parse(res.body)).toMatchObject({ message: CHANGED })
    expect(await catalogCounts(org.id)).toEqual({ recurring: 0, os: 0 })
    const now = await getImport(imported.id, org.id)
    expect(now).toMatchObject({ status: 'PREVIEW', canConfirm: false, counts: { recurringToCreate: 0, osToCreate: 1, errors: 1 } })
    expect(now.preview.problems).toContainEqual({ sheet: 'Recorrentes', rowNumber: 2, column: 'Departamento*', message: 'Departamento não encontrado.', level: 'error' })
    expect(now.preview.rows).toContainEqual({ sheet: 'Recorrentes', rowNumber: 2, name: 'Folha', outcome: 'error' })
  })

  it('a robot type deactivated since the preview: 409 and the row shows the error', async () => {
    const { org, auth } = await catalogOffice()
    const type = await prisma.obligationType.create({ data: { code: `DAS-${org.id}`, name: 'DAS', organizationId: org.id } })
    const imported = await preview(auth, {
      recurring: [FOLHA],
      documents: [{ 'Tarefa ou OS*': 'Folha', 'Tipo*': 'Entregue', 'Documento*': 'DAS', 'Tipo do robô': obligationLabel(type, new Set()) }],
    })
    await prisma.obligationType.update({ where: { id: type.id }, data: { isActive: false } })

    const res = await confirm(auth, imported.id)
    expect(res.statusCode).toBe(409)
    expect(await catalogCounts(org.id)).toEqual({ recurring: 0, os: 0 })
    expect((await getImport(imported.id, org.id)).preview.problems).toContainEqual(
      { sheet: 'Recorrentes', rowNumber: 2, column: null, message: 'Tipo do robô não encontrado (aba Documentos): ele foi desativado ou excluído.', level: 'error' })
  })

  it('a task with the same name created on screen since the preview: 409, the row is skipped, and confirming again creates the rest', async () => {
    const { org, fiscal, auth } = await catalogOffice()
    const imported = await preview(auth, {
      recurring: [FOLHA], os: [ABERTURA],
      local: [{ 'Tarefa*': 'Folha', UF: 'SP', 'Dia do vencimento*': '10' }],
    })
    await createTemplate(org.id, {
      departmentId: fiscal.id, title: 'folha', periodicity: 'MONTHLY', priority: 'MEDIUM', dueDayOfPeriod: 5, dueBusinessDayRoll: 'NONE',
      dueMonthAnchor: 1, competenceMonthOffset: 1, targetOffsetDays: 0, targetBusinessDayRoll: 'NONE', generationMonthOffset: 1,
      generationDayOfPeriod: 20, autoCompleteOnAllActivitiesDone: false, notifyViaWhatsapp: true, notifyViaEmail: false,
      visibleToClient: true, isActive: true, documentRequests: [], documentDeliveries: [],
    })

    const first = await confirm(auth, imported.id)
    expect(first.statusCode).toBe(409)
    expect(JSON.parse(first.body)).toMatchObject({ message: CHANGED })
    const updated = await getImport(imported.id, org.id)
    expect(updated).toMatchObject({ canConfirm: true, counts: { recurringToCreate: 0, osToCreate: 1, skipped: 1, errors: 0 } })
    expect(updated.preview.rows).toContainEqual({ sheet: 'Recorrentes', rowNumber: 2, name: 'Folha', outcome: 'skip' })
    expect(updated.preview.rows).toContainEqual({ sheet: 'Vencimento local', rowNumber: 2, name: 'Folha', outcome: 'ignored' })
    expect(updated.preview.next[2]).toBeUndefined()

    const second = await confirm(auth, imported.id)
    expect(second.statusCode, second.body).toBe(200)
    expect(await catalogCounts(org.id)).toEqual({ recurring: 1, os: 1 })
    expect(view(second.body).result).toEqual({ recurring: [], os: [expect.objectContaining({ name: 'Abertura' })] })
  })

  it('dates and warnings that changed since the preview do not block the confirmation', async () => {
    const { org, auth } = await catalogOffice()
    const imported = await preview(auth, { recurring: [FOLHA] })
    // As if the preview had been made in another month: other next dates and a warning that no longer applies
    const stored = await prisma.templateImport.findUniqueOrThrow({ where: { id: imported.id } })
    const old = {
      ...imported.preview,
      next: { 2: [{ place: null, noTask: false, dueDate: '2020-01-15', competence: '2019-12', createdOn: '2020-01-20', target: null, bornLate: true }] },
      problems: [{ sheet: 'Recorrentes', rowNumber: 2, column: null, message: 'A tarefa seria criada depois do próprio vencimento.', level: 'warning' }],
    }
    await prisma.templateImport.update({ where: { id: stored.id }, data: { preview: toJson(old) } })

    const res = await confirm(auth, imported.id)
    expect(res.statusCode, res.body).toBe(200)
    expect(await catalogCounts(org.id)).toEqual({ recurring: 1, os: 0 })
  })

  it('two confirmations at once: one imports, the other is told it was already confirmed', async () => {
    const { org, admin, auth } = await catalogOffice()
    const imported = await preview(auth, { recurring: [FOLHA], os: [ABERTURA] })
    const results = await Promise.allSettled([
      confirmImport(imported.id, org.id, actorOf(admin.id)), confirmImport(imported.id, org.id, actorOf(admin.id)),
    ])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const rejected = results.find((r) => r.status === 'rejected')
    expect(rejected?.status === 'rejected' && rejected.reason).toEqual(new AppError(409, 'Esta importação já foi confirmada.'))
    expect(await catalogCounts(org.id)).toEqual({ recurring: 1, os: 1 })
  })

  it('a preview older than 7 days cannot be confirmed', async () => {
    const { org, auth } = await catalogOffice()
    const imported = await preview(auth, { recurring: [FOLHA] })
    await prisma.templateImport.update({ where: { id: imported.id }, data: { createdAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000) } })
    const res = await confirm(auth, imported.id)
    expect(res.statusCode).toBe(409)
    expect(JSON.parse(res.body)).toMatchObject({ message: 'A prévia expirou. Envie a planilha de novo.' })
    expect((await getImport(imported.id, org.id)).status).toBe('EXPIRED')
    expect(await catalogCounts(org.id)).toEqual({ recurring: 0, os: 0 })
  })

  it('waits for the office catalog lock held elsewhere and then imports', async () => {
    const { org, admin, auth } = await catalogOffice()
    const imported = await preview(auth, { recurring: [FOLHA] })
    const lock = await holdLock(org.id)
    let done = false
    const confirming = confirmImport(imported.id, org.id, actorOf(admin.id)).then((v) => { done = true; return v })
    await new Promise((r) => setTimeout(r, 300))
    expect(done).toBe(false)
    lock.release()
    await lock.held
    expect((await confirming).status).toBe('IMPORTED')
  })

  it('another office gets 404; manager and member get 403 on every route', async () => {
    const mine = await catalogOffice()
    const other = await catalogOffice()
    const imported = await preview(mine.auth, { recurring: [FOLHA] })
    expect((await confirm(other.auth, imported.id)).statusCode).toBe(404)

    for (const role of ['ORG_MANAGER', 'ORG_MEMBER'] as const) {
      const user = await createTestUser(mine.org.id, { role, email: `${role}-${mine.org.id}@x.com`, departmentIds: [mine.fiscal.id] })
      const auth = await getAuthHeader(user.email, 'Test@1234')
      const calls = [
        app.inject({ method: 'GET', url: '/template-imports/template', headers: { authorization: auth } }),
        uploadCatalog(auth, Buffer.from('x')),
        app.inject({ method: 'GET', url: '/template-imports', headers: { authorization: auth } }),
        app.inject({ method: 'GET', url: `/template-imports/${imported.id}`, headers: { authorization: auth } }),
        confirm(auth, imported.id),
      ]
      for (const res of await Promise.all(calls)) expect(res.statusCode).toBe(403)
    }
    expect(await catalogCounts(mine.org.id)).toEqual({ recurring: 0, os: 0 })
  })
})

describe('confirmation failures that are not in the sheet', { timeout: 30_000 }, () => {
  it('a preview stored by an older version of the system (payload no longer valid): 409 asking for the sheet again, nothing created', async () => {
    const { org, auth } = await catalogOffice()
    const imported = await preview(auth, { recurring: [FOLHA], os: [ABERTURA] })
    const row = await prisma.templateImport.findUniqueOrThrow({ where: { id: imported.id } })
    const payload = catalogPayloadSchema.parse(row.payload)
    await prisma.templateImport.update({
      where: { id: imported.id },
      data: { payload: toJson({ ...payload, recurring: payload.recurring.map((i) => ({ ...i, input: { ...i.input, periodicity: 'DAILY' } })) }) },
    })

    const res = await confirm(auth, imported.id)
    expect(res.statusCode).toBe(409)
    expect(JSON.parse(res.body)).toMatchObject({ message: 'Esta prévia foi feita numa versão anterior do sistema. Envie a planilha de novo.' })
    expect(await catalogCounts(org.id)).toEqual({ recurring: 0, os: 0 })
    expect((await getImport(imported.id, org.id)).status).toBe('PREVIEW')
  })

  it('a confirmation that runs out of time: clear message instead of a server error, nothing written', async () => {
    const { org, auth } = await catalogOffice()
    const imported = await preview(auth, { recurring: [FOLHA], os: [ABERTURA] })
    // What Prisma throws when the interactive transaction's time is up
    vi.spyOn(osModels, 'insertOSModel').mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('Transaction already closed: A query cannot be executed on an expired transaction.', { code: 'P2028', clientVersion: 'test' }),
    )

    const res = await confirm(auth, imported.id)
    expect(res.statusCode).toBe(422)
    expect(JSON.parse(res.body)).toMatchObject({
      message: 'A importação demorou mais que o permitido e nada foi gravado. Divida a planilha em arquivos menores e envie de novo.',
    })
    expect(await catalogCounts(org.id)).toEqual({ recurring: 0, os: 0 })
    expect((await getImport(imported.id, org.id)).status).toBe('PREVIEW')
  })

  it('a transaction that could not even start (connections busy): try again later, not "split the sheet"', async () => {
    const { org, auth } = await catalogOffice()
    const imported = await preview(auth, { recurring: [FOLHA], os: [ABERTURA] })
    // Same code P2028, raised when the pool gives no connection within maxWait
    vi.spyOn(osModels, 'insertOSModel').mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('Transaction API error: Unable to start a transaction in the given time.', { code: 'P2028', clientVersion: 'test' }),
    )

    const res = await confirm(auth, imported.id)
    expect(res.statusCode).toBe(503)
    expect(JSON.parse(res.body)).toMatchObject({ message: 'O sistema está ocupado agora e nada foi gravado. Tente de novo em instantes.' })
    expect(await catalogCounts(org.id)).toEqual({ recurring: 0, os: 0 })
    expect((await getImport(imported.id, org.id)).status).toBe('PREVIEW')
  })

  it('the holidays for the updated preview are read before the transaction (no second connection while it holds the first)', async () => {
    const { org, admin, auth } = await catalogOffice()
    const pessoal = await createTestDepartment(org.id, { name: 'Pessoal' })
    const imported = await preview(auth, { recurring: [{ ...FOLHA, 'Departamento*': 'Pessoal' }, FOLHA_2], os: [ABERTURA] })
    await prisma.department.delete({ where: { id: pessoal.id } })
    // Inside the transaction the catalog lock comes first: a holiday read after it holds a second connection
    const order: string[] = []
    const realLock = catalogLock.lockOrgCatalog
    vi.spyOn(catalogLock, 'lockOrgCatalog').mockImplementation(async (...args) => { order.push('lock'); return realLock(...args) })
    const realLoad = holidays.loadHolidaySet
    vi.spyOn(holidays, 'loadHolidaySet').mockImplementation(async (...args) => { order.push('holidays'); return realLoad(...args) })

    await expect(confirmImport(imported.id, org.id, actorOf(admin.id))).rejects.toMatchObject({ statusCode: 409 })
    expect(order).toEqual(['holidays', 'lock'])
  })
})

describe('volume', () => {
  it('150 tasks (3 places and 2 documents each) and 150 OS are imported in one confirmation', { timeout: 120_000 }, async () => {
    const { org, admin } = await catalogOffice()
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(toArrayBuffer(await getCatalogTemplate(org.id)))
    const names = Array.from({ length: 150 }, (_, i) => `Tarefa ${i + 1}`)
    fillCatalog(wb, {
      recurring: names.map((name) => ({ ...FOLHA, 'Nome*': name })),
      os: names.map((_, i) => ({ ...ABERTURA, 'Nome*': `OS ${i + 1}` })),
      local: names.flatMap((name) => ['SP', 'RJ', 'MG'].map((uf) => ({ 'Tarefa*': name, UF: uf, 'Dia do vencimento*': '10' }))),
      documents: names.flatMap((name) => [
        { 'Tarefa ou OS*': name, 'Tipo*': 'Pedido ao cliente', 'Documento*': 'Ponto' },
        { 'Tarefa ou OS*': name, 'Tipo*': 'Entregue', 'Documento*': 'Holerite' },
      ]),
    })
    const imported = await createPreview(org.id, admin.id, 'volume.xlsx', await catalogXlsx(wb))
    expect(imported).toMatchObject({ canConfirm: true, counts: { recurringToCreate: 150, osToCreate: 150 } })

    const done = await confirmImport(imported.id, org.id, actorOf(admin.id))
    expect(done.status).toBe('IMPORTED')
    expect(await catalogCounts(org.id)).toEqual({ recurring: 150, os: 150 })
    expect(await prisma.recurringDueRule.count({ where: { template: { organizationId: org.id } } })).toBe(450)
  })
})
