import type { RecurringBatch, RecurringBatchDetail } from '@/types'
import { periodLabel } from '@/lib/recurring'

const tasks = (n: number) => `${n.toLocaleString('pt-BR')} ${n === 1 ? 'tarefa' : 'tarefas'}`

export function batchSummary(b: RecurringBatch): string {
  if (b.kind === 'UPDATE') {
    return [
      b.updated > 0 && `${tasks(b.updated)} ${b.updated === 1 ? 'ajustada' : 'ajustadas'}`,
      b.created > 0 && `${tasks(b.created)} ${b.created === 1 ? 'gerada de novo' : 'geradas de novo'}`,
      b.exists > 0 && `${b.exists} já ${b.exists === 1 ? 'estava igual' : 'estavam iguais'}`,
      b.moved > 0 && `${b.moved} ${b.moved === 1 ? 'ficou como estava' : 'ficaram como estavam'}`,
      b.failed > 0 && `${b.failed} ${b.failed === 1 ? 'falhou' : 'falharam'}`,
    ].filter(Boolean).join(', ') || 'Nenhuma tarefa mudou'
  }
  if (b.total === 0) return 'Clientes vinculados, nenhuma tarefa para criar agora'
  return [
    `${tasks(b.created)} ${b.created === 1 ? 'criada' : 'criadas'}`,
    b.exists > 0 && `${b.exists} já ${b.exists === 1 ? 'existia' : 'existiam'}`,
    b.failed > 0 && `${b.failed} ${b.failed === 1 ? 'falhou' : 'falharam'}`,
  ].filter(Boolean).join(', ')
}

// How far a batch is, and at the end what could not be created and why
export function BatchProgress({ batch }: { batch: RecurringBatch & Partial<Pick<RecurringBatchDetail, 'failures'>> }) {
  const done = batch.total - batch.pending
  const running = batch.status === 'RUNNING'
  const failures = batch.failures ?? []
  const updating = batch.kind === 'UPDATE'
  const notDone = batch.failed + (batch.moved ?? 0)
  return (
    <div className="space-y-3">
      <p aria-live="polite" className="text-sm font-medium text-foreground tabular-nums">
        {running ? `${updating ? 'Atualizando' : 'Gerando'}: ${done} de ${batch.total}` : batchSummary(batch)}
      </p>
      {running && (
        <>
          <div role="progressbar" aria-label={updating ? 'Tarefas atualizadas' : 'Tarefas geradas'} aria-valuemin={0} aria-valuemax={batch.total} aria-valuenow={done} className="h-2 overflow-hidden rounded-full bg-neutral-bg">
            <div className="h-full rounded-full bg-accent transition-[width] motion-reduce:transition-none" style={{ width: `${batch.total ? Math.round((done / batch.total) * 100) : 0}%` }} />
          </div>
          <p className="text-sm text-muted-foreground">Você pode sair desta tela: {updating ? 'a atualização' : 'a geração'} continua sozinha.</p>
        </>
      )}
      {failures.length > 0 && (
        <div className="space-y-1">
          <p className="text-sm font-medium text-danger-text">{updating ? 'Não foram atualizadas' : 'Não foram geradas'}</p>
          <ul className="max-h-48 divide-y divide-border overflow-y-auto rounded-md border border-border">
            {failures.map((f) => (
              <li key={`${f.templateTitle}-${f.clientName}-${f.duePeriod}`} className="px-3 py-2 text-sm">
                <span className="text-foreground">{f.templateTitle}, {f.clientName}, vencimento {periodLabel(f.duePeriod)}</span>
                <span className="block text-xs text-danger-text">{f.errorMessage}</span>
              </li>
            ))}
          </ul>
          {notDone > failures.length && <p className="text-xs text-muted-foreground">e mais {notDone - failures.length}.</p>}
        </div>
      )}
    </div>
  )
}
