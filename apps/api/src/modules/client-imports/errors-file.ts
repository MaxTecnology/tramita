import ExcelJS from 'exceljs'
import { writeMeta, type MetaColumn } from './template'
import { safeCellText } from './cell-escape'

export { safeCellText }

const TEXT = '@'

export interface ErrorsFileMeta { organizationId: string; departmentColumns: MetaColumn[] }

// The rows that were not imported, as sent, plus what to fix: the office corrects them here and sends
// this same file again (it carries the template's Meta; the extra "Erro" column is ignored)
export async function buildErrorsWorkbook(
  headers: string[],
  rows: { original: Record<string, string>; messages: string[] }[],
  meta: ErrorsFileMeta = { organizationId: '', departmentColumns: [] },
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Clientes', { views: [{ state: 'frozen', ySplit: 1 }] })
  const metaSheet = wb.addWorksheet('Meta')
  metaSheet.state = 'veryHidden'
  writeMeta(metaSheet, meta.organizationId, meta.departmentColumns)
  const columns = [...headers, 'Erro']
  ws.getRow(1).values = columns.map(safeCellText)
  ws.getRow(1).font = { bold: true }
  rows.forEach((row, i) => {
    const values = [...headers.map((h) => row.original[h] ?? ''), row.messages.join('; ')]
    const sheetRow = ws.getRow(i + 2)
    values.forEach((value, c) => {
      const cell = sheetRow.getCell(c + 1)
      cell.numFmt = TEXT
      cell.value = safeCellText(value)
    })
  })
  ws.columns.forEach((column) => { column.width = 22 })
  return Buffer.from(await wb.xlsx.writeBuffer())
}
