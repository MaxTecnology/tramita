import ExcelJS from 'exceljs'
import { AppError } from '@/errors/AppError'
import { readImportSheet } from './read-sheet'
import { cellText } from './read-sheet-core'

type Cell = ExcelJS.CellValue

async function workbook(rows: Cell[][], opts: { meta?: Cell[][]; sheetName?: string } = {}): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet(opts.sheetName ?? 'Clientes')
  for (const row of rows) ws.addRow(row)
  if (opts.meta) {
    const meta = wb.addWorksheet('Meta')
    meta.state = 'veryHidden'
    for (const row of opts.meta) meta.addRow(row)
  }
  return Buffer.from(await wb.xlsx.writeBuffer())
}

async function refusal(buffer: Buffer, opts?: { timeoutMs?: number }): Promise<AppError> {
  try {
    await readImportSheet(buffer, opts)
  } catch (err) {
    return err as AppError
  }
  throw new Error('expected a refusal')
}

const READING = /não pôde ser lida/

describe('readImportSheet', () => {
  it('reads headers and text cells, ignoring rows with no value at all', async () => {
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('Clientes')
    ws.addRow([' Código ', 'Nome / Razão social'])
    ws.addRow(['  A1 ', 'ACME'])
    ws.getCell('A3').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFF0000' } } // styled only
    ws.getCell('B4').value = '   '
    const sheet = await readImportSheet(Buffer.from(await wb.xlsx.writeBuffer()))
    expect(sheet.headers).toEqual(['Código', 'Nome / Razão social'])
    expect(sheet.rows).toEqual([{ rowNumber: 2, cells: { Código: 'A1', 'Nome / Razão social': 'ACME' }, invalidColumns: [] }])
  })

  it('keeps big numbers whole: 12345678901234 → "12345678901234"', async () => {
    const sheet = await readImportSheet(await workbook([['Telefone'], [12345678901234]]))
    expect(sheet.rows[0].cells.Telefone).toBe('12345678901234')
  })

  it('pads numeric CNPJ and CEP: 1234567000189 → "01234567000189", 1310100 → "01310100"', async () => {
    const sheet = await readImportSheet(await workbook([['CNPJ / CPF', 'CEP'], [1234567000189, 1310100], [1234567890, 49000000]]))
    expect(sheet.rows[0].cells).toEqual({ 'CNPJ / CPF': '01234567000189', CEP: '01310100' })
    expect(sheet.rows[1].cells['CNPJ / CPF']).toBe('01234567890') // CPF: 11 digits
  })

  it('a CNPJ typed as a number that lost 3+ leading zeros is padded by the Tipo column, not by its length', async () => {
    const sheet = await readImportSheet(await workbook([
      ['Tipo (PF/PJ)', 'CNPJ / CPF'],
      ['PJ', 123000189], // CNPJ 00.000.123/0001-89
      ['pf', 1234567890],
      ['', 1234567000189],
    ]))
    expect(sheet.rows.map((r) => r.cells['CNPJ / CPF'])).toEqual(['00000123000189', '01234567890', '01234567000189'])
  })

  it('marks formula and error cells as invalid columns, never evaluating', async () => {
    const sheet = await readImportSheet(await workbook([
      ['Código', 'Nome / Razão social', 'UF'],
      [{ formula: '1+1', result: 2 }, { error: '#N/A' }, 'SE'],
    ]))
    expect(sheet.rows[0].invalidColumns).toEqual(['Código', 'Nome / Razão social'])
    expect(sheet.rows[0].cells).toEqual({ UF: 'SE' })
  })

  it('turns rich text into plain text', async () => {
    const sheet = await readImportSheet(await workbook([['Nome / Razão social'], [{ richText: [{ text: 'AC' }, { text: 'ME', font: { bold: true } }] }]]))
    expect(sheet.rows[0].cells['Nome / Razão social']).toBe('ACME')
  })

  it('reads the Meta sheet: org, version and department columns', async () => {
    const sheet = await readImportSheet(await workbook([['Código'], ['A1']], {
      meta: [['organizationId', 'org1'], ['version', '1'], ['dept', 'Fiscal: responsável', 'dep1'], ['dept', 'Pessoal: responsável', 'dep2']],
    }))
    expect(sheet.meta).toEqual({
      organizationId: 'org1',
      version: '1',
      departmentColumns: [{ header: 'Fiscal: responsável', departmentId: 'dep1' }, { header: 'Pessoal: responsável', departmentId: 'dep2' }],
    })
  })

  it('meta is null when the Meta sheet is missing', async () => {
    expect((await readImportSheet(await workbook([['Código'], ['A1']]))).meta).toBeNull()
  })

  it('refuses more than 2000 data rows with the pt-BR message', async () => {
    const rows: Cell[][] = [['Código'], ...Array.from({ length: 2001 }, (_, i) => [`C${i}`])]
    const err = await refusal(await workbook(rows))
    expect(err).toBeInstanceOf(AppError)
    expect(err.statusCode).toBe(422)
    expect(err.message).toBe('A planilha tem mais de 2.000 clientes. Divida em arquivos menores.')
  })

  it('accepts exactly 2000 data rows', async () => {
    const rows: Cell[][] = [['Código'], ...Array.from({ length: 2000 }, (_, i) => [`C${i}`])]
    expect((await readImportSheet(await workbook(rows))).rows).toHaveLength(2000)
  })

  it('refuses more than 60 columns', async () => {
    const header = Array.from({ length: 61 }, (_, i) => `Col ${i}`)
    const err = await refusal(await workbook([header, ['x']]))
    expect(err.message).toBe('A planilha tem colunas demais. Use o modelo do Tramita.')
  })

  it('refuses a workbook without the Clientes sheet', async () => {
    const err = await refusal(await workbook([['Código']], { sheetName: 'Planilha1' }))
    expect(err.statusCode).toBe(422)
    expect(err.message).toBe('A planilha não segue o modelo: falta a aba "Clientes".')
  })

  it('a worker timeout becomes 422 with the reading message', async () => {
    const err = await refusal(await workbook([['Código'], ['A1']]), { timeoutMs: 1 })
    expect(err).toBeInstanceOf(AppError)
    expect(err.statusCode).toBe(422)
    expect(err.message).toMatch(READING)
  })

  it('a file that is not a workbook gets the reading message', async () => {
    const err = await refusal(Buffer.from('PK\u0003\u0004 not really a zip'))
    expect(err.statusCode).toBe(422)
  })

  it('a limit error from inside the worker keeps its own message', async () => {
    const rows: Cell[][] = [['Código'], ...Array.from({ length: 2001 }, (_, i) => [`C${i}`])]
    expect((await refusal(await workbook(rows))).message).toMatch(/mais de 2\.000 clientes/)
  })

  it('a boolean cell is an invalid column', async () => {
    const sheet = await readImportSheet(await workbook([['Observações'], [true]]))
    expect(sheet.rows[0].invalidColumns).toEqual(['Observações'])
  })
})

