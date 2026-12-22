import ExcelJS from 'exceljs'
import { app } from '@/test/setup'
import { addUserToDepartment, createTestDepartment, createTestOrg, createTestPlan, createTestUser, getAuthHeader } from '@/test/helpers'
import { BASE_COLUMNS, CONTACT_COLUMNS, emailFromResponsibleLabel, responsibleLabel } from './template'
import { inspectXlsxZip } from './xlsx-guard'
import { toArrayBuffer } from './read-sheet-core'
import { readImportSheet } from './read-sheet'

const PASSWORD = 'Test@1234'

async function office() {
  const plan = await createTestPlan()
  const org = await createTestOrg(plan.id)
  const admin = await createTestUser(org.id, { role: 'ORG_ADMIN', name: 'Ana Admin', email: `ana-${org.id}@x.com` })
  return { org, admin, auth: await getAuthHeader(admin.email, PASSWORD) }
}

async function download(auth: string) {
  return app.inject({ method: 'GET', url: '/clients/import/template', headers: { authorization: auth } })
}

async function load(body: Buffer) {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(toArrayBuffer(body))
  return wb
}

function columnValues(ws: ExcelJS.Worksheet, col: number): string[] {
  const values: string[] = []
  ws.getColumn(col).eachCell((cell, row) => { if (row > 1) values.push(String(cell.value)) })
  return values
}

describe('GET /clients/import/template', () => {
  it('409 with guidance when no department has someone of the team', async () => {
    const { org, auth } = await office()
    const res = await download(auth) // no department yet
    expect(res.statusCode).toBe(409)
    expect(res.json().message).toBe('Cadastre ao menos um departamento com alguém da equipe antes de baixar o modelo (Configurações › Departamentos e Usuários).')
    await createTestDepartment(org.id, { name: 'Fiscal' }) // the admin can answer for any department
    expect((await download(auth)).statusCode).toBe(200)
  })

  it('Clientes headers in the exact order, one responsible column per department', async () => {
    const { org, auth } = await office()
    await createTestDepartment(org.id, { name: 'Pessoal' })
    await createTestDepartment(org.id, { name: 'Fiscal' })
    const res = await download(auth)
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    expect(res.headers['content-disposition']).toBe('attachment; filename="modelo-importacao-clientes.xlsx"')
    const ws = (await load(res.rawPayload)).getWorksheet('Clientes')!
    const headers = (ws.getRow(1).values as ExcelJS.CellValue[]).slice(1)
    expect(headers).toEqual([...BASE_COLUMNS, 'Fiscal: responsável', 'Pessoal: responsável', ...CONTACT_COLUMNS])
    expect(BASE_COLUMNS).toEqual([
      'Código', 'Nome / Razão social', 'Tipo (PF/PJ)', 'CNPJ / CPF', 'Inscrição estadual', 'CEI', 'CAEPF', 'CEP', 'Logradouro',
      'Número', 'Complemento', 'Bairro', 'Cidade', 'UF', 'Telefone', 'WhatsApp', 'Observações',
    ])
    expect(CONTACT_COLUMNS).toEqual(['Contato do portal: nome', 'Contato do portal: e-mail', 'Contato do portal: telefone'])
  })

  it('Listas holds "Nome (e-mail)" of active admins and of department members only', async () => {
    const { org, auth } = await office()
    const fiscal = await createTestDepartment(org.id, { name: 'Fiscal' })
    const pessoal = await createTestDepartment(org.id, { name: 'Pessoal' })
    const bia = await createTestUser(org.id, { role: 'ORG_MEMBER', name: 'Bia', email: `bia-${org.id}@x.com` })
    await addUserToDepartment(bia.id, fiscal.id)
    const caio = await createTestUser(org.id, { role: 'ORG_MANAGER', name: 'Caio', email: `caio-${org.id}@x.com`, isActive: false })
    await addUserToDepartment(caio.id, fiscal.id)
    const dani = await createTestUser(org.id, { role: 'ORG_MEMBER', name: 'Dani', email: `dani-${org.id}@x.com` })
    await addUserToDepartment(dani.id, pessoal.id)

    const ws = (await load((await download(auth)).rawPayload)).getWorksheet('Listas')!
    expect(ws.state).toBe('hidden')
    expect(columnValues(ws, 1)).toEqual([`Ana Admin (ana-${org.id}@x.com)`, `Bia (bia-${org.id}@x.com)`])
    expect(columnValues(ws, 2)).toEqual([`Ana Admin (ana-${org.id}@x.com)`, `Dani (dani-${org.id}@x.com)`])
  })

  it('Meta carries organizationId, version 1 and the department id of each column', async () => {
    const { org, auth } = await office()
    const fiscal = await createTestDepartment(org.id, { name: 'Fiscal' })
    const ws = (await load((await download(auth)).rawPayload)).getWorksheet('Meta')!
    expect(ws.state).toBe('veryHidden')
    const rows = (ws.getSheetValues() as ExcelJS.CellValue[][]).filter(Boolean).map((r) => r.slice(1))
    expect(rows).toEqual([['organizationId', org.id], ['version', '1'], ['dept', 'Fiscal: responsável', fiscal.id]])
  })

  it('department columns, Tipo and UF have list validation over the whole data range', async () => {
    const { org, auth } = await office()
    await createTestDepartment(org.id, { name: 'Fiscal' })
    const ws = (await load((await download(auth)).rawPayload)).getWorksheet('Clientes')!
    const tipo = ws.getCell('C2').dataValidation
    expect(tipo).toMatchObject({ type: 'list', formulae: ['"PF,PJ"'] })
    expect(ws.getCell('C2001').dataValidation).toMatchObject({ type: 'list' })
    expect(ws.getCell('N2').dataValidation).toMatchObject({ type: 'list' }) // UF
    const dept = ws.getCell(2, BASE_COLUMNS.length + 1).dataValidation
    expect(dept).toMatchObject({ type: 'list', formulae: ['Listas!$A$2:$A$2'] })
  })

  it('ORG_MEMBER gets 403', async () => {
    const { org } = await office()
    const member = await createTestUser(org.id, { role: 'ORG_MEMBER', email: `m-${org.id}@x.com` })
    expect((await download(await getAuthHeader(member.email, PASSWORD))).statusCode).toBe(403)
  })

  it('the generated template passes inspectXlsxZip, empty and filled with 2000 rows', async () => {
    const { org, auth } = await office()
    await createTestDepartment(org.id, { name: 'Fiscal' })
    const body = (await download(auth)).rawPayload
    expect(() => inspectXlsxZip(body)).not.toThrow()
    const wb = await load(body)
    const ws = wb.getWorksheet('Clientes')!
    for (let r = 2; r <= 2001; r++) {
      ws.getRow(r).values = [`C${r}`, `Empresa ${r} Ltda`, 'PJ', '11222333000181', '', '', '', '49000000', 'Rua A', '10', '', 'Centro', 'Aracaju', 'SE']
    }
    const filled = Buffer.from(await wb.xlsx.writeBuffer())
    expect(() => inspectXlsxZip(filled)).not.toThrow()
  })
})

