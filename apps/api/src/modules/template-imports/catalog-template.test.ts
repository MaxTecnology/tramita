import ExcelJS from 'exceljs'
import { describe, it, expect } from 'vitest'
import { toArrayBuffer } from '@/modules/client-imports/read-sheet-core'
import { buildCatalogTemplate, obligationLabel } from './catalog-template'
import { RC, DC, OC, LC } from './catalog-columns'
import { readCatalogWorkbook } from './read-catalog'

async function load(body: Buffer) {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(toArrayBuffer(body))
  return wb
}

function column(ws: ExcelJS.Worksheet, header: string): number {
  let found = 0
  ws.getRow(1).eachCell((cell, col) => { if (cell.value === header) found = col })
  if (!found) throw new Error(`no column ${header}`)
  return found
}

// Values of the Listas range a list validation points to
function listValues(wb: ExcelJS.Workbook, validation: ExcelJS.DataValidation | undefined): string[] {
  const formula = validation?.formulae?.[0]
  const match = typeof formula === 'string' ? /^Listas!\$([A-Z]+)\$(\d+):\$[A-Z]+\$(\d+)$/.exec(formula) : null
  if (!match) throw new Error(`not a Listas range: ${String(formula)}`)
  const lists = wb.getWorksheet('Listas')
  const values: string[] = []
  for (let row = Number(match[2]); row <= Number(match[3]); row++) values.push(String(lists?.getCell(`${match[1]}${row}`).value))
  return values
}

const ctx = {
  departments: [{ id: 'd1', name: 'Fiscal' }, { id: 'd2', name: '=1+1' }],
  obligations: [
    { id: 'o1', label: 'DAS – Documento de Arrecadação do Simples' },
    { id: 'o2', label: 'DAS – Simples (do escritório)' },
  ],
}

describe('obligationLabel', () => {
  it('is CODE – Name, with "(do escritório)" only when an office type reuses a global code', () => {
    const globals = new Set(['DAS'])
    expect(obligationLabel({ code: 'DAS', name: 'Documento de Arrecadação do Simples', organizationId: null }, globals))
      .toBe('DAS – Documento de Arrecadação do Simples')
    expect(obligationLabel({ code: 'DAS', name: 'Simples', organizationId: 'org' }, globals)).toBe('DAS – Simples (do escritório)')
    expect(obligationLabel({ code: 'ISS', name: 'ISS próprio', organizationId: 'org' }, globals)).toBe('ISS – ISS próprio')
  })
})

describe('buildCatalogTemplate', () => {
  it('has the sheets in order, the lists hidden and the Meta of the office', async () => {
    const wb = await load(await buildCatalogTemplate('org-1', ctx))
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Instruções', 'Recorrentes', 'OS', 'Vencimento local', 'Documentos', 'Listas', 'Meta'])
    expect(wb.getWorksheet('Listas')?.state).toBe('hidden')
    const meta = wb.getWorksheet('Meta')
    expect(meta?.state).toBe('veryHidden')
    const rows = (meta?.getSheetValues() as ExcelJS.CellValue[][]).filter(Boolean).map((r) => r.slice(1))
    expect(rows).toEqual([['organizationId', 'org-1'], ['version', '1']])
  })

  it('each sheet has its headers', async () => {
    const wb = await load(await buildCatalogTemplate('org-1', ctx))
    const headers = (name: string) => (wb.getWorksheet(name)?.getRow(1).values as ExcelJS.CellValue[]).slice(1)
    expect(headers('Recorrentes')).toEqual(Object.values(RC))
    expect(headers('OS')).toEqual(Object.values(OC))
    expect(headers('Vencimento local')).toEqual(Object.values(LC))
    expect(headers('Documentos')).toEqual(Object.values(DC))
  })

  it('department and robot columns offer the office lists, over the whole data range', async () => {
    const wb = await load(await buildCatalogTemplate('org-1', ctx))
    const recurring = wb.getWorksheet('Recorrentes')
    const docs = wb.getWorksheet('Documentos')
    if (!recurring || !docs) throw new Error('missing sheets')
    const dept = column(recurring, RC.department)
    expect(listValues(wb, recurring.getCell(2, dept).dataValidation)).toEqual(['Fiscal', "'=1+1"])
    expect(recurring.getCell(501, dept).dataValidation).toMatchObject({ type: 'list' })
    expect(listValues(wb, docs.getCell(2, column(docs, DC.robot)).dataValidation))
      .toEqual(['DAS – Documento de Arrecadação do Simples', 'DAS – Simples (do escritório)'])
    expect(listValues(wb, recurring.getCell(2, column(recurring, RC.periodicity)).dataValidation))
      .toEqual(['Semanal', 'Mensal', 'Trimestral', 'Anual'])
    expect(listValues(wb, recurring.getCell(2, column(recurring, RC.visibleToClient)).dataValidation)).toEqual(['Sim', 'Não'])
  })

  it('a department named like a formula is written as text, never as a formula', async () => {
    const wb = await load(await buildCatalogTemplate('org-1', ctx))
    const cell = wb.getWorksheet('Listas')?.getCell('A3')
    expect(cell?.type).toBe(ExcelJS.ValueType.String)
    expect(cell?.value).toBe("'=1+1")
  })

  it('the generated template reads back through the upload reader (zip guard included)', async () => {
    const raw = await readCatalogWorkbook(await buildCatalogTemplate('org-1', ctx))
    expect(raw.meta).toEqual({ organizationId: 'org-1', version: '1' })
    expect(raw.sheets.Recorrentes).toEqual({ headers: Object.values(RC), rows: [] })
    expect(raw.sheets.Documentos?.headers).toEqual(Object.values(DC))
  })

  it('without robot types the robot column has no list', async () => {
    const wb = await load(await buildCatalogTemplate('org-1', { ...ctx, obligations: [] }))
    const docs = wb.getWorksheet('Documentos')
    if (!docs) throw new Error('missing sheet')
    expect(docs.getCell(2, column(docs, DC.robot)).dataValidation).toBeUndefined()
  })
})
