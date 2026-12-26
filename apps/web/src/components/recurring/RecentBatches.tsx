import { useState } from 'react'
import { useRecurringBatch, useRecurringBatches } from '@/hooks/useRecurringBatches'
import { BatchProgress, batchSummary } from './BatchProgress'
import { LoadNotice } from '@/components/ui/load-error'

const moment = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })

// Batches keep running with the screen closed: here is where they are found again.
// runningOnly: just the ones in progress, on top of the screens that start them
export function RecentBatches({ runningOnly = false }: { runningOnly?: boolean }) {
  const batchesQuery = useRecurringBatches()
  const { data = [] } = batchesQuery
  const [open, setOpen] = useState<string | null>(null)
  const detailQuery = useRecurringBatch(open)
  const { data: detail } = detailQuery
  const batches = runningOnly ? data.filter((b) => b.status === 'RUNNING') : data
  if (batchesQuery.isLoadingError) return <LoadNotice queries={[['as gerações em lote', batchesQuery]]} />
  if (batches.length === 0) return null

  return (
    <section aria-labelledby="recent-batches" className="rounded-lg border border-border bg-surface p-4">
      <h2 id="recent-batches" className="text-sm font-semibold text-foreground">{runningOnly ? 'Em andamento' : 'Últimas gerações em lote'}</h2>
      <ul className="mt-2 divide-y divide-border">
        {batches.map((b) => (
          <li key={b.id} className="py-3 first:pt-1 last:pb-0">
            {b.status === 'RUNNING' ? <BatchProgress batch={b} /> : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                  <p className="text-sm text-foreground">{batchSummary(b)}</p>
                  {b.failed + b.moved > 0 && (
                    <button type="button" aria-expanded={open === b.id} onClick={() => setOpen(open === b.id ? null : b.id)} className="text-sm text-accent hover:underline">
                      {open === b.id ? 'Ocultar' : 'Ver'} {b.kind === 'UPDATE' ? 'o que não mudou' : 'falhas'}
                    </button>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">{moment(b.createdAt)}{b.createdBy && `, por ${b.createdBy}`}</p>
                {open === b.id && <LoadNotice queries={[['os detalhes', detailQuery]]} />}
                {open === b.id && detail?.id === b.id && <div className="mt-2"><BatchProgress batch={detail} /></div>}
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
