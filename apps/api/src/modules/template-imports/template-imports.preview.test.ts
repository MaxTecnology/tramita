import { describe, it, expect, vi, afterEach } from 'vitest'
import ExcelJS from 'exceljs'
import { Prisma } from '@prisma/client'
import { app } from '@/test/setup'
import { prisma } from '@/lib/prisma'
import { toJson } from '@/lib/json'
import { createTestClient, createTestOrg, createTestPlan, createTestRecurringAssignment, createTestUser, getAuthHeader } from '@/test/helpers'
import { catalogOffice, catalogTemplate, catalogXlsx, fillCatalog, uploadCatalog } from '@/test/template-import-helpers'
import { toArrayBuffer } from '@/modules/client-imports/read-sheet-core'
import { loadHolidaySet } from '@/modules/holidays/holidays.service'
import { startOfTodayInBRT } from '@/lib/date-only'
import { createTemplate } from '@/modules/recurring-templates/recurring-templates.service'
import { runDailyCheck } from '@/modules/recurring-templates/daily-check'
import { nextOccurrences } from './catalog-dates'
import { obligationLabel } from './catalog-template'
import { catalogPayloadSchema } from './template-imports.schema'
import { createPreview, getCatalogTemplate, type TemplateImportView } from './template-imports.service'

const FOLHA = { 'Nome*': 'Folha', 'Departamento*': 'Fiscal', 'Periodicidade*': 'Mensal', 'Dia do vencimento*': '15' }
const day = (d: Date) => d.toISOString().slice(0, 10)

async function upload(auth: string, data: Parameters<typeof fillCatalog>[1]) {
  const wb = await catalogTemplate(auth)
  fillCatalog(wb, data)
  return uploadCatalog(auth, await catalogXlsx(wb))
}

const view = (body: string): TemplateImportView => JSON.parse(body) as TemplateImportView

