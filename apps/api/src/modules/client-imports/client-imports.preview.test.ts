import ExcelJS from 'exceljs'
import { app } from '@/test/setup'
import { createTestDepartment, createTestOrg, createTestPlan, createTestUser, generateValidCnpj, getAuthHeader } from '@/test/helpers'
import { prisma } from '@/lib/prisma'
import { toArrayBuffer } from './read-sheet-core'

const PASSWORD = 'Test@1234'

async function office(maxClients = 50) {
  const plan = await createTestPlan({ maxClients })
  const org = await createTestOrg(plan.id)
  const admin = await createTestUser(org.id, { role: 'ORG_ADMIN', name: 'Ana Admin', email: `ana-${org.id}@x.com` })
  await createTestDepartment(org.id, { name: 'Fiscal' })
  return { org, admin, auth: await getAuthHeader(admin.email, PASSWORD) }
}

async function template(auth: string): Promise<ExcelJS.Workbook> {
  const res = await app.inject({ method: 'GET', url: '/clients/import/template', headers: { authorization: auth } })
  expect(res.statusCode).toBe(200)
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(toArrayBuffer(res.rawPayload))
  return wb
}

let seed = 0
function clientRow(adminEmail: string, overrides: Record<string, string> = {}): Record<string, string> {
  const n = ++seed
  return {
    'Código': `C${n}`, 'Nome / Razão social': `Empresa ${n}`, 'Tipo (PF/PJ)': 'PJ', 'CNPJ / CPF': generateValidCnpj(5000 + n),
    CEP: '49000-000', Logradouro: 'Rua A', 'Número': '10', Bairro: 'Centro', Cidade: 'Aracaju', UF: 'SE',
    'Fiscal: responsável': `Ana Admin (${adminEmail})`,
    'Contato do portal: nome': `Contato ${n}`, 'Contato do portal: e-mail': `contato-${n}-${Date.now()}@cliente.com`,
    ...overrides,
  }
}

function fill(wb: ExcelJS.Workbook, rows: Record<string, string>[]) {
  const ws = wb.getWorksheet('Clientes')!
  const columnOf = new Map<string, number>()
  ws.getRow(1).eachCell((cell, col) => columnOf.set(String(cell.value), col))
  rows.forEach((row, i) => {
    for (const [header, value] of Object.entries(row)) {
      const col = columnOf.get(header)
      if (col) ws.getRow(i + 2).getCell(col).value = value
    }
  })
}

async function xlsx(wb: ExcelJS.Workbook): Promise<Buffer> {
  return Buffer.from(await wb.xlsx.writeBuffer())
}

