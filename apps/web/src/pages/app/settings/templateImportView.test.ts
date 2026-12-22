import { describe, expect, it } from 'vitest'
import type { TemplateImportProblem, TemplateImportView } from '@/types'
import { confirmLabel, nextLine, problemLine, problemsBySheet, statusLabel } from './templateImportView'

const counts = (recurringToCreate: number, osToCreate: number) => ({ recurringToCreate, osToCreate, skipped: 0, errors: 0 })

describe('statusLabel', () => {
  it('names each status in Portuguese', () => {
    expect(statusLabel('PREVIEW')).toBe('Prévia')
    expect(statusLabel('IMPORTED')).toBe('Importada')
    expect(statusLabel('EXPIRED')).toBe('Expirada')
  })
})

describe('confirmLabel', () => {
  it('counts tasks and OS with plural', () => {
    expect(confirmLabel(counts(3, 2))).toBe('Importar 3 tarefas e 2 OS')
  })
  it('uses singular for one task', () => {
    expect(confirmLabel(counts(1, 1))).toBe('Importar 1 tarefa e 1 OS')
  })
  it('leaves out the part that is zero', () => {
    expect(confirmLabel(counts(3, 0))).toBe('Importar 3 tarefas')
    expect(confirmLabel(counts(0, 2))).toBe('Importar 2 OS')
  })
  it('says nothing to import when both are zero', () => {
    expect(confirmLabel(counts(0, 0))).toBe('Nada para importar')
  })
})

describe('nextLine', () => {
  const base = { noTask: false as const, dueDate: '2027-01-15', competence: '2026-12', createdOn: '2026-12-20', target: null, bornLate: false }
  it('shows due date, competence and creation day in Brazilian format', () => {
    expect(nextLine({ ...base, place: null })).toBe('vence 15/01/2027 · competência 12/2026 · criada em 20/12/2026')
  })
  it('puts the place in front', () => {
    expect(nextLine({ ...base, place: 'São Paulo/SP' })).toBe('São Paulo/SP: vence 15/01/2027 · competência 12/2026 · criada em 20/12/2026')
  })
  it('shows a weekly competence as a day', () => {
    expect(nextLine({ ...base, place: null, competence: '2027-01-11' })).toBe('vence 15/01/2027 · competência 11/01/2027 · criada em 20/12/2026')
  })
  it('shows the internal target when there is one', () => {
    expect(nextLine({ ...base, place: null, target: '2027-01-13' })).toBe('vence 15/01/2027 · meta 13/01/2027 · competência 12/2026 · criada em 20/12/2026')
  })
  it('says when the other places get no task', () => {
    expect(nextLine({ place: 'demais locais', noTask: true })).toBe('demais locais: sem tarefa')
  })
})

describe('problems', () => {
  const p = (sheet: TemplateImportProblem['sheet'], rowNumber: number | null, column: string | null, message: string): TemplateImportProblem =>
    ({ sheet, rowNumber, column, message, level: 'error' })

  it('writes sheet, row and column in one line', () => {
    expect(problemLine(p('Recorrentes', 3, 'Cliente vê (Sim)', 'Use Sim ou Não.'))).toBe('Recorrentes · linha 3 · Cliente vê (Sim): Use Sim ou Não.')
    expect(problemLine(p('OS', 5, null, 'Já existe.'))).toBe('OS · linha 5: Já existe.')
    expect(problemLine(p(null, null, null, 'Planilha vazia.'))).toBe('Planilha vazia.')
  })

  it('groups the problems by sheet, every sheet present', () => {
    const view: TemplateImportView = {
      id: 'i1', fileName: 'tarefas.xlsx', status: 'PREVIEW', createdAt: '2026-12-21T10:00:00.000Z', confirmedAt: null,
      createdBy: 'Ana', confirmedBy: null, counts: counts(0, 0), canConfirm: false, result: null,
      preview: { rows: [], next: {}, problems: [p('OS', 2, null, 'a'), p('Recorrentes', 3, null, 'b'), p('OS', 4, null, 'c')] },
    }
    const grouped = problemsBySheet(view)
    expect(grouped.OS.map((x) => x.message)).toEqual(['a', 'c'])
    expect(grouped.Recorrentes.map((x) => x.message)).toEqual(['b'])
    expect(grouped['Vencimento local']).toEqual([])
    expect(grouped.Documentos).toEqual([])
  })
})