// Each test builds, fills and reads a real workbook (isolated reader thread): slower than 5 s on a busy machine
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('POST /template-imports (preview)', { timeout: 20_000 }, () => {
  it('a valid spreadsheet becomes a stored preview with the next dates', async () => {
    const { org, admin, auth } = await catalogOffice()
    const res = await upload(auth, {
      recurring: [FOLHA],
      os: [{ 'Nome*': 'Abertura de empresa', 'Departamento*': 'Fiscal' }],
      documents: [{ 'Tarefa ou OS*': 'Folha', 'Tipo*': 'Pedido ao cliente', 'Documento*': 'Ponto do mês' }],
    })
    expect(res.statusCode).toBe(201)
    const body = view(res.body)
    expect(body).toMatchObject({
      status: 'PREVIEW', canConfirm: true, createdBy: 'Ana Admin', confirmedBy: null, result: null,
      counts: { recurringToCreate: 1, osToCreate: 1, skipped: 0, errors: 0 },
    })
    expect(body.preview.problems).toEqual([])

    const stored = await prisma.templateImport.findUniqueOrThrow({ where: { id: body.id } })
    const input = catalogPayloadSchema.parse(stored.payload).recurring[0]?.input
    if (!input) throw new Error('nothing to create')
    const year = new Date().getUTCFullYear()
    const holidays = await loadHolidaySet(org.id, [year, year + 1])
    expect(body.preview.next[2]).toEqual(nextOccurrences(input, startOfTodayInBRT(new Date()), 20, holidays, new Map()))

    expect(stored).toMatchObject({ organizationId: org.id, createdById: admin.id, fileName: 'tarefas.xlsx', recurringToCreate: 1, osToCreate: 1 })
    expect(stored.fileSha256).toMatch(/^[0-9a-f]{64}$/)
  })

  it('a template of another office is refused', async () => {
    const mine = await catalogOffice()
    const other = await catalogOffice()
    const wb = await catalogTemplate(other.auth)
    fillCatalog(wb, { recurring: [FOLHA] })
    const res = await uploadCatalog(mine.auth, await catalogXlsx(wb))
    expect(res.statusCode).toBe(422)
    expect(JSON.parse(res.body)).toMatchObject({ message: 'Esta planilha é de outro escritório. Baixe o modelo de novo.' })
  })

  it('a renamed sheet is refused, naming the sheet', async () => {
    const { auth } = await catalogOffice()
    const wb = await catalogTemplate(auth)
    const os = wb.getWorksheet('OS')
    if (!os) throw new Error('no OS sheet')
    os.name = 'Ordens'
    const res = await uploadCatalog(auth, await catalogXlsx(wb))
    expect(res.statusCode).toBe(422)
    expect(JSON.parse(res.body)).toMatchObject({ message: 'A planilha não segue o modelo: falta a aba "OS".' })
  })

  it('the service rules reach the preview: an OS with a robot must ask for the competence', async () => {
    const { org, auth } = await catalogOffice()
    const type = await prisma.obligationType.create({ data: { code: `DAS-${org.id}`, name: 'DAS', organizationId: org.id } })
    const res = await upload(auth, {
      os: [{ 'Nome*': 'Apuração', 'Departamento*': 'Fiscal' }],
      documents: [{ 'Tarefa ou OS*': 'Apuração', 'Tipo*': 'Entregue', 'Documento*': 'Guia', 'Tipo do robô': obligationLabel(type, new Set()) }],
    })
    expect(res.statusCode).toBe(201)
    const body = view(res.body)
    expect(body.canConfirm).toBe(false)
    expect(body.counts).toMatchObject({ osToCreate: 0, errors: 1 })
    expect(body.preview.problems).toContainEqual({ sheet: 'OS', rowNumber: 2, column: null, message: 'OS com robô precisa pedir competência', level: 'error' })
    expect(body.preview.rows).toContainEqual({ sheet: 'OS', rowNumber: 2, name: 'Apuração', outcome: 'error' })
  })

  it('an unknown city is an error on its row', async () => {
    const { auth } = await catalogOffice()
    const res = await upload(auth, {
      recurring: [FOLHA],
      local: [{ 'Tarefa*': 'Folha', Cidade: 'Cidade Que Não Existe/SP', 'Dia do vencimento*': '10' }],
    })
    const body = view(res.body)
    expect(body.canConfirm).toBe(false)
    expect(body.preview.problems).toContainEqual({
      sheet: 'Vencimento local', rowNumber: 2, column: 'Cidade', message: 'Cidade não encontrada em SP.', level: 'error',
    })
  })

  it('an inactive robot type is not in the template list and is an error when typed', async () => {
    const { org, auth } = await catalogOffice()
    const type = await prisma.obligationType.create({ data: { code: `OLD-${org.id}`, name: 'Antigo', organizationId: org.id, isActive: false } })
    const label = obligationLabel(type, new Set())
    const wb = await catalogTemplate(auth)
    const listed: string[] = []
    wb.getWorksheet('Listas')?.getColumn(2).eachCell((cell) => listed.push(String(cell.value)))
    expect(listed).not.toContain(label)

    const res = await upload(auth, {
      recurring: [FOLHA],
      documents: [{ 'Tarefa ou OS*': 'Folha', 'Tipo*': 'Entregue', 'Documento*': 'Guia', 'Tipo do robô': label }],
    })
    expect(view(res.body).preview.problems).toContainEqual({
      sheet: 'Documentos', rowNumber: 2, column: 'Tipo do robô', message: 'Tipo do robô não encontrado.', level: 'error',
    })
  })

  it('cities of several states are looked up by name in one query', async () => {
    const { auth } = await catalogOffice()
    // Prisma delegates are proxies: the spy must call the real method itself
    const findMany = prisma.municipality.findMany.bind(prisma.municipality)
    const spy = vi.spyOn(prisma.municipality, 'findMany').mockImplementation((args) => findMany(args))
    const res = await upload(auth, {
      recurring: [FOLHA],
      local: [
        { 'Tarefa*': 'Folha', Cidade: 'Campinas/SP', 'Dia do vencimento*': '10' },
        { 'Tarefa*': 'Folha', Cidade: 'São Paulo/SP', 'Dia do vencimento*': '12' },
        { 'Tarefa*': 'Folha', Cidade: 'Aracaju/SE', 'Dia do vencimento*': '20' },
      ],
    })
    expect(res.statusCode, res.body).toBe(201)
    const body = view(res.body)
    expect(body.preview.problems).toEqual([])
    expect(body.preview.next[2]?.map((o) => o.place)).toEqual(['Campinas/SP', 'São Paulo/SP', 'Aracaju/SE', 'demais locais'])
    const byUf = spy.mock.calls.filter(([args]) => args?.where?.uf !== undefined)
    expect(byUf).toHaveLength(1)
  })
})

