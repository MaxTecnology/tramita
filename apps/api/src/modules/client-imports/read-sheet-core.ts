import ExcelJS from 'exceljs'
import type { RawRow, RawSheet, SheetMeta } from './client-imports.types'
import { inspectXlsxZip, UserFacingSheetError } from './xlsx-guard'
import { unescapeCellText } from './cell-escape'

export const MAX_DATA_ROWS = 2000
export const MAX_COLUMNS = 60
// What is typed is kept (preview, errors file): a cell is cut at its limit and reported, a longer
// header refuses the sheet (department names make headers, so it is generous)
export const MAX_CELL_LENGTH = 500
export const MAX_NOTES_LENGTH = 2000
export const MAX_HEADER_LENGTH = 500
export const cellLimit = (header: string): number => (header === 'Observações' ? MAX_NOTES_LENGTH : MAX_CELL_LENGTH)

const CLIENTS_SHEET = 'Clientes'
const META_SHEET = 'Meta'

type Invalid = { invalid: true }
const INVALID: Invalid = { invalid: true }

function twoDigits(n: number): string {
  return String(n).padStart(2, '0')
}

function numberText(value: number): string {
  if (Number.isSafeInteger(value)) return BigInt(value).toString()
  return value.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 20 })
}

function richText(parts: { text: string }[]): string {
  return parts.map((p) => p.text).join('')
}

// What a cell says, as text. Formulas, errors and booleans are refused (never evaluated): the person
// types the value. `numericPad` gives back the leading zeros Excel drops from a number (CNPJ, CEP).
export function cellText(value: ExcelJS.CellValue, numericPad?: number): string | Invalid {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return unescapeCellText(value.trim())
  if (typeof value === 'number') {
    const text = numberText(value)
    return numericPad ? text.padStart(numericPad, '0') : text
  }
  if (typeof value === 'boolean') return INVALID
  if (value instanceof Date) {
    return `${twoDigits(value.getUTCDate())}/${twoDigits(value.getUTCMonth() + 1)}/${value.getUTCFullYear()}`
  }
  if ('formula' in value || 'sharedFormula' in value || 'error' in value) return INVALID
  if ('richText' in value) return richText(value.richText).trim()
  if ('hyperlink' in value) {
    // Typed as string, but Excel may store a rich text there
    const text: unknown = value.text
    if (typeof text === 'string') return text.trim()
    if (text && typeof text === 'object' && 'richText' in text) return richText((text as { richText: { text: string }[] }).richText).trim()
    return ''
  }
  return INVALID
}

// Excel drops the leading zeros of a document typed as a number: the column says how many digits it
// has; for CNPJ / CPF the Tipo of the row decides (a CNPJ that lost 3+ zeros looks like a CPF by length)
function padFor(header: string, value: ExcelJS.CellValue, cellOf: (header: string) => ExcelJS.CellValue): number | undefined {
  if (typeof value !== 'number') return undefined
  if (header === 'CEP') return 8
  if (header !== 'CNPJ / CPF') return undefined
  const type = cellText(cellOf('Tipo (PF/PJ)'))
  const kind = typeof type === 'string' ? type.toUpperCase() : ''
  if (kind === 'PJ') return 14
  if (kind === 'PF') return 11
  return numberText(value).length > 11 ? 14 : 11
}

function readMeta(sheet: ExcelJS.Worksheet | undefined): SheetMeta | null {
  if (!sheet) return null
  const meta: SheetMeta = { organizationId: '', version: '', departmentColumns: [] }
  sheet.eachRow((row) => {
    const text = (col: number) => {
      const t = cellText(row.getCell(col).value)
      return typeof t === 'string' ? t : ''
    }
    const key = text(1)
    if (key === 'organizationId') meta.organizationId = text(2)
    else if (key === 'version') meta.version = text(2)
    else if (key === 'dept' && text(2) && text(3)) meta.departmentColumns.push({ header: text(2), departmentId: text(3) })
  })
  return meta
}

// exceljs types its input as an ArrayBuffer-like Buffer that Node's Buffer no longer matches; a plain
// ArrayBuffer copy satisfies both the types and the runtime
export function toArrayBuffer(data: Uint8Array): ArrayBuffer {
  return Uint8Array.from(data).buffer
}

// Header row (first occurrence of each name) and the data rows of one sheet, cells as text; rows with
// no value at all are skipped. Used by both spreadsheet imports.
export function readSheetRows(
  sheet: ExcelJS.Worksheet,
  opts: {
    maxRows: number
    tooManyRows: string
    // How many digits a number in this column has; cellOf reads another column of the same row
    padFor?: (header: string, value: ExcelJS.CellValue, cellOf: (header: string) => ExcelJS.CellValue) => number | undefined
    maxCellLength?: (header: string) => number
    maxHeaderLength?: number
  },
): { headers: string[]; rows: RawRow[] } {
  const headerByColumn = new Map<number, string>()
  sheet.getRow(1).eachCell((cell, col) => {
    const text = cellText(cell.value)
    if (typeof text === 'string' && opts.maxHeaderLength !== undefined && text.length > opts.maxHeaderLength) {
      throw new UserFacingSheetError(`Um título de coluna passa de ${opts.maxHeaderLength} caracteres. Use o modelo do Tramita.`)
    }
    if (typeof text === 'string' && text && ![...headerByColumn.values()].includes(text)) headerByColumn.set(col, text)
  })

  const rows: RawRow[] = []
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return
    const cells: Record<string, string> = {}
    const invalidColumns: string[] = []
    const tooLongColumns: string[] = []
    const cellOf = (wanted: string): ExcelJS.CellValue => {
      const col = [...headerByColumn].find(([, h]) => h === wanted)?.[0]
      return col === undefined ? null : row.getCell(col).value
    }
    for (const [col, header] of headerByColumn) {
      const value = row.getCell(col).value
      const text = cellText(value, opts.padFor?.(header, value, cellOf))
      const limit = opts.maxCellLength?.(header)
      if (typeof text !== 'string') invalidColumns.push(header)
      else if (limit !== undefined && text.length > limit) {
        tooLongColumns.push(header)
        cells[header] = text.slice(0, limit)
      } else if (text) cells[header] = text
    }
    if (Object.keys(cells).length === 0 && invalidColumns.length === 0) return
    rows.push({ rowNumber, cells, invalidColumns, ...(tooLongColumns.length > 0 && { tooLongColumns }) })
    if (rows.length > opts.maxRows) throw new UserFacingSheetError(opts.tooManyRows)
  })
  return { headers: [...headerByColumn.values()], rows }
}

export async function parseWorkbook(data: Uint8Array): Promise<RawSheet> {
  const buffer = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  inspectXlsxZip(buffer)

  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(toArrayBuffer(buffer))
  const sheet = wb.getWorksheet(CLIENTS_SHEET)
  if (!sheet) throw new UserFacingSheetError('A planilha não segue o modelo: falta a aba "Clientes".')
  if (sheet.actualColumnCount > MAX_COLUMNS || sheet.columnCount > MAX_COLUMNS) {
    throw new UserFacingSheetError('A planilha tem colunas demais. Use o modelo do Tramita.')
  }

  const { headers, rows } = readSheetRows(sheet, {
    maxRows: MAX_DATA_ROWS,
    tooManyRows: 'A planilha tem mais de 2.000 clientes. Divida em arquivos menores.',
    padFor,
    maxCellLength: cellLimit,
    maxHeaderLength: MAX_HEADER_LENGTH,
  })
  return { meta: readMeta(wb.getWorksheet(META_SHEET)), headers, rows }
}
