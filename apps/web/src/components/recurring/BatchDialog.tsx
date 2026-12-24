import { useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { mensagemDeErro } from '@/lib/utils'
import { formatDateOnlyUTC } from '@/lib/dates'
import { addMonths, currentMonth, monthLabel, monthsToOffer } from '@/lib/recurring'
import { useRecurringBatch, useStartBatch, type BatchRequest } from '@/hooks/useRecurringBatches'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { MonthYearPicker } from '@/components/shared/MonthYearPicker'
import type { BatchPreview, RecurringTaskTemplate } from '@/types'
import { BatchProgress } from './BatchProgress'

interface Props {
  title: string
  // Who and what: a client, a recurrence, or neither for the whole office
  target: Pick<BatchRequest, 'templateIds' | 'clientIds' | 'link'>
  // The recurrences of the target, to offer their real due months
  templates: Pick<RecurringTaskTemplate, 'periodicity' | 'dueMonthAnchor'>[]
  // Already chosen on the screen behind; otherwise this month and the next
  months?: string[]
  // started: a batch was created; false when the person gave up
  onClose: (started: boolean) => void
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString('pt-BR')} ${n === 1 ? one : many}`

// Months → what will happen → confirm → progress → result. The same in the three places that create in bulk.
export function BatchDialog({ title, target, templates, months: initial, onClose }: Props) {
  const next = addMonths(currentMonth(), 1)
  const [offered, setOffered] = useState(() => initial ?? monthsToOffer(templates))
  const [months, setMonths] = useState(() => initial ?? monthsToOffer(templates).filter((m) => m <= next))
  const [another, setAnother] = useState(() => addMonths(offered[offered.length - 1] ?? next, 1))
  const [includeSkipped, setIncludeSkipped] = useState(false)
  const [batchId, setBatchId] = useState<string | null>(null)

  const request: BatchRequest = { ...target, months: [...months].sort(), includeSkipped }
  const canPreview = months.length > 0 || !!target.link
  const { data: preview, error, isFetching } = useQuery<BatchPreview>({
    queryKey: ['recurring-batch-preview', request],
    queryFn: () => api.post('/recurring-templates/batches/preview', request).then((r) => r.data),
    enabled: canPreview && !batchId,
    placeholderData: keepPreviousData,
    // What exists changes with every batch: never from an old answer
    gcTime: 0,
    retry: false,
  })
  const start = useStartBatch(setBatchId)
  const { data: batch } = useRecurringBatch(batchId)

  const toggle = (month: string) => setMonths((m) => (m.includes(month) ? m.filter((x) => x !== month) : [...m, month]))
  function addAnother() {
    setOffered((o) => [...new Set([...o, another])].sort())
    setMonths((m) => [...new Set([...m, another])])
  }

  const shown = canPreview && !error ? preview : undefined
  const nothing = !shown || (shown.toCreate === 0 && shown.toLink === 0)
  const action = shown && shown.toLink > 0
    ? shown.toCreate > 0 ? `Vincular e gerar ${plural(shown.toCreate, 'tarefa', 'tarefas')}` : 'Vincular sem gerar agora'
    : `Gerar ${plural(shown?.toCreate ?? 0, 'tarefa', 'tarefas')}`

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(!!batchId) }}>
      <DialogContent className="flex max-h-[90vh] flex-col sm:max-w-xl" aria-describedby={undefined}>
        <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>

        {batchId ? (
          <>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {batch ? <BatchProgress batch={batch} /> : <p className="text-sm text-muted-foreground">Iniciando...</p>}
            </div>
            <div className="mt-4 flex justify-end border-t border-border pt-4"><Button onClick={() => onClose(true)}>Fechar</Button></div>
          </>
        ) : (
          <>
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium text-foreground">Tarefas que vencem em</legend>
                <div className="flex flex-wrap gap-x-5 gap-y-2">
                  {offered.map((month) => (
                    <label key={month} className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
                      <input type="checkbox" checked={months.includes(month)} onChange={() => toggle(month)} className="h-4 w-4 accent-[var(--color-accent)]" />
                      {monthLabel(month)}
                    </label>
                  ))}
                </div>
                <div role="group" aria-label="Outro mês" className="flex flex-wrap items-center gap-2">
                  <MonthYearPicker value={another} onChange={setAnother} />
                  <Button type="button" size="sm" variant="outline" onClick={addAnother}>Incluir mês</Button>
                </div>
                {target.link && (
                  <p className="text-xs text-muted-foreground">
                    {months.length > 0
                      ? 'Daí em diante o Tramita gera sozinho. Mês já aberto que ficar desmarcado é dispensado, e dá para gerar depois.'
                      : 'Nenhum mês marcado: os clientes ficam vinculados, e a geração automática começa no próximo mês a abrir.'}
                  </p>
                )}
              </fieldset>

              {!canPreview && <p className="text-sm text-muted-foreground">Marque ao menos um mês.</p>}
              {error && <p role="alert" className="rounded-md bg-danger-bg px-3 py-2 text-sm text-danger-text">{mensagemDeErro(error, 'Não foi possível montar a prévia')}</p>}
              {canPreview && !error && !preview && <p className="text-sm text-muted-foreground">Montando a prévia...</p>}
              {shown && (
                <section aria-label="Prévia" aria-busy={isFetching} className="space-y-3">
                  <dl className="divide-y divide-border rounded-md border border-border text-sm">
                    {target.link && <Line label="Vínculos novos" value={shown.toLink} />}
                    <Line label="Tarefas a criar" value={shown.toCreate} strong />
                    {shown.exists > 0 && <Line label="Já existem" value={shown.exists} />}
                    {shown.bornLate > 0 && <Line label="Já nascem vencidas" value={shown.bornLate} tone="text-warning-text" />}
                    {shown.blocked > 0 && <Line label="Não podem receber" value={shown.blocked} tone="text-danger-text" />}
                  </dl>
                  {shown.skipped > 0 && (
                    <label className="flex cursor-pointer items-start gap-2 text-sm text-foreground">
                      <input type="checkbox" checked={includeSkipped} onChange={(e) => setIncludeSkipped(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[var(--color-accent)]" />
                      Gerar também {plural(shown.skipped, 'que foi dispensada ou excluída', 'que foram dispensadas ou excluídas')} antes
                    </label>
                  )}
                  {shown.bornLateItems.length > 0 && (
                    <Details title="Já nascem vencidas" total={shown.bornLate} rows={shown.bornLateItems.map((i) => `${i.templateTitle}, ${i.clientName}: venceu em ${formatDateOnlyUTC(i.dueDate)}`)} />
                  )}
                  {shown.problems.length > 0 && (
                    <Details title="Não podem receber" total={shown.blocked} rows={shown.problems.map((p) => `${p.templateTitle}, ${p.clientName}: ${p.reason}`)} />
                  )}
                </section>
              )}
            </div>
            <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-border pt-4">
              <Button variant="outline" onClick={() => onClose(false)}>Cancelar</Button>
              <Button disabled={nothing || isFetching || start.isPending} onClick={() => start.mutate(request)}>
                {start.isPending ? 'Iniciando...' : nothing ? 'Nada a gerar' : action}
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

function Line({ label, value, strong, tone = 'text-foreground' }: { label: string; value: number; strong?: boolean; tone?: string }) {
  return (
    <div className={`flex items-center justify-between px-3 py-2 ${tone}`}>
      <dt>{label}</dt>
      <dd className={`tabular-nums ${strong ? 'font-semibold' : ''}`}>{value.toLocaleString('pt-BR')}</dd>
    </div>
  )
}

function Details({ title, total, rows }: { title: string; total: number; rows: string[] }) {
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-foreground">{title}: ver quais</summary>
      <ul className="mt-1 max-h-40 space-y-1 overflow-y-auto pl-4 text-muted-foreground">
        {rows.map((r, i) => <li key={i}>{r}</li>)}
        {total > rows.length && <li>e mais {total - rows.length}.</li>}
      </ul>
    </details>
  )
}