describe('GET /template-imports', { timeout: 20_000 }, () => {
  it('another office never sees the import', async () => {
    const mine = await catalogOffice()
    const other = await catalogOffice()
    const created = view((await upload(mine.auth, { recurring: [FOLHA] })).body)
    const res = await app.inject({ method: 'GET', url: `/template-imports/${created.id}`, headers: { authorization: other.auth } })
    expect(res.statusCode).toBe(404)
    const list = await app.inject({ method: 'GET', url: '/template-imports', headers: { authorization: other.auth } })
    expect(JSON.parse(list.body)).toEqual([])
    const own = await app.inject({ method: 'GET', url: '/template-imports', headers: { authorization: mine.auth } })
    expect(JSON.parse(own.body)).toEqual([expect.objectContaining({ id: created.id, status: 'PREVIEW', createdBy: 'Ana Admin' })])
  })

  it('the template needs a department', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const admin = await createTestUser(org.id, { role: 'ORG_ADMIN', email: `solo-${org.id}@x.com` })
    const auth = await getAuthHeader(admin.email, 'Test@1234')
    const res = await app.inject({ method: 'GET', url: '/template-imports/template', headers: { authorization: auth } })
    expect(res.statusCode).toBe(409)
    expect(JSON.parse(res.body)).toMatchObject({ message: 'Cadastre ao menos um departamento antes de importar.' })
  })

  it('only the admin imports', async () => {
    const { org, fiscal } = await catalogOffice()
    const manager = await createTestUser(org.id, { role: 'ORG_MANAGER', email: `ger-${org.id}@x.com`, departmentIds: [fiscal.id] })
    const auth = await getAuthHeader(manager.email, 'Test@1234')
    const res = await app.inject({ method: 'GET', url: '/template-imports/template', headers: { authorization: auth } })
    expect(res.statusCode).toBe(403)
  })
})

describe('previews stored by an older version of the system', { timeout: 20_000 }, () => {
  const STALE = 'Esta prévia foi feita numa versão anterior do sistema. Envie a planilha de novo.'
  const get = (auth: string, id: string) => app.inject({ method: 'GET', url: `/template-imports/${id}`, headers: { authorization: auth } })

  it('a stored preview the screen can no longer read opens with the message instead of a server error', async () => {
    const { auth } = await catalogOffice()
    const created = view((await upload(auth, { recurring: [FOLHA] })).body)
    await prisma.templateImport.update({ where: { id: created.id }, data: { preview: { rows: [{ sheet: 'Recorrentes', outcome: 'talvez' }] } } })

    const res = await get(auth, created.id)
    expect(res.statusCode).toBe(200)
    const body = view(res.body)
    expect(body).toMatchObject({ status: 'PREVIEW', canConfirm: false })
    expect(body.preview).toEqual({ rows: [], next: {}, problems: [{ sheet: null, rowNumber: null, column: null, message: STALE, level: 'error' }] })
  })

  it('a stored payload the current rules reject turns the confirm button off', async () => {
    const { auth } = await catalogOffice()
    const created = view((await upload(auth, { recurring: [FOLHA] })).body)
    const row = await prisma.templateImport.findUniqueOrThrow({ where: { id: created.id } })
    const payload = catalogPayloadSchema.parse(row.payload)
    await prisma.templateImport.update({
      where: { id: created.id },
      data: { payload: toJson({ ...payload, recurring: payload.recurring.map((i) => ({ ...i, input: { ...i.input, periodicity: 'DAILY' } })) }) },
    })

    const body = view((await get(auth, created.id)).body)
    expect(body.canConfirm).toBe(false)
    expect(body.preview.problems).toContainEqual({ sheet: null, rowNumber: null, column: null, message: STALE, level: 'error' })
  })

  it('a payload stored before the office rule keeps its lead: 3 months before is 2 more than the rule', async () => {
    const { auth } = await catalogOffice()
    const created = view((await upload(auth, { recurring: [FOLHA] })).body)
    const row = await prisma.templateImport.findUniqueOrThrow({ where: { id: created.id } })
    const payload = catalogPayloadSchema.parse(row.payload)
    const { extraLeadMonths: _new, ...old } = payload.recurring[0].input
    await prisma.templateImport.update({
      where: { id: created.id },
      data: { payload: toJson({ os: [], recurring: [{ rowNumber: 2, name: 'Folha', input: { ...old, generationMonthOffset: 3, generationDayOfPeriod: 1 } }] }) },
    })
    expect(view((await get(auth, created.id)).body).canConfirm).toBe(true)
    const res = await app.inject({ method: 'POST', url: `/template-imports/${created.id}/confirm`, headers: { authorization: auth } })
    expect(res.statusCode, res.body).toBe(200)
    expect(await prisma.recurringTaskTemplate.findFirstOrThrow({ where: { title: 'Folha' } })).toMatchObject({ extraLeadMonths: 2 })
  })

  it('an imported one whose stored result the screen can no longer read opens without the list of what was created', async () => {
    const { auth } = await catalogOffice()
    const created = view((await upload(auth, { recurring: [FOLHA] })).body)
    await prisma.templateImport.update({ where: { id: created.id }, data: { status: 'IMPORTED', payload: Prisma.DbNull, result: { recurring: 'Folha' } } })

    const res = await get(auth, created.id)
    expect(res.statusCode).toBe(200)
    expect(view(res.body)).toMatchObject({ status: 'IMPORTED', canConfirm: false, result: null })
  })
})