function upload(auth: string, file: Buffer, filename = 'clientes.xlsx') {
  const boundary = `import${Date.now()}`
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\n`
      + 'Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet\r\n\r\n'),
    file,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ])
  return app.inject({
    method: 'POST',
    url: '/clients/import',
    headers: { authorization: auth, 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: body,
  })
}

describe('client import preview', () => {
  it('uploading a filled template stores the preview and answers totals and problems', async () => {
    const { org, admin, auth } = await office()
    const wb = await template(auth)
    fill(wb, [clientRow(admin.email), clientRow(admin.email, { Cidade: 'Aracaj' })])

    const res = await upload(auth, await xlsx(wb))

    expect(res.statusCode).toBe(201)
    const view = res.json()
    expect(view).toMatchObject({
      fileName: 'clientes.xlsx',
      status: 'PREVIEW',
      totals: { total: 2, ready: 1, skipped: 0, error: 1, created: 0 },
      freeSlots: 50,
      canConfirm: true,
      blockReason: null,
      startedAt: null,
      finishedAt: null,
    })
    expect(view.problems).toEqual([
      { rowNumber: 3, column: 'Cidade', message: 'Cidade não encontrada em SE. Parecidas: Aracaju, Arauá', level: 'error' },
    ])
    const stored = await prisma.clientImport.findUniqueOrThrow({ where: { id: view.id }, include: { rows: true } })
    expect(stored).toMatchObject({ organizationId: org.id, createdById: admin.id, totalRows: 2, readyRows: 1, errorRows: 1 })
    expect(stored.rows).toHaveLength(2)
    expect(stored.headers).toContain('Fiscal: responsável')
  })

  it('a template from another office is refused with 422', async () => {
    const other = await office()
    const { auth } = await office()
    const wb = await template(other.auth)
    fill(wb, [clientRow(other.admin.email)])

    const res = await upload(auth, await xlsx(wb))

    expect(res.statusCode).toBe(422)
    expect(res.json().message).toBe('Esta planilha não é o modelo deste escritório. Baixe o modelo de novo em "Baixar modelo".')
  })

  it('reordering columns still works; deleting a required column → 422 naming it', async () => {
    const { admin, auth } = await office()
    const reordered = await template(auth)
    fill(reordered, [clientRow(admin.email)])
    const ws = reordered.getWorksheet('Clientes')!
    // Swap Cidade (13) and UF (14): header and value together
    for (const r of [1, 2]) {
      const row = ws.getRow(r)
      const city = row.getCell(13).value
      row.getCell(13).value = row.getCell(14).value
      row.getCell(14).value = city
    }
    const ok = await upload(auth, await xlsx(reordered))
    expect(ok.statusCode).toBe(201)
    expect(ok.json().totals.ready).toBe(1)

    const missing = await template(auth)
    fill(missing, [clientRow(admin.email)])
    missing.getWorksheet('Clientes')!.spliceColumns(13, 1)
    const refused = await upload(auth, await xlsx(missing))
    expect(refused.statusCode).toBe(422)
    expect(refused.json().message).toBe('A planilha não segue o modelo: falta a coluna "Cidade".')
  })

  it('more ready rows than free slots: canConfirm false with the plan message', async () => {
    const { admin, auth } = await office(1)
    const wb = await template(auth)
    fill(wb, [clientRow(admin.email), clientRow(admin.email)])

    const res = await upload(auth, await xlsx(wb))

    expect(res.statusCode).toBe(201)
    expect(res.json()).toMatchObject({
      freeSlots: 1,
      canConfirm: false,
      blockReason: 'O plano permite mais 1 clientes; a planilha tem 2 prontos. Nada será importado.',
    })
  })

  it('a .pdf renamed to .xlsx is refused by content (422)', async () => {
    const { auth } = await office()
    const res = await upload(auth, Buffer.from('%PDF-1.4 not a sheet'))
    expect(res.statusCode).toBe(422)
    expect(await prisma.clientImport.count()).toBe(0)
  })

  it('a file that is not .xlsx is refused with 422', async () => {
    const { auth } = await office()
    const res = await upload(auth, Buffer.from('%PDF-1.4 a pdf'), 'clientes.pdf')
    expect(res.statusCode).toBe(422)
    expect(res.json().message).toBe('Envie o modelo em .xlsx')
  })

  it('another office cannot read the import (404)', async () => {
    const { admin, auth } = await office()
    const wb = await template(auth)
    fill(wb, [clientRow(admin.email)])
    const { id } = (await upload(auth, await xlsx(wb))).json()
    const other = await office()

    const res = await app.inject({ method: 'GET', url: `/clients/import/${id}`, headers: { authorization: other.auth } })
    expect(res.statusCode).toBe(404)
    expect(res.json().message).toBe('Importação não encontrada')

    const garbage = await app.inject({ method: 'GET', url: '/clients/import/not-an-id', headers: { authorization: auth } })
    expect(garbage.statusCode).toBe(404)

    const mine = await app.inject({ method: 'GET', url: `/clients/import/${id}`, headers: { authorization: auth } })
    expect(mine.statusCode).toBe(200)
    expect(mine.json()).toMatchObject({ id, totals: { ready: 1 } })
  })

  it('the history lists the office imports, newest first, with who sent', async () => {
    const { admin, auth } = await office()
    const wb = await template(auth)
    fill(wb, [clientRow(admin.email)])
    const first = (await upload(auth, await xlsx(wb), 'primeira.xlsx')).json()
    const second = (await upload(auth, await xlsx(wb), 'segunda.xlsx')).json()
    const other = await office()
    const otherWb = await template(other.auth)
    fill(otherWb, [clientRow(other.admin.email)])
    await upload(other.auth, await xlsx(otherWb))

    const res = await app.inject({ method: 'GET', url: '/clients/import', headers: { authorization: auth } })

    expect(res.statusCode).toBe(200)
    const list = res.json()
    expect(list.map((i: { id: string }) => i.id)).toEqual([second.id, first.id])
    expect(list[0]).toMatchObject({ fileName: 'segunda.xlsx', status: 'PREVIEW', createdByName: 'Ana Admin', totals: { total: 1, ready: 1 } })
  })
})
