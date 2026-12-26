import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle } from 'lucide-react'
import { api } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/hooks/useAuth'
import { useSkipOccurrences } from '@/hooks/useRecurringBatches'
import { MissingOccurrences } from '@/components/recurring/MissingOccurrences'
import { useRetryFailedGeneration } from '@/hooks/useRetryFailedGeneration'
import type { FailedGeneration } from '@/types'
import { periodLabel } from '@/lib/recurring'
import { LoadNotice } from '@/components/ui/load-error'

const VIEWER_ROLES = ['ORG_ADMIN', 'ORG_MANAGER']


// Tarefa recorrente que não nasceu é uma obrigação do cliente que ninguém vai fazer — fica no topo
// do Dashboard, com o motivo e o atalho pra corrigir, até não haver mais falha pendente.
// Abaixo, o que falta em mês já aberto e que a geração automática não cobre: gerar ou dispensar.
export function FailedGenerationsAlert() {
  const { user } = useAuth()
  const canView = VIEWER_ROLES.includes(user?.role ?? '')
  // Geração e tela de vínculos do template são só de admin (rotas adminOnly) — o gerente vê a falha
  // e pode corrigir o cliente, mas não as ações que dariam 403.
  const isAdmin = user?.role === 'ORG_ADMIN'
  const retry = useRetryFailedGeneration()
  const skip = useSkipOccurrences()

  const allFailuresQuery = useQuery<FailedGeneration[]>({
    queryKey: ['recurring-failed-generations'],
    queryFn: () => api.get('/recurring-templates/failed-generations').then((r) => r.data),
    enabled: canView,
    refetchInterval: 60_000,
  })
  const { data: allFailures = [] } = allFailuresQuery

  // Falha sem como reprocessar (vínculo removido, cliente desativado) não fica presa no topo do
  // Dashboard — o console de geração em Configurações continua mostrando todas.
  const failures = allFailures.filter((f) => f.retryable)
  const [showAll, setShowAll] = useState(false)
  const shown = showAll ? failures : failures.slice(0, 3)

  if (!canView) return null

  return (
    <>
      <LoadNotice queries={[['as falhas de tarefas recorrentes', allFailuresQuery]]} />
      {/* Only the title is announced as an alert; expanding the list must not re-announce it */}
      {failures.length > 0 && (
        <section aria-label="Tarefas recorrentes não geradas" className="rounded-lg border border-danger-text/30 bg-danger-bg p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="alert" className="flex items-center gap-2 text-sm font-semibold text-danger-text">
              <AlertTriangle size={16} aria-hidden />
              {failures.length === 1 ? '1 tarefa recorrente não foi gerada' : `${failures.length} tarefas recorrentes não foram geradas`}
            </p>
            {isAdmin && (
              <Link to="/app/settings/recurring-generation" className="text-xs font-medium text-accent hover:underline">Ver todas em Geração manual</Link>
            )}
          </div>
          <ul className="divide-y divide-danger-text/20 rounded-md border border-danger-text/30 bg-surface">
            {shown.map((f) => (
              <li key={`${f.templateId}-${f.clientId}-${f.duePeriod}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2">
                <div className="min-w-0">
                  <p className="text-sm text-foreground">
                    <span className="font-medium">{f.templateTitle}</span>
                    <span className="text-muted-foreground"> · {f.clientName} · vencimento {periodLabel(f.duePeriod)}</span>
                  </p>
                  <p className="text-xs text-danger-text">{f.errorMessage}</p>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <Link to={`/app/clients?edit=${f.clientId}`} className="text-accent hover:underline">Abrir cliente</Link>
                  {isAdmin && (
                    <Link to={`/app/settings/recurring-templates/${f.templateId}/manage`} className="text-accent hover:underline">Abrir tarefa recorrente</Link>
                  )}
                  {isAdmin && (
                    <Button size="sm" variant="outline" className="h-7 text-xs" disabled={skip.isPending} onClick={() => skip.mutate({ templateId: f.templateId, items: [{ clientId: f.clientId, duePeriod: f.duePeriod }] })}>
                      Dispensar
                    </Button>
                  )}
                  {isAdmin && (
                    <Button size="sm" variant="outline" className="h-7 text-xs" disabled={retry.isPending} onClick={() => retry.mutate(f)}>
                      Gerar novamente
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
          {failures.length > 3 && (
            <button type="button" aria-expanded={showAll} onClick={() => setShowAll((v) => !v)} className="text-xs font-medium text-danger-text hover:underline">
              {showAll ? 'Mostrar menos' : `Mostrar mais ${failures.length - 3}`}
            </button>
          )}
        </section>
      )}
      <MissingOccurrences canAct={isAdmin} />
    </>
  )
}