describe('preview = real generation', { timeout: 20_000 }, () => {
  it('the SP due date of the preview is the due date the daily check gives a client in SP', async () => {
    const { org, admin } = await catalogOffice()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(Date.UTC(2026, 11, 21, 12)))

    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(toArrayBuffer(await getCatalogTemplate(org.id)))
    fillCatalog(wb, {
      recurring: [FOLHA],
      // 10/01/2027 is a Sunday: "Adiar" moves it, in the preview and in the generation alike
      local: [{ 'Tarefa*': 'Folha', UF: 'SP', 'Dia do vencimento*': '10', 'Se cair no fim de semana (Manter)': 'Adiar' }],
    })
    const preview = await createPreview(org.id, admin.id, 'folha.xlsx', await catalogXlsx(wb))
    const sp = preview.preview.next[2]?.find((o) => o.place === 'SP')
    if (!sp || sp.noTask) throw new Error('no SP entry')
    expect(sp.dueDate).toBe('2027-01-11')

    const stored = await prisma.templateImport.findUniqueOrThrow({ where: { id: preview.id } })
    const input = catalogPayloadSchema.parse(stored.payload).recurring[0]?.input
    if (!input) throw new Error('nothing to create')
    const template = await createTemplate(org.id, input)
    const client = await createTestClient(org.id, { ibgeCityCode: 3550308 })
    await createTestRecurringAssignment(template.id, org.id, { clientId: client.id, startMonth: new Date('2027-01-01') })
    await runDailyCheck()
    const task = await prisma.task.findFirstOrThrow({ where: { recurringTemplateId: template.id }, orderBy: { dueDate: 'asc' } })
    expect(task.dueDate && day(task.dueDate)).toBe(sp.dueDate)
  })

  it('a target that falls back into last year skips last year\'s office holiday, in the preview and in the generation', async () => {
    const { org, admin } = await catalogOffice()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(Date.UTC(2027, 0, 3, 12)))
    // Due 05/01/2027; 6 days before is 30/12/2026, an office holiday: "Antecipar" moves the target to 29/12
    await prisma.holiday.create({ data: { organizationId: org.id, date: new Date('2026-12-30'), name: 'Recesso' } })

    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(toArrayBuffer(await getCatalogTemplate(org.id)))
    fillCatalog(wb, {
      recurring: [{
        ...FOLHA, 'Dia do vencimento*': '5',
        'Meta interna em dias (0)': '-6', 'Se a meta cair no fim de semana (Manter)': 'Antecipar',
      }],
    })
    const preview = await createPreview(org.id, admin.id, 'folha.xlsx', await catalogXlsx(wb))
    expect(preview.preview.problems).toEqual([])
    const [entry] = preview.preview.next[2] ?? []
    if (!entry || entry.noTask) throw new Error('no next date')
    expect(entry).toMatchObject({ dueDate: '2027-01-05', target: '2026-12-29' })

    const stored = await prisma.templateImport.findUniqueOrThrow({ where: { id: preview.id } })
    const input = catalogPayloadSchema.parse(stored.payload).recurring[0]?.input
    if (!input) throw new Error('nothing to create')
    const template = await createTemplate(org.id, input)
    const client = await createTestClient(org.id)
    await createTestRecurringAssignment(template.id, org.id, { clientId: client.id, startMonth: new Date('2027-01-01') })
    await runDailyCheck()
    const task = await prisma.task.findFirstOrThrow({ where: { recurringTemplateId: template.id }, orderBy: { dueDate: 'asc' } })
    expect(task.targetDate && day(task.targetDate)).toBe('2026-12-29')
  })
})
