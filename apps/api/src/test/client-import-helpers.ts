import ExcelJS from 'exceljs'
import { app } from '@/test/setup'
import { createTestDepartment, createTestOrg, createTestPlan, createTestUser, generateValidCnpj, getAuthHeader } from '@/test/helpers'
import { toArrayBuffer } from '@/modules/client-imports/read-sheet-core'

// Client import tests: an office with an admin and the Fiscal department, its real template filled
// with exceljs and sent through the upload route
const PASSWORD = 'Test@1234'

export async function office(maxClients = 50) {
  const plan = await createTestPlan({ maxClients })
  const org = await createTestOrg(plan.id)
  const admin = await createTestUser(org.id, { role: 'ORG_ADMIN', name: 'Ana Admin', email: `ana-${org.id}@x.com` })
  const fiscal = await createTestDepartment(org.id, { name: 'Fiscal' })
  return { org, admin, fiscal, auth: await getAuthHeader(admin.email, PASSWORD) }
}

export async function template(auth: string): Promise<ExcelJS.Workbook> {
  const res = await app.inject({ method: 'GET', url: '/clients/import/template', headers: { authorization: auth } })
  expect(res.statusCode).toBe(200)
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(toArrayBuffer(res.rawPayload))
  return wb
}

let seed = 0
export function clientRow(adminEmail: string, overrides: Record<string, string> = {}): Record<string, string> {
  const n = ++seed + Math.floor(Date.now() % 100000) * 100
  return {
    'Código': `C${n}`, 'Nome / Razão social': `Empresa ${n}`, 'Tipo (PF/PJ)': 'PJ', 'CNPJ / CPF': generateValidCnpj(5000 + n),
    CEP: '49000-000', Logradouro: 'Rua A', 'Número': '10', Bairro: 'Centro', Cidade: 'Aracaju', UF: 'SE',
    'Fiscal: responsável': `Ana Admin (${adminEmail})`,
    'Contato do portal: nome': `Contato ${n}`, 'Contato do portal: e-mail': `contato-${n}-${Date.now()}@cliente.com`,
    ...overrides,
  }
}

export function fill(wb: ExcelJS.Workbook, rows: Record<string, string>[]) {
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

export async function xlsx(wb: ExcelJS.Workbook): Promise<Buffer> {
  return Buffer.from(await wb.xlsx.writeBuffer())
}

export function upload(auth: string, file: Buffer, filename = 'clientes.xlsx') {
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
