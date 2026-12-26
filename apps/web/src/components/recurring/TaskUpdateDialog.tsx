import { useState } from 'react'
import { toast } from 'sonner'
import { mensagemDeErro } from '@/lib/utils'
import { addMonths, monthLabel } from '@/lib/recurring'
import { useRecurringBatch, useStartTaskUpdate, useTaskUpdatePreview, type TaskUpdateTarget } from '@/hooks/useRecurringBatches'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import type { TaskUpdateChoice, TaskUpdatePreview } from '@/types'
import { AnotherMonth } from './AnotherMonth'
import { Details, Line } from './BatchDialog'
import { BatchProgress } from './BatchProgress'
import { Changes, CleanRows, MovedRows, rowName } from './TaskUpdateRows'
import { LoadError } from '@/components/ui/load-error'

interface Props {
  title: string
  target: TaskUpdateTarget
  // Due month chosen on the screen behind (several tasks)
  month?: string
  // started: something was changed; false when the person gave up
  onClose: (started: boolean) => void
}

// The same as the API: what a disregarded task keeps as its reason
const REASON_MIN = 5
const REASON_MAX = 500

const CHOICES: { value: TaskUpdateChoice; label: string; help: string }[] = [
  { value: 'ADJUST', label: 'Ajustar a própria tarefa (recomendado)', help: 'Mantém a conversa e os documentos. O que alguém editou à mão fica como está.' },
  { value: 'REPLACE', label: 'Desconsiderar e gerar outra', help: 'A antiga fica guardada com todo o histórico. Documento já enviado fica na tarefa antiga e será pedido de novo.' },
  { value: 'KEEP', label: 'Deixar como está', help: 'Só as sem movimentação são atualizadas.' },
]

const NOTICE_HELP: Record<TaskUpdatePreview['noticeReach'], string> = {
  ALL: 'Uma mensagem por cliente, com a lista das tarefas e os prazos.',
  WITH_DOCUMENTS: 'Só recebe quem tem documento pendente na tarefa: para avisar todos, o mesmo canal (WhatsApp ou e-mail) precisa estar ligado em Notificações e nesta recorrência.',
  NONE: 'Ninguém receberia: o mesmo canal (WhatsApp ou e-mail) precisa estar ligado em Notificações e nesta recorrência.',
}

