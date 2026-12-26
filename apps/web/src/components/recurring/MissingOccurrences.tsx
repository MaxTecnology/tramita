import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { monthLabel } from '@/lib/recurring'
import { useSkipOccurrences } from '@/hooks/useRecurringBatches'
import { askConfirm } from '@/components/ui/app-dialogs'
import { Button } from '@/components/ui/button'
import type { MissingOccurrence } from '@/types'
import { BatchDialog } from './BatchDialog'
import { LoadNotice } from '@/components/ui/load-error'

interface Group { key: string; templateId: string; title: string; month: string; items: MissingOccurrence[]; clients: string[] }

function groupByTemplateAndMonth(missing: MissingOccurrence[]): Group[] {
  const groups = new Map<string, Group>()
  for (const m of missing) {
    const month = m.dueMonth.slice(0, 7)
    const key = `${m.templateId}|${month}`
    const group = groups.get(key) ?? { key, templateId: m.templateId, title: m.templateTitle, month, items: [], clients: [] }
    group.items.push(m)
    if (!group.clients.includes(m.clientName)) group.clients.push(m.clientName)
    groups.set(key, group)
  }
  return [...groups.values()]
}

const FIRST = 3
const who = (clients: string[]) => (clients.length <= 3 ? clients.join(', ') : `${clients.slice(0, 2).join(', ')} e mais ${clients.length - 2} clientes`)

// Open months the automatic control does not answer for: one line per recurrence and month, to create or to skip
export function MissingOccurrences({ enabled = true, canAct, templateId }: { enabled?: boolean; canAct: boolean; templateId?: string }) {
  const dataQuery = useQuery<MissingOccurrence[]>({
    queryKey: ['recurring-missing'],
    queryFn: () => api.get('/recurring-templates/missing').then((r) => r.data),
    enabled,
  })
  const { data = [] } = dataQuery
  const missing = useMemo(() => (templateId ? data.filter((m) => m.templateId === templateId) : data), [data, templateId])
  const groups = useMemo(() => groupByTemplateAndMonth(missing), [missing])
  const [showAll, setShowAll] = useState(false)
  const [generating, setGenerating] = useState<Group | null>(null)
  const skip = useSkipOccurrences()

  async function dismiss(g: Group) {
    const n = g.items.length
    const ok = await askConfirm({
      title: n === 1 ? 'Dispensar esta geração?' : `Dispensar ${n} gerações?`,
      description: `${g.title}, vencimento em ${monthLabel(g.month)}: ${who(g.clients)}. O Tramita não gera sozinho, e dá para gerar depois.`,
      confirmLabel: 'Dispensar',
    })
    if (ok) skip.mutate({ templateId: g.templateId, items: g.items.map(({ clientId, duePeriod }) => ({ clientId, duePeriod })) })
  }

  return (
    <>
      <LoadNotice queries={[['as tarefas recorrentes que faltam', dataQuery]]} />
      {groups.length > 0 && (
        <section aria-label="Tarefas recorrentes faltando" className="space-y-3 rounded-lg border border-warning-text/30 bg-warning-bg p-4">
          <div>
            <p className="text-sm font-semibold text-warning-text">
              {missing.length === 1 ? 'Falta 1 tarefa recorrente' : `Faltam ${missing.length} tarefas recorrentes`}
            </p>
            <p className="text-xs text-warning-text">Meses já abertos em que a geração automática ainda não respondia por estes clientes. Gere as que faltam ou dispense.</p>
          </div>
          <ul className="divide-y divide-border rounded-md border border-border bg-surface">
            {(showAll ? groups : groups.slice(0, FIRST)).map((g) => (
              <li key={g.key} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-3 py-2">
                <div className="min-w-0">
                  <p className="text-sm text-foreground"><span className="font-medium">{g.title}</span>, vencimento em {monthLabel(g.month)}</p>
                  <p className="text-xs text-muted-foreground">{who(g.clients)}</p>
                </div>
                {canAct && (
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" aria-label={`Dispensar ${g.title} de ${monthLabel(g.month)}`} disabled={skip.isPending} onClick={() => void dismiss(g)}>Dispensar</Button>
                    <Button size="sm" aria-label={`Gerar ${g.title} de ${monthLabel(g.month)}`} onClick={() => setGenerating(g)}>Gerar</Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
          {groups.length > FIRST && (
            <button type="button" aria-expanded={showAll} onClick={() => setShowAll((v) => !v)} className="text-xs font-medium text-warning-text hover:underline">
              {showAll ? 'Mostrar menos' : `Mostrar mais ${groups.length - FIRST}`}
            </button>
          )}
        </section>
      )}
      {/* Outside the list: it stays open to show the result, even when its line is already gone */}
      {generating && (
        <BatchDialog
          title={`Gerar ${generating.title}`}
          target={{ templateIds: [generating.templateId], clientIds: [...new Set(generating.items.map((i) => i.clientId))] }}
          templates={[]}
          months={[generating.month]}
          onClose={() => setGenerating(null)}
        />
      )}
    </>
  )
}
