import ExcelJS from 'exceljs'
import { app } from '@/test/setup'
import { createTestDepartment, createTestOrg, createTestPlan, createTestUser, getAuthHeader } from '@/test/helpers'
import { toArrayBuffer } from '@/modules/client-imports/read-sheet-core'
import type { SheetName } from '@/modules/template-imports/catalog-columns'

// Tasks/OS import tests: an office with an admin and the Fiscal department, its real template filled
// with exceljs and sent through the upload route
const PASSWORD = 'Test@1234'

export async function catalogOffice() {
  const plan = await createTestPlan()
  const org = await createTestOrg(plan.id)
  const admin = await createTestUser(org.id, { role: 'ORG_ADMIN', name: 'Ana Admin', email: `ana-${org.id}@x.com` })
  const fiscal = await createTestDepartment(org.id, { name: 'Fiscal' })
  return { org, admin, fiscal, auth: await getAuthHeader(admin.email, PASSWORD) }
}

export async function catalogTemplate(auth: string): Promise<ExcelJS.Workbook> {
  const res = await app.inject({ method: 'GET', url: '/template-imports/template', headers: { authorization: auth } })
  expect(res.statusCode).toBe(200)
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(toArrayBuffer(res.rawPayload))
  return wb
}

type Rows = Record<string, string>[]

export function fillCatalog(wb: ExcelJS.Workbook, data: { recurring?: Rows; os?: Rows; local?: Rows; documents?: Rows }) {
  const sheets: [SheetName, Rows | undefined][] = [
    ['Recorrentes', data.recurring], ['OS', data.os], ['Vencimento local', data.local], ['Documentos', data.documents],
  ]
  for (const [name, rows] of sheets) {
    const ws = wb.getWorksheet(name)
    if (!ws || !rows) continue
    const columnOf = new Map<string, number>()
    ws.getRow(1).eachCell((cell, col) => columnOf.set(String(cell.value), col))
    rows.forEach((row, i) => {
      for (const [header, value] of Object.entries(row)) {
        const col = columnOf.get(header)
        if (!col) throw new Error(`no column "${header}" in ${name}`)
        ws.getRow(i + 2).getCell(col).value = value
      }
    })
  }
}

export async function catalogXlsx(wb: ExcelJS.Workbook): Promise<Buffer> {
  return Buffer.from(await wb.xlsx.writeBuffer())
}

export function uploadCatalog(auth: string, file: Buffer, filename = 'tarefas.xlsx') {
  const boundary = `catalog${Date.now()}`
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\n`
      + 'Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet\r\n\r\n'),
    file,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ])
  return app.inject({
    method: 'POST',
    url: '/template-imports',
    headers: { authorization: auth, 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: body,
  })
}