// Takes the recurrence, as it is now, to tasks already created: what each one has, what would change, the choice,
// and the result. Several tasks (a batch, with progress) or one (done at once).
export function TaskUpdateDialog({ title, target, month, onClose }: Props) {
  const one = 'taskId' in target
  const [offered, setOffered] = useState(month ? [month] : [])
  const [months, setMonths] = useState(offered)
  const [general, setGeneral] = useState<TaskUpdateChoice>('ADJUST')
  const [own, setOwn] = useState<Record<string, TaskUpdateChoice>>({})
  const [reason, setReason] = useState('')
  const [overwriteText, setOverwriteText] = useState(false)
  const [notifyClients, setNotifyClients] = useState(false)
  const [batchId, setBatchId] = useState<string | null>(null)

  const canPreview = one || months.length > 0
  const { data, error, isFetching, refetch } = useTaskUpdatePreview(target, months, overwriteText, canPreview && !batchId)
  const start = useStartTaskUpdate(target, months, {
    started: (id) => {
      if (id) setBatchId(id)
      else { toast.success('Tarefa atualizada pelo modelo'); onClose(true) }
    },
    changed: () => void refetch(),
  })
  const batchQuery = useRecurringBatch(batchId)
  const { data: batch } = batchQuery

  const preview = canPreview && !error ? data : undefined
  const moved = preview?.rows.filter((r) => r.group === 'MOVED') ?? []
  const clean = preview?.rows.filter((r) => r.group === 'CLEAN') ?? []
  const effect = countEffect(preview, general, own)
  const reasonMissing = effect.replace > 0 && reason.trim().length < REASON_MIN
  const noticeOff = preview?.noticeReach === 'NONE'
  const total = effect.clean + effect.adjust + effect.replace
  const toggle = (m: string) => setMonths((all) => (all.includes(m) ? all.filter((x) => x !== m) : [...all, m].sort()))
  const choose = (taskId: string, choice: TaskUpdateChoice | null) => setOwn(({ [taskId]: _old, ...rest }) => (choice ? { ...rest, [taskId]: choice } : rest))

  function confirm() {
    if (!preview) return
    // Choices made on rows that left the preview (another month) do not go along
    const shown = new Set(preview.rows.map((r) => r.taskId))
    start.mutate({
      planHash: preview.planHash,
      movedAction: general,
      perTask: Object.entries(own).filter(([taskId]) => shown.has(taskId)).map(([taskId, action]) => ({ taskId, action })),
      ...(effect.replace > 0 && { reason: reason.trim() }), overwriteText, notifyClients: notifyClients && !noticeOff && effect.adjust > 0,
    })
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(!!batchId) }}>
      <DialogContent className="flex max-h-[90vh] flex-col sm:max-w-2xl" aria-describedby={undefined}>
        <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
        {batchId ? (
          <>
            <div className="min-h-0 flex-1 overflow-y-auto">{batch ? <BatchProgress batch={batch} /> : batchQuery.isLoadingError ? <LoadError what="o andamento" query={batchQuery} /> : <p className="text-sm text-muted-foreground">Iniciando...</p>}</div>
            <div className="mt-4 flex justify-end border-t border-border pt-4"><Button onClick={() => onClose(true)}>Fechar</Button></div>
          </>
        ) : (
          <>
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
              {!one && (
                <fieldset className="space-y-2">
                  <legend className="text-sm font-medium text-foreground">Tarefas que vencem em</legend>
                  <div className="flex flex-wrap gap-x-5 gap-y-2">
                    {offered.map((m) => (
                      <label key={m} className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
                        <input type="checkbox" checked={months.includes(m)} onChange={() => toggle(m)} className="h-4 w-4 accent-[var(--color-accent)]" />
                        {monthLabel(m)}
                      </label>
                    ))}
                  </div>
                  <AnotherMonth from={addMonths(offered[offered.length - 1], 1)} onAdd={(m) => { setOffered((o) => [...new Set([...o, m])].sort()); setMonths((all) => [...new Set([...all, m])].sort()) }} />
                </fieldset>
              )}
              {!canPreview && <p className="text-sm text-muted-foreground">Marque ao menos um mês.</p>}
              {error && <p role="alert" className="rounded-md bg-danger-bg px-3 py-2 text-sm text-danger-text">{mensagemDeErro(error, 'Não foi possível montar a prévia')}</p>}
              {canPreview && !error && !preview && <p className="text-sm text-muted-foreground">Montando a prévia...</p>}

              {preview && (
                <section aria-label="Prévia" aria-busy={isFetching} className="space-y-4">
                  {one ? <OneSummary preview={preview} /> : <Counts preview={preview} />}

                  {preview.withoutRecord > 0 && (
                    <label className="flex cursor-pointer items-start gap-2 text-sm text-foreground">
                      <input type="checkbox" checked={overwriteText} onChange={(e) => setOverwriteText(e.target.checked)} className="mt-0.5 h-4 w-4 flex-shrink-0 accent-[var(--color-accent)]" />
                      <span>Atualizar também título, instruções e prioridade
                        <span className="block text-xs text-muted-foreground">
                          {preview.withoutRecord === 1 ? 'Uma tarefa é antiga e tem' : `${preview.withoutRecord} tarefas são antigas e têm`} texto diferente do modelo. Não dá para saber se alguém editou. Marcado, vale o texto do modelo.
                        </span>
                      </span>
                    </label>
                  )}

                  {clean.length > 0 && (
                    <div className="space-y-2">
                      <h3 className="text-sm font-medium text-foreground">{one ? 'Sem movimentação: será apagada e gerada de novo' : 'Sem movimentação: apagar e gerar de novo'}</h3>
                      {one ? <Changes row={clean[0]} /> : <CleanRows rows={clean} own={own} onChoose={choose} />}
                      <More total={preview.counts.CLEAN} shown={clean.length} />
                    </div>
                  )}

                  {moved.length > 0 && (
                    <div className="space-y-3">
                      <fieldset className="space-y-2">
                        <legend className="text-sm font-medium text-foreground">{one ? 'Esta tarefa tem movimentação e não será apagada' : 'Com movimentação: nunca são apagadas'}</legend>
                        {CHOICES.filter((c) => !one || c.value !== 'KEEP').map((c) => (
                          <label key={c.value} className="flex cursor-pointer items-start gap-2 text-sm text-foreground">
                            <input type="radio" name="moved-action" checked={general === c.value} onChange={() => setGeneral(c.value)} aria-describedby={`moved-${c.value}`} className="mt-0.5 h-4 w-4 flex-shrink-0 accent-[var(--color-accent)]" />
                            <span>{c.label}<span id={`moved-${c.value}`} className="block text-xs text-muted-foreground">{c.help}</span></span>
                          </label>
                        ))}
                      </fieldset>
                      <MovedRows alone={one} rows={moved} general={general} own={own} onChoose={choose} />
                      <More total={preview.counts.MOVED} shown={moved.length} />
                    </div>
                  )}

                  {effect.replace > 0 && (
                    <div className="space-y-1">
                      <label htmlFor="update-reason" className="text-sm font-medium text-foreground">Motivo para desconsiderar</label>
                      <Textarea id="update-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={REASON_MAX} rows={2} placeholder="Ex.: vencimento corrigido na recorrência" />
                    </div>
                  )}
                  {effect.adjust > 0 && (
                    <label className={`flex items-start gap-2 text-sm text-foreground ${noticeOff ? '' : 'cursor-pointer'}`}>
                      <input type="checkbox" checked={notifyClients && !noticeOff} disabled={noticeOff} onChange={(e) => setNotifyClients(e.target.checked)} className="mt-0.5 h-4 w-4 flex-shrink-0 accent-[var(--color-accent)]" />
                      <span>{one ? 'Avisar o cliente sobre a mudança' : 'Avisar os clientes sobre a mudança'}
                        <span className="block text-xs text-muted-foreground">{NOTICE_HELP[preview.noticeReach]}</span>
                      </span>
                    </label>
                  )}
                  {effect.clean + effect.replace > 0 && !noticeOff && (
                    <p className="text-xs text-muted-foreground">Tarefa gerada de novo é uma tarefa nova: o cliente recebe o aviso normal, se estiver ligado.</p>
                  )}
                  {!one && preview.counts.BLOCKED > 0 && (
                    <Details title="Não dá para atualizar" total={preview.counts.BLOCKED} rows={preview.rows.filter((r) => r.group === 'BLOCKED').map((r) => `${rowName(r)}: ${r.reason}`)} />
                  )}
                </section>
              )}
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-border pt-4">
              {reasonMissing && <p className="mr-auto text-xs text-muted-foreground">Informe o motivo para continuar.</p>}
              <Button variant="outline" onClick={() => onClose(false)}>Cancelar</Button>
              <Button disabled={total === 0 || reasonMissing || isFetching || start.isPending} onClick={confirm}>
                {start.isPending ? 'Atualizando...' : total === 0 ? 'Nada a atualizar' : one ? 'Atualizar tarefa' : `Atualizar ${total.toLocaleString('pt-BR')} ${total === 1 ? 'tarefa' : 'tarefas'}`}
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

// What the choices so far amount to. The rows beyond the listed ones follow the general choice
function countEffect(preview: TaskUpdatePreview | undefined, general: TaskUpdateChoice, own: Record<string, TaskUpdateChoice>) {
  const effect = { clean: 0, adjust: 0, replace: 0 }
  if (!preview) return effect
  const listed = { CLEAN: 0, MOVED: 0, adjustable: 0 }
  for (const row of preview.rows) {
    if (row.group === 'CLEAN') {
      listed.CLEAN++
      if (own[row.taskId] !== 'KEEP') effect.clean++
    } else if (row.group === 'MOVED') {
      listed.MOVED++
      if (row.changes.length > 0) listed.adjustable++
      const choice = own[row.taskId] ?? general
      if (choice === 'REPLACE') effect.replace++
      if (choice === 'ADJUST' && row.changes.length > 0) effect.adjust++
    }
  }
  effect.clean += preview.counts.CLEAN - listed.CLEAN
  if (general === 'ADJUST') effect.adjust += preview.adjustable - listed.adjustable
  if (general === 'REPLACE') effect.replace += preview.counts.MOVED - listed.MOVED
  return effect
}

function Counts({ preview: { counts } }: { preview: TaskUpdatePreview }) {
  if (Object.values(counts).every((n) => n === 0)) return <p className="text-sm text-muted-foreground">Nenhuma tarefa gerada nesses meses.</p>
  return (
    <dl className="divide-y divide-border rounded-md border border-border text-sm">
      {counts.CLEAN > 0 && <Line label="Sem movimentação" value={counts.CLEAN} />}
      {counts.MOVED > 0 && <Line label="Com movimentação" value={counts.MOVED} />}
      {counts.EQUAL > 0 && <Line label="Já iguais ao modelo" value={counts.EQUAL} tone="text-muted-foreground" />}
      {counts.CLOSED > 0 && <Line label="Concluídas ou desconsideradas, não mudam" value={counts.CLOSED} tone="text-muted-foreground" />}
      {counts.BLOCKED > 0 && <Line label="Não dá para atualizar" value={counts.BLOCKED} tone="text-danger-text" />}
    </dl>
  )
}

function OneSummary({ preview }: { preview: TaskUpdatePreview }) {
  const blocked = preview.rows.find((r) => r.group === 'BLOCKED')
  if (blocked) return <p role="alert" className="rounded-md bg-danger-bg px-3 py-2 text-sm text-danger-text">{blocked.reason}</p>
  if (preview.counts.EQUAL > 0) return <p className="text-sm text-muted-foreground">Esta tarefa já está igual ao modelo.</p>
  if (preview.counts.CLOSED > 0) return <p className="text-sm text-muted-foreground">Tarefa concluída ou desconsiderada não muda.</p>
  return null
}

const More = ({ total, shown }: { total: number; shown: number }) =>
  total > shown ? <p className="text-xs text-muted-foreground">e mais {(total - shown).toLocaleString('pt-BR')}, que seguem a mesma regra.</p> : null
