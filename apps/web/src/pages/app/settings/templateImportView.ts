import type {
  TemplateImportCounts, TemplateImportNext, TemplateImportProblem, TemplateImportSheet, TemplateImportStatus, TemplateImportView,
} from '@/types'

export const IMPORT_SHEETS: TemplateImportSheet[] = ['Recorrentes', 'OS', 'Vencimento local', 'Documentos']

const STATUS_LABEL: Record<TemplateImportStatus, string> = { PREVIEW: 'Prévia', IMPORTED: 'Importada', EXPIRED: 'Expirada' }

export const statusLabel = (status: TemplateImportStatus): string => STATUS_LABEL[status]

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

// "Importar 3 tarefas e 2 OS"; the part that is zero is left out
export function confirmLabel(counts: TemplateImportCounts): string {
  const parts = [
    counts.recurringToCreate > 0 ? plural(counts.recurringToCreate, 'tarefa', 'tarefas') : null,
    counts.osToCreate > 0 ? `${counts.osToCreate} OS` : null,
  ].filter((p): p is string => p !== null)
  return parts.length > 0 ? `Importar ${parts.join(' e ')}` : 'Nada para importar'
}

// YYYY-MM-DD → DD/MM/YYYY; YYYY-MM → MM/YYYY
function brDate(iso: string): string {
  const [y, m, d] = iso.split('-')
  return d ? `${d}/${m}/${y}` : `${m}/${y}`
}

export function nextLine(o: TemplateImportNext): string {
  if (o.noTask) return `${o.place}: sem tarefa`
  const target = o.target ? ` · meta ${brDate(o.target)}` : ''
  const line = `vence ${brDate(o.dueDate)}${target} · competência ${brDate(o.competence)} · criada em ${brDate(o.createdOn)}`
  return o.place ? `${o.place}: ${line}` : line
}

export function problemLine(p: TemplateImportProblem): string {
  const where = [p.sheet, p.rowNumber !== null ? `linha ${p.rowNumber}` : null, p.column].filter((x): x is string => !!x)
  return where.length > 0 ? `${where.join(' · ')}: ${p.message}` : p.message
}

// Every sheet is present (possibly empty); problems not tied to a sheet are left to the caller
export function problemsBySheet(view: TemplateImportView): Record<TemplateImportSheet, TemplateImportProblem[]> {
  const grouped: Record<TemplateImportSheet, TemplateImportProblem[]> = { Recorrentes: [], OS: [], 'Vencimento local': [], Documentos: [] }
  for (const p of view.preview.problems) if (p.sheet) grouped[p.sheet].push(p)
  return grouped
}
