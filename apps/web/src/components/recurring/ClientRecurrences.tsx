import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { periodLabel } from '@/lib/recurring'
import { Button } from '@/components/ui/button'
import type { ClientRecurrence } from '@/types'
import { BatchDialog } from './BatchDialog'
import { LoadError } from '@/components/ui/load-error'

const PERIODICITY: Record<ClientRecurrence['periodicity'], string> = { WEEKLY: 'Semanal', MONTHLY: 'Mensal', QUARTERLY: 'Trimestral', ANNUAL: 'Anual' }

function blocked(t: ClientRecurrence): string | null {
  if (!t.served) return `O departamento ${t.department.name} não atende este cliente`
  return t.inPlace ? null : 'O estado ou a cidade do cliente está fora dos locais desta recorrência'
}

// Tab of the client: what is generated for it, and linking several recurrences at once
export function ClientRecurrences({ clientId, clientName, isActive }: { clientId: string; clientName: string; isActive: boolean }) {
  const dataQuery = useQuery<ClientRecurrence[]>({
    queryKey: ['recurring-by-client', clientId],
    queryFn: () => api.get(`/recurring-templates/by-client/${clientId}`).then((r) => r.data),
  })
  const { data, isLoading } = dataQuery
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [open, setOpen] = useState(false)

  if (dataQuery.isLoadingError) return <LoadError what="as tarefas recorrentes" query={dataQuery} className="py-6" />
  if (isLoading || !data) return <p className="py-6 text-center text-sm text-muted-foreground">Carregando...</p>
  if (data.length === 0) return <p className="py-6 text-center text-sm text-muted-foreground">Nenhuma tarefa recorrente ativa. Cadastre em Configurações › Tarefas recorrentes.</p>

  const chosen = data.filter((t) => selected.has(t.id))
  const linking = chosen.some((t) => !t.linked)
  const free = data.filter((t) => !t.linked && !blocked(t))
  const toggle = (id: string) => setSelected((s) => { const next = new Set(s); if (!next.delete(id)) next.add(id); return next })

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">Marque as recorrências e escolha os meses no próximo passo. Vale na hora, sem precisar salvar o cadastro.</p>
        {free.length > 0 && isActive && (
          <button type="button" className="text-sm text-accent hover:underline" onClick={() => setSelected(new Set(free.map((t) => t.id)))}>Marcar as {free.length} não vinculadas</button>
        )}
      </div>
      {!isActive && <p className="rounded-md bg-warning-bg px-3 py-2 text-sm text-warning-text">Cliente desativado não recebe tarefa recorrente. Reative para vincular ou gerar.</p>}
      <ul className="max-h-80 divide-y divide-border overflow-y-auto rounded-md border border-border">
        {data.map((t) => {
          const reason = blocked(t)
          const off = !isActive || !!reason
          return (
            <li key={t.id}>
              <label className={`flex items-center gap-3 px-3 py-2 text-sm ${off ? 'text-muted-foreground' : 'cursor-pointer text-foreground'}`}>
                <input type="checkbox" disabled={off} checked={selected.has(t.id)} onChange={() => toggle(t.id)} className="h-4 w-4 flex-shrink-0 accent-[var(--color-accent)]" />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{t.title}</span>
                  <span className="block text-xs text-muted-foreground">{reason ?? `${PERIODICITY[t.periodicity]}, ${t.department.name}`}</span>
                </span>
                {t.linked && t.startMonth && <span className="flex-shrink-0 rounded bg-success-bg px-1.5 py-0.5 text-xs text-success-text">Vinculada desde {periodLabel(t.startMonth)}</span>}
              </label>
            </li>
          )
        })}
      </ul>
      <Button type="button" disabled={chosen.length === 0} onClick={() => setOpen(true)}>
        {linking || chosen.length === 0 ? 'Vincular e gerar' : 'Gerar meses'}{chosen.length > 0 && ` (${chosen.length})`}
      </Button>
      {open && (
        <BatchDialog
          title={`Tarefas recorrentes de ${clientName}`}
          target={{ clientIds: [clientId], templateIds: chosen.map((t) => t.id), link: linking }}
          templates={chosen}
          onClose={(started) => { setOpen(false); if (started) setSelected(new Set()) }}
        />
      )}
    </div>
  )
}
