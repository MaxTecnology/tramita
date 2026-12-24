import { periodLabel } from '@/lib/recurring'
import type { TaskUpdateChoice, TaskUpdateRow } from '@/types'

const CHOICE: Record<TaskUpdateChoice, string> = { ADJUST: 'Ajustar', REPLACE: 'Desconsiderar e gerar outra', KEEP: 'Deixar como está' }

const change = ({ field, before, after }: TaskUpdateRow['changes'][number]) =>
  before === null ? `${field}: incluir ${after}` : after === null ? `${field}: retirar ${before}` : `${field}: ${before} → ${after}`

export function Changes({ row }: { row: TaskUpdateRow }) {
  return (
    <ul className="mt-1 space-y-0.5 text-xs text-foreground">
      {row.changes.map((c, i) => <li key={i} className="break-words">{change(c)}</li>)}
      {row.notes.map((n) => <li key={n} className="text-muted-foreground">{n}</li>)}
    </ul>
  )
}

export const rowName = (row: TaskUpdateRow) => `${row.clientName}${row.duePeriod ? `, vencimento ${periodLabel(row.duePeriod)}` : ''}`

// With history: what happened, what would change, and the choice of each one
// alone: the only task of the dialog, already named and chosen above
export function MovedRows({ rows, general, own, alone, onChoose }: {
  alone: boolean; rows: TaskUpdateRow[]; general: TaskUpdateChoice; own: Record<string, TaskUpdateChoice>; onChoose: (taskId: string, choice: TaskUpdateChoice | null) => void
}) {
  return (
    <ul className="max-h-72 divide-y divide-border overflow-y-auto rounded-md border border-border">
      {rows.map((row) => {
        const choice = own[row.taskId] ?? general
        return (
          <li key={row.taskId} className="space-y-1 px-3 py-2">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                {!alone && <p className="text-sm font-medium text-foreground">{rowName(row)}</p>}
                <p className="text-xs text-muted-foreground">Tem {row.movements.join(', ')}</p>
              </div>
              {!alone && <select
                aria-label={`O que fazer com ${rowName(row)}`}
                value={own[row.taskId] ?? ''}
                onChange={(e) => onChoose(row.taskId, e.target.value === '' ? null : (e.target.value as TaskUpdateChoice))}
                className="h-8 max-w-full rounded-md border border-border bg-surface px-2 text-xs text-foreground"
              >
                <option value="">{`Igual às outras (${CHOICE[general].toLowerCase()})`}</option>
                {(Object.keys(CHOICE) as TaskUpdateChoice[]).map((c) => <option key={c} value={c}>{CHOICE[c]}</option>)}
              </select>}
            </div>
            {choice === 'ADJUST' && <Changes row={row} />}
            {choice === 'ADJUST' && row.changes.length === 0 && <p className="text-xs text-muted-foreground">Nada a ajustar nela.</p>}
            {choice === 'REPLACE' && row.replaceProblem && <p className="text-xs text-danger-text">{row.replaceProblem}</p>}
          </li>
        )
      })}
    </ul>
  )
}

// Nothing happened to them: created again, unless unticked
export function CleanRows({ rows, own, onChoose }: { rows: TaskUpdateRow[]; own: Record<string, TaskUpdateChoice>; onChoose: (taskId: string, choice: TaskUpdateChoice | null) => void }) {
  return (
    <ul className="max-h-56 divide-y divide-border overflow-y-auto rounded-md border border-border">
      {rows.map((row) => (
        <li key={row.taskId} className="px-3 py-2">
          <label className="flex cursor-pointer items-start gap-2 text-sm text-foreground">
            <input type="checkbox" checked={own[row.taskId] !== 'KEEP'} onChange={(e) => onChoose(row.taskId, e.target.checked ? null : 'KEEP')} className="mt-0.5 h-4 w-4 flex-shrink-0 accent-[var(--color-accent)]" />
            <span className="min-w-0 font-medium">{rowName(row)}</span>
          </label>
          <div className="pl-6"><Changes row={row} /></div>
        </li>
      ))}
    </ul>
  )
}