describe('responsible labels', () => {
  it('names that would turn into formulas are written as text, and read back as they are', async () => {
    const { org, auth } = await office()
    const department = await createTestDepartment(org.id, { name: '=1+1 Fiscal' })
    const bia = await createTestUser(org.id, { role: 'ORG_MEMBER', name: '+Bia', email: `bia-${org.id}@x.com` })
    await addUserToDepartment(bia.id, department.id)

    const wb = await load((await download(auth)).rawPayload)
    const headerCell = wb.getWorksheet('Clientes')!.getRow(1).getCell(BASE_COLUMNS.length + 1)
    expect(headerCell.value).toBe("'=1+1 Fiscal: responsável")
    const lists = wb.getWorksheet('Listas')!
    expect(lists.getCell(1, 1).value).toBe("'=1+1 Fiscal")
    expect(columnValues(lists, 1)).toContain(`'+Bia (${bia.email})`)

    const filled = wb.getWorksheet('Clientes')!
    filled.getRow(2).getCell(1).value = 'C1'
    filled.getRow(2).getCell(BASE_COLUMNS.length + 1).value = `'+Bia (${bia.email})`
    const sheet = await readImportSheet(Buffer.from(await wb.xlsx.writeBuffer()))
    expect(sheet.headers).toContain('=1+1 Fiscal: responsável')
    expect(sheet.meta?.departmentColumns).toEqual([{ header: '=1+1 Fiscal: responsável', departmentId: department.id }])
    expect(sheet.rows[0].cells['=1+1 Fiscal: responsável']).toBe(`+Bia (${bia.email})`)
  })

  it('responsibleLabel / emailFromResponsibleLabel round-trip, last parentheses win', () => {
    expect(responsibleLabel('Ana', 'ana@x.com')).toBe('Ana (ana@x.com)')
    expect(emailFromResponsibleLabel('Ana (TI) (Ana@X.com )')).toBe('ana@x.com')
    expect(emailFromResponsibleLabel('Ana sem email')).toBeNull()
  })
})
