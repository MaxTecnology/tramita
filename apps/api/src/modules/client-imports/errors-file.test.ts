import ExcelJS from 'exceljs'
import { app } from '@/test/setup'
import { prisma } from '@/lib/prisma'
import { clientRow, fill, office, template, upload, xlsx } from '@/test/client-import-helpers'
import { buildErrorsWorkbook, safeCellText } from './errors-file'
import { toArrayBuffer } from './read-sheet-core'

async function load(body: Buffer) {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(toArrayBuffer(body))
  return wb
}

describe('safeCellText', () => {
  it.each(['=1+1', '+5', '-2', '@SUM(A1)', '\tx', '\rx'])('safeCellText escapes %j', (value) => {
    expect(safeCellText(value)).toBe(`'${value}`)
  })

  it('plain text passes untouched', () => {
    expect(safeCellText('ACME Ltda')).toBe('ACME Ltda')
    expect(safeCellText('')).toBe('')
    expect(safeCellText('49000-000')).toBe('49000-000')
  })
})

describe('buildErrorsWorkbook', () => {
  it('writes the headers + Erro and every value as text', async () => {
    const file = await buildErrorsWorkbook(['Código', 'Observações'], [
      { original: { 'Código': '00123', 'Observações': '=HYPERLINK("http://x")' }, messages: ['Preencha Cidade', 'UF inválida'] },
    ])
    const ws = (await load(file)).getWorksheet('Clientes')!
    expect((ws.getRow(1).values as ExcelJS.CellValue[]).slice(1)).toEqual(['Código', 'Observações', 'Erro'])
    expect(ws.getCell('A2').value).toBe('00123')
    expect(ws.getCell('B2').value).toBe('\'=HYPERLINK("http://x")')
    expect(ws.getCell('B2').formula).toBeUndefined()
    expect(ws.getCell('C2').value).toBe('Preencha Cidade; UF inválida')
    expect(ws.getCell('A2').numFmt).toBe('@')
  })
})

describe('GET /clients/import/:id/errors.xlsx', () => {
  function download(auth: string, id: string) {
    return app.inject({ method: 'GET', url: `/clients/import/${id}/errors.xlsx`, headers: { authorization: auth } })
  }

  it('the file has the original headers + Erro, only error rows, every cell a string, no formula', async () => {
    const o = await office()
    const bad = clientRow(o.admin.email, { Cidade: 'Aracaj', 'Observações': '-2 ajustar' })
    const wb = await template(o.auth)
    fill(wb, [clientRow(o.admin.email), bad])
    const preview = await upload(o.auth, await xlsx(wb))
    const { id } = preview.json()

    const res = await download(o.auth, id)

    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    expect(res.headers['content-disposition']).toBe('attachment; filename="linhas-com-erro.xlsx"')
    const ws = (await load(res.rawPayload)).getWorksheet('Clientes')!
    const headers = (ws.getRow(1).values as ExcelJS.CellValue[]).slice(1)
    expect(headers.at(-1)).toBe('Erro')
    expect(headers).toContain('Fiscal: responsável')
    expect(ws.rowCount).toBe(2)
    const cell = (name: string) => ws.getRow(2).getCell(headers.indexOf(name) + 1)
    expect(cell('Código').value).toBe(bad['Código'])
    expect(cell('Observações').value).toBe("'-2 ajustar")
    expect(cell('Erro').value).toBe('Cidade não encontrada em SE. Parecidas: Aracaju, Arauá')
    ws.getRow(2).eachCell((c) => {
      expect(typeof c.value).toBe('string')
      expect(c.formula).toBeUndefined()
    })
  })

  it('the errors file, once fixed, goes back through the upload as is (Meta included, no apostrophes)', async () => {
    const o = await office()
    const bad = clientRow(o.admin.email, { Cidade: 'Aracaj', 'Observações': '-2 ajustar' })
    const wb = await template(o.auth)
    fill(wb, [bad])
    const { id } = (await upload(o.auth, await xlsx(wb))).json()

    const fixed = await load((await download(o.auth, id)).rawPayload)
    const ws = fixed.getWorksheet('Clientes')!
    const headers = (ws.getRow(1).values as ExcelJS.CellValue[]).slice(1)
    ws.getRow(2).getCell(headers.indexOf('Cidade') + 1).value = 'Aracaju'
    const again = await upload(o.auth, await xlsx(fixed))

    expect(again.statusCode).toBe(201)
    expect(again.json().totals).toMatchObject({ ready: 1, error: 0 })
    const row = await prisma.clientImportRow.findFirstOrThrow({ where: { importId: again.json().id } })
    expect(row.original).toMatchObject({ 'Observações': '-2 ajustar', [ 'Fiscal: responsável' ]: bad['Fiscal: responsável'] })
    expect(row.data).toMatchObject({ departments: [expect.objectContaining({ responsibleUserId: o.admin.id })] })
  })

  it('another office gets 404; an import without errors gets 404 with the message', async () => {
    const o = await office()
    const wb = await template(o.auth)
    fill(wb, [clientRow(o.admin.email)])
    const { id } = (await upload(o.auth, await xlsx(wb))).json()

    const clean = await download(o.auth, id)
    expect(clean.statusCode).toBe(404)
    expect(clean.json().message).toBe('Não há linhas com erro nesta importação')

    const other = await office()
    const foreign = await download(other.auth, id)
    expect(foreign.statusCode).toBe(404)
    expect(foreign.json().message).toBe('Importação não encontrada')
  })
})
