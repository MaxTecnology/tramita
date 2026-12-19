import ExcelJS from 'exceljs'

// A cell starting with one of these is a formula (or turns into one) when the office opens or edits
// the file: written with a leading apostrophe it stays text
const FORMULA_START = ['=', '+', '-', '@', '\t', '\r']

export function safeCellText(value: string): string {
  return FORMULA_START.some((c) => value.startsWith(c)) ? `'${value}` : value
}

const TEXT = '@'

// The rows that were not imported, as sent, plus what to fix: the office corrects them here and sends
// this file again (Meta is not here, so it goes back through "Baixar modelo" only when columns changed)
export async function buildErrorsWorkbook(
  headers: string[],
  rows: { original: Record<string, string>; messages: string[] }[],
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Clientes', { views: [{ state: 'frozen', ySplit: 1 }] })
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
