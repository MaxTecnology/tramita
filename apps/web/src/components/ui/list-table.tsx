import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { cn } from '@/lib/utils'
import { LoadError, type LoadableQuery } from './load-error'

export interface ListColumn<T> {
  header: string
  // CSS grid track for the desktop table (e.g. 'minmax(0,2fr)')
  width: string
  cell: (row: T) => ReactNode
  // Numbers (amounts) line up on the right, header included
  align?: 'right'
}

// The settings list: a table on wide screens; on phones each row is a card where every column
// after the first shows its header as a label. The actions sit at the end of the row.
export function ListTable<T>({ label, columns, rows, rowKey, actions, actionsWidth = '8rem', empty, loading, query, what = 'a lista', muted, interactive }: {
  label: string
  columns: ListColumn<T>[]
  rows: T[]
  rowKey: (row: T) => string
  actions?: (row: T) => ReactNode
  // Fixed width of the actions column: header and rows must share the same tracks to line up
  actionsWidth?: string
  empty: ReactNode
  loading?: boolean
  // The request behind the rows: when it fails, says so (naming `what`) instead of showing `empty`
  query?: LoadableQuery
  what?: string
  // Rows shown dimmed (e.g. inactive)
  muted?: (row: T) => boolean
  // Rows open something: one cell holds a button stretched over the row (see ROW_OPENER)
  interactive?: boolean
}) {
  const template = [...columns.map((c) => c.width), actions ? actionsWidth : ''].filter(Boolean).join(' ')
  return (
    <div className="rounded-lg border border-border bg-surface">
      {/* Visual header only: rows are list items and, on phones, label each value themselves */}
      <div aria-hidden="true" className="hidden md:grid gap-4 border-b border-border px-4 py-2.5 text-xs font-medium text-muted-foreground" style={{ gridTemplateColumns: template }}>
        {columns.map((c, i) => <span key={i} className={cn(c.align === 'right' && 'text-right')}>{c.header}</span>)}
        {actions && <span aria-hidden />}
      </div>
      {loading ? (
        <div role="status" aria-label={`Carregando ${label.toLowerCase()}`} className="divide-y divide-border">
          {[0, 1, 2].map((i) => (
            <div key={i} className="space-y-2 px-4 py-4">
              <div className="h-3 w-48 rounded bg-neutral-bg motion-safe:animate-pulse" />
              <div className="h-3 w-72 rounded bg-neutral-bg motion-safe:animate-pulse" />
            </div>
          ))}
        </div>
      ) : query?.isLoadingError ? (
        <LoadError what={what} query={query} />
      ) : rows.length === 0 ? (
        <div className="px-4 py-12 text-center">{empty}</div>
      ) : (
        <ul aria-label={label} className="divide-y divide-border">
          {rows.map((row) => (
            <li
              key={rowKey(row)}
              data-list-row
              className={cn(
                'relative grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1.5 px-4 py-3.5 md:items-center md:gap-4 md:[grid-template-columns:var(--cols)]',
                muted?.(row) && 'opacity-60',
                interactive && 'transition-colors hover:bg-neutral-bg/60',
              )}
              style={{ ['--cols' as string]: template }}
            >
              {columns.map((c, i) => (
                <div key={i} className={cn('min-w-0', i > 0 && 'col-start-1 flex items-baseline gap-1.5 md:col-start-auto md:block', c.align === 'right' && 'md:text-right')}>
                  {/* On wide screens the visual header names the column; screen readers still get it here */}
                  {i > 0 && <span className="flex-shrink-0 text-xs text-muted-foreground md:sr-only">{c.header}:</span>}
                  {i > 0 ? <div className="min-w-0 flex-1">{c.cell(row)}</div> : c.cell(row)}
                </div>
              ))}
              {actions && (
                // Above the row opener of an `interactive` list, so its buttons stay clickable
                <div className="relative z-10 col-start-2 row-start-1 flex items-center justify-end gap-1 md:col-start-auto md:row-start-auto">
                  {actions(row)}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

// The button that opens the row's item: its click area covers the whole row of an `interactive` list.
// Anything else clickable in such a row (or with a tooltip) needs `relative z-10` to sit above it.
export const ROW_OPENER = 'text-left font-medium text-foreground after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-accent'

// "Editar" of a row: a named link (the person reads what it does), with the item in its label
export function EditLink({ to, name }: { to: string; name: string }) {
  return (
    <Link
      to={to}
      aria-label={`Editar ${name}`}
      className="rounded-md px-2.5 py-1.5 text-sm text-foreground hover:bg-neutral-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      Editar
    </Link>
  )
}

export function StatusTag({ children }: { children: ReactNode }) {
  return <span className="rounded bg-neutral-bg px-1.5 py-0.5 text-xs text-muted-foreground">{children}</span>
}

// Same look as EditLink, for rows edited in a dialog on the same page
export function EditButton({ onClick, name }: { onClick: () => void; name: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`Editar ${name}`}
      className="rounded-md px-2.5 py-1.5 text-sm text-foreground hover:bg-neutral-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      Editar
    </button>
  )
}

