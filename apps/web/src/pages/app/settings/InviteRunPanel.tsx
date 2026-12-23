import { Link } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Pause, Play } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { mensagemDeErro } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { askConfirm } from '@/components/ui/app-dialogs'
import type { InviteRunView } from '@/types'
import { contacts, endLabel, isRunOpen, momentLabel, number } from './inviteRunText'

type Action = 'pause' | 'resume' | 'cancel'

function headline(run: InviteRunView): string {
  if (run.status === 'DONE') return 'Envio de convites concluído'
  if (run.status === 'PAUSED') return 'Envio de convites pausado'
  return run.subscriptionStopped ? 'Envio de convites parado' : 'Enviando convites'
}

function nextStep(run: InviteRunView): string | null {
  if (run.status === 'DONE') return null
  if (run.status === 'PAUSED') return `${run.pending === 1 ? 'Falta' : 'Faltam'} ${contacts(run.pending)}. Ninguém recebe até você continuar o envio.`
  if (run.subscriptionStopped) return 'A assinatura está suspensa. O envio continua sozinho quando ela for regularizada.'
  if (run.heldUntil) return `Os últimos convites falharam. Nova tentativa ${momentLabel(run.heldUntil)}. Se continuar, confira Configurações › Notificações.`
  if (run.waitingNextWindow) return `Próximos convites saem ${momentLabel(run.waitingNextWindow)}.`
  return 'Você pode sair desta tela: o envio continua sozinho.'
}

// The batch of invites: how far it is, when it ends, and who could not be reached
export function InviteRunPanel({ run }: { run: InviteRunView }) {
  const qc = useQueryClient()
  const act = useMutation({
    mutationFn: (action: Action) => api.post<InviteRunView>(`/client-users/invites/runs/${run.id}/${action}`).then((r) => r.data),
    onError: (err) => toast.error(mensagemDeErro(err, 'Não foi possível alterar o envio')),
    // Also after an error: a 409 means the run changed meanwhile (it ended, or another person acted)
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['invite-run'] })
      void qc.invalidateQueries({ queryKey: ['client-users'] })
    },
  })

  async function cancel() {
    const ok = await askConfirm({
      title: 'Cancelar o envio de convites?',
      description: `${contacts(run.pending)} ainda sem convite ${run.pending === 1 ? 'não vai' : 'não vão'} receber. Quem já recebeu continua podendo criar a senha.`,
      confirmLabel: 'Cancelar envio', cancelLabel: 'Voltar', danger: true,
    })
    if (ok) act.mutate('cancel')
  }

  // People who no longer needed the invite leave the count: otherwise it would never reach the total
  const total = run.total - run.skipped
  const percent = total > 0 ? Math.round((run.sent / total) * 100) : 0
  const step = nextStep(run)
  const notDelivered = run.failed > 0 ? `${number(run.failed)} ${run.failed === 1 ? 'não entregue' : 'não entregues'}` : null
  const hidden = run.failed - run.failures.length

  return (
    <section aria-labelledby="invite-run" className="mb-3 rounded-lg border border-border bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="invite-run" className="text-sm font-semibold text-foreground">{headline(run)}</h2>
        {isRunOpen(run) && (
          <div className="flex gap-2">
            {run.status === 'RUNNING'
              ? <Button size="sm" variant="outline" className="gap-1.5" disabled={act.isPending} onClick={() => act.mutate('pause')}><Pause size={14} aria-hidden /> Pausar</Button>
              : <Button size="sm" className="gap-1.5" disabled={act.isPending} onClick={() => act.mutate('resume')}><Play size={14} aria-hidden /> Continuar</Button>}
            <Button size="sm" variant="outline" disabled={act.isPending} onClick={() => void cancel()}>Cancelar</Button>
          </div>
        )}
      </div>

      {isRunOpen(run) && (
        <div
          role="progressbar" aria-label="Convites enviados" aria-valuemin={0} aria-valuemax={total} aria-valuenow={run.sent}
          className="mt-3 h-2 overflow-hidden rounded-full bg-neutral-bg"
        >
          <div className="h-full rounded-full bg-accent transition-[width] motion-reduce:transition-none" style={{ width: `${percent}%` }} />
        </div>
      )}
      <p className="mt-2 text-sm tabular-nums text-foreground">
        <span className="font-medium">
          {run.status === 'DONE' ? `${number(run.sent)} ${run.sent === 1 ? 'enviado' : 'enviados'}` : `${number(run.sent)} de ${number(total)} enviados`}
        </span>
        {notDelivered && `, ${notDelivered}`}
        {run.estimatedEnd && `, ${endLabel(run.estimatedEnd)}`}
      </p>
      {step && <p className="mt-1 text-sm text-muted-foreground">{step}</p>}

      {run.failures.length > 0 && (
        <div className="mt-3 border-t border-border pt-3">
          <h3 id="invite-failures" className="text-sm font-medium text-foreground">Não entregues</h3>
          <p className="mt-0.5 text-sm text-muted-foreground">Confira o e-mail e o telefone destes contatos. Depois, clique em Enviar convites para tentar de novo.</p>
          <ul aria-labelledby="invite-failures" className="mt-2 max-h-48 space-y-1 overflow-y-auto">
            {run.failures.map((f) => (
              <li key={f.id} className="flex flex-wrap items-baseline gap-x-2 text-sm">
                <Link to={`/app/settings/client-users/${f.id}/edit`} className="font-medium text-accent hover:underline">{f.name}</Link>
                <span className="break-all text-xs text-muted-foreground">{f.email}</span>
              </li>
            ))}
          </ul>
          {hidden > 0 && <p className="mt-1 text-xs text-muted-foreground">e mais {number(hidden)}</p>}
        </div>
      )}
    </section>
  )
}