describe('readImportSheet concurrency', () => {
  it('a third read at the same time is refused with 503 (each read is a thread with its own memory); later ones work', async () => {
    const buffer = await workbook([['Código'], ['A1']])
    const results = await Promise.allSettled([readImportSheet(buffer), readImportSheet(buffer), readImportSheet(buffer)])

    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled', 'rejected'])
    const refused = (results[2] as PromiseRejectedResult).reason as AppError
    expect([refused.statusCode, refused.message]).toEqual([503, 'Muitas planilhas sendo lidas agora. Envie de novo em instantes.'])
    expect((await readImportSheet(buffer)).rows).toHaveLength(1)
  })
})

describe('tamanho das células', () => {
  it('a cell over the limit is cut and its column reported; Observações takes 2,000 characters', async () => {
    const sheet = await readImportSheet(await workbook([
      ['Código', 'Logradouro', 'Observações'],
      ['C1', 'x'.repeat(501), 'y'.repeat(2_000)],
      ['C2', 'x'.repeat(500), 'y'.repeat(2_001)],
    ]))
    expect(sheet.rows[0].tooLongColumns).toEqual(['Logradouro'])
    expect(sheet.rows[0].cells.Logradouro).toHaveLength(500)
    expect(sheet.rows[0].cells['Observações']).toHaveLength(2_000)
    expect(sheet.rows[1].tooLongColumns).toEqual(['Observações'])
    expect(sheet.rows[1].cells['Observações']).toHaveLength(2_000)
  })

  it('a header over 500 characters refuses the sheet', async () => {
    const err = await refusal(await workbook([['Código', 'h'.repeat(501)], ['C1', 'x']]))
    expect(err.statusCode).toBe(422)
    expect(err.message).toBe('Um título de coluna passa de 500 caracteres. Use o modelo do Tramita.')
  })
})

describe('cellText', () => {
  it('formats dates as dd/mm/aaaa and keeps hyperlink text', () => {
    expect(cellText(new Date(Date.UTC(2026, 0, 5)))).toBe('05/01/2026')
    expect(cellText({ text: 'ana@x.com', hyperlink: 'mailto:ana@x.com' })).toBe('ana@x.com')
  })

  it('pads only numbers', () => {
    expect(cellText(1310100, 8)).toBe('01310100')
    expect(cellText('1310100', 8)).toBe('1310100')
  })

  it('writes fractional numbers without exponent', () => {
    expect(cellText(0.000001)).toBe('0.000001')
  })
})
