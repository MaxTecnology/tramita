import ExcelJS from 'exceljs'
import { describe, it, expect } from 'vitest'
import { AppError } from '@/errors/AppError'
import { readCatalogWorkbook } from './read-catalog'

type Cell = ExcelJS.CellValue

async function workbook(sheets: Record<string, Cell[][]>, meta?: Cell[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  for (const [name, rows] of Object.entries(sheets)) {
    const ws = wb.addWorksheet(name)
    for (const row of rows) ws.addRow(row)
  }
  if (meta) {
    const ws = wb.addWorksheet('Meta')
    ws.state = 'veryHidden'
    for (const row of meta) ws.addRow(row)
  }
  return Buffer.from(await wb.xlsx.writeBuffer())
}

async function refusal(buffer: Buffer): Promise<AppError> {
  try {
    await readCatalogWorkbook(buffer)
  } catch (err) {
    if (err instanceof AppError) return err
    throw err
  }
  throw new Error('expected a refusal')
}

describe('readCatalogWorkbook', () => {
  it('reads the 4 sheets and the Meta, cells as text', async () => {
    const raw = await readCatalogWorkbook(await workbook({
      Recorrentes: [['Nome*', 'Dia do vencimento*'], [' Folha ', 10], [], ['DCTF', 15]],
      OS: [['Nome*'], ['Alteração contratual']],
      'Vencimento local': [['Tarefa*', 'UF'], ['Folha', 'SP']],
      Documentos: [['Tarefa ou OS*', 'Tipo*'], ['Folha', 'Entregue']],
    }, [['organizationId', 'org-1'], ['version', '1']]))

    expect(raw.meta).toEqual({ organizationId: 'org-1', version: '1' })
    expect(raw.sheets.Recorrentes).toEqual({
      headers: ['Nome*', 'Dia do vencimento*'],
      rows: [
        { rowNumber: 2, cells: { 'Nome*': 'Folha', 'Dia do vencimento*': '10' }, invalidColumns: [] },
        { rowNumber: 4, cells: { 'Nome*': 'DCTF', 'Dia do vencimento*': '15' }, invalidColumns: [] },
      ],
    })
    expect(raw.sheets.OS?.rows).toHaveLength(1)
    expect(raw.sheets['Vencimento local']?.rows[0]?.cells).toEqual({ 'Tarefa*': 'Folha', UF: 'SP' })
    expect(raw.sheets.Documentos?.rows[0]?.cells).toEqual({ 'Tarefa ou OS*': 'Folha', 'Tipo*': 'Entregue' })
  })

  it('a missing sheet or Meta comes back as null', async () => {
    const raw = await readCatalogWorkbook(await workbook({ Recorrentes: [['Nome*'], ['Folha']] }))
    expect(raw.meta).toBeNull()
    expect(raw.sheets.Documentos).toBeNull()
    expect(raw.sheets.OS).toBeNull()
  })

  it('a formula is never evaluated: its column is marked invalid', async () => {
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('Recorrentes')
    ws.addRow(['Nome*', 'Dia do vencimento*'])
    ws.addRow(['Folha', { formula: '5+5', result: 10 }])
    const raw = await readCatalogWorkbook(Buffer.from(await wb.xlsx.writeBuffer()))
    expect(raw.sheets.Recorrentes?.rows[0]).toMatchObject({ cells: { 'Nome*': 'Folha' }, invalidColumns: ['Dia do vencimento*'] })
  })

  it('refuses more rows than the sheet limit', async () => {
    const rows: Cell[][] = [['Nome*'], ...Array.from({ length: 501 }, (_, i) => [`Tarefa ${i}`])]
    const err = await refusal(await workbook({ Recorrentes: rows }))
    expect([err.statusCode, err.message]).toEqual([422, 'A aba "Recorrentes" tem mais de 500 linhas.'])
  })

  it('refuses a sheet with too many columns', async () => {
    const err = await refusal(await workbook({ OS: [Array.from({ length: 31 }, (_, i) => `Coluna ${i}`)] }))
    expect([err.statusCode, err.message]).toEqual([422, 'A aba "OS" tem colunas demais. Use o modelo do Tramita.'])
  })

  it('a file that is not a workbook is refused with a message that does not speak of client rows', async () => {
    const err = await refusal(Buffer.from('isto não é uma planilha'))
    expect([err.statusCode, err.message]).toEqual([422, 'A planilha é grande demais ou está corrompida. Envie o modelo do Tramita salvo como .xlsx.'])
  })
})
