import ExcelJS from 'exceljs'
import { inspectXlsxZip, UserFacingSheetError } from '@/modules/client-imports/xlsx-guard'
import { cellText, readSheetRows, toArrayBuffer } from '@/modules/client-imports/read-sheet-core'
import { DATA_SHEETS, MAX_CATALOG_COLUMNS, SHEETS, SHEET_ROW_LIMITS, type SheetName } from './catalog-columns'
import type { CatalogMeta, RawCatalog, RawCatalogSheet } from './template-imports.types'

const CATALOG_TOO_BIG = 'A planilha é grande demais ou está corrompida. Envie o modelo do Tramita salvo como .xlsx.'

// Hidden "Meta" sheet: key in column A, value in column B
export function readCatalogMeta(workbook: ExcelJS.Workbook): CatalogMeta | null {
  const sheet = workbook.getWorksheet(SHEETS.meta)
  if (!sheet) return null
  const meta: CatalogMeta = { organizationId: '', version: '' }
  sheet.eachRow((row) => {
    const text = (col: number) => {
      const t = cellText(row.getCell(col).value)
      return typeof t === 'string' ? t : ''
    }
    const key = text(1)
    if (key === 'organizationId') meta.organizationId = text(2)
    else if (key === 'version') meta.version = text(2)
  })
  return meta.organizationId ? meta : null
}

function readSheet(workbook: ExcelJS.Workbook, name: SheetName): RawCatalogSheet | null {
  const sheet = workbook.getWorksheet(name)
  if (!sheet) return null
  if (sheet.actualColumnCount > MAX_CATALOG_COLUMNS || sheet.columnCount > MAX_CATALOG_COLUMNS) {
    throw new UserFacingSheetError(`A aba "${name}" tem colunas demais. Use o modelo do Tramita.`)
  }
  const limit = SHEET_ROW_LIMITS[name]
  return readSheetRows(sheet, {
    maxRows: limit,
    tooManyRows: `A aba "${name}" tem mais de ${limit.toLocaleString('pt-BR')} linhas.`,
  })
}

// Reads the 4 data sheets and the Meta of an uploaded workbook (runs inside the isolated worker)
export async function parseCatalogWorkbook(data: Uint8Array): Promise<RawCatalog> {
  const buffer = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  inspectXlsxZip(buffer, CATALOG_TOO_BIG)
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(toArrayBuffer(buffer))
  const sheets = Object.fromEntries(DATA_SHEETS.map((name) => [name, readSheet(workbook, name)]))
  return {
    meta: readCatalogMeta(workbook),
    sheets: {
      Recorrentes: sheets.Recorrentes ?? null,
      OS: sheets.OS ?? null,
      'Vencimento local': sheets['Vencimento local'] ?? null,
      Documentos: sheets.Documentos ?? null,
    },
  }
}
