import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { AlertTriangle } from 'lucide-react'
import type { RecurringTaskTemplate, FailedGeneration } from '@/types'
import { useRetryFailedGeneration } from '@/hooks/useRetryFailedGeneration'
import { useSkipOccurrences } from '@/hooks/useRecurringBatches'
import { periodLabel } from '@/lib/recurring'
import { BatchDialog } from '@/components/recurring/BatchDialog'
import { MissingOccurrences } from '@/components/recurring/MissingOccurrences'
import { RecentBatches } from '@/components/recurring/RecentBatches'
import { PageHeader, SETTINGS_BACK } from '@/components/ui/page-header'
import { LoadError, LoadNotice } from '@/components/ui/load-error'

const PERIODICITY_LABEL: Record<RecurringTaskTemplate['periodicity'], string> = {
  WEEKLY: 'Semanal', MONTHLY: 'Mensal', QUARTERLY: 'Trimestral', ANNUAL: 'Anual',
}

export default function RecurringGenerationConsole() {
  const [open, setOpen] = useState(false)

  const templatesQuery = useQuery<RecurringTaskTemplate[]>({
    queryKey: ['recurring-templates'],
    queryFn: () => api.get('/recurring-templates').then((r) => r.data),
  })
  const { data: templates = [] } = templatesQuery
  const activeTemplates = templates.filter((t) => t.isActive)

  const failuresQuery = useQuery<FailedGeneration[]>({
    queryKey: ['recurring-failed-generations'],
    queryFn: () => api.get('/recurring-templates/failed-generations').then((r) => r.data),
  })
  const { data: failures = [] } = failuresQuery

  const failuresByTemplate = failures.reduce<Record<string, { title: string; items: FailedGeneration[] }>>((acc, f) => {
    if (!acc[f.templateId]) acc[f.templateId] = { title: f.templateTitle, items: [] }
    acc[f.templateId].items.push(f)
    return acc
  }, {})

  const retryMutation = useRetryFailedGeneration()
  const skip = useSkipOccurrences()

  return (
    <div className="p-4 md:p-6 max-w-3xl space-y-4">
      <PageHeader
        back={SETTINGS_BACK}
        title="Geração manual"
        description="Gere um mês fora do horário automático, para todas as recorrências ativas de uma vez: um mês passado que faltou ou um mês à frente."
      />

      <LoadNotice queries={[['as falhas de geração', failuresQuery]]} />

      {Object.keys(failuresByTemplate).length > 0 && (
        <Card className="border-danger-text bg-danger-bg px-4 py-3 space-y-2">
          <div className="flex items-center gap-2 text-danger-text font-medium text-sm">
            <AlertTriangle size={16} />
            Falhas pendentes
          </div>
          {Object.entries(failuresByTemplate).map(([templateId, { title, items }]) => (
            <div key={templateId} className="text-xs">
              <Link to={`/app/settings/recurring-templates/${templateId}/manage`} className="underline font-medium text-danger-text">{title}</Link>
              <ul className="mt-1 space-y-1 pl-2">
                {items.map((f, i) => (
                  <li key={i} className="flex items-center justify-between text-danger-text">
                    <span>{f.clientName}, vencimento {periodLabel(f.duePeriod)}: {f.errorMessage}</span>
                    <button
                      type="button"
                      onClick={() => skip.mutate({ templateId, items: [{ clientId: f.clientId, duePeriod: f.duePeriod }] })}
                      disabled={skip.isPending}
                      className="underline hover:no-underline flex-shrink-0 ml-2"
                    >
                      Dispensar
                    </button>
                    {f.retryable ? (
                      <button
                        type="button"
                        onClick={() => retryMutation.mutate(f)}
                        disabled={retryMutation.isPending}
                        className="underline hover:no-underline flex-shrink-0 ml-2"
                      >
                        Gerar novamente
                      </button>
                    ) : (
                      <span className="flex-shrink-0 ml-2 text-right italic">
                        Cliente não vinculado: vincule de novo para gerar
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </Card>
      )}

      <MissingOccurrences canAct />

      {templatesQuery.isLoadingError ? <LoadError what="as tarefas recorrentes" query={templatesQuery} /> : templatesQuery.isLoading ? <p className="text-sm text-muted-foreground">Carregando...</p> : <Card className="px-4 py-3 space-y-3">
        <p className="text-sm font-medium text-foreground">
          {activeTemplates.length === 1 ? '1 recorrência ativa' : `${activeTemplates.length} recorrências ativas`}
        </p>
        <ul className="max-h-64 space-y-1 overflow-y-auto">
          {activeTemplates.map((t) => (
            <li key={t.id} className="text-sm bg-neutral-bg rounded px-2 py-1.5">
              {t.title}, {PERIODICITY_LABEL[t.periodicity].toLowerCase()}, {t.department.name}
            </li>
          ))}
          {activeTemplates.length === 0 && <li className="text-xs text-muted-foreground">Nenhuma tarefa recorrente ativa.</li>}
        </ul>
        <Button type="button" onClick={() => setOpen(true)} disabled={activeTemplates.length === 0}>Escolher meses e gerar</Button>
      </Card>}

      <RecentBatches />
      {open && <BatchDialog title="Gerar todas as recorrências" target={{}} templates={activeTemplates} onClose={() => setOpen(false)} />}
    </div>
  )
}
