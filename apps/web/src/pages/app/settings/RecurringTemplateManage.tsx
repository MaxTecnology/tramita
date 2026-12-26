import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ArrowLeft, Trash2, History, AlertTriangle } from 'lucide-react'
import { toast } from 'sonner'
import { MonthYearPicker } from '@/components/shared/MonthYearPicker'
import { addMonths, currentMonth, isDueMonth, periodLabel } from '@/lib/recurring'
import { formatCompetence } from '@/lib/dates'
import { useSkipOccurrences } from '@/hooks/useRecurringBatches'
import { BatchDialog } from '@/components/recurring/BatchDialog'
import { ClientPicker } from '@/components/recurring/ClientPicker'
import { MissingOccurrences } from '@/components/recurring/MissingOccurrences'
import { RecentBatches } from '@/components/recurring/RecentBatches'
import { TaskUpdateDialog } from '@/components/recurring/TaskUpdateDialog'
import type {
  RecurringTaskTemplate,
  RecurringTaskAssignment,
  RecurringGenerationLog,
  Client,
  BulkGenerationResult,
  FailedGeneration,
} from '@/types'
import { LoadError, LoadNotice } from '@/components/ui/load-error'

function monthValueToISO(monthValue: string): string {
  return new Date(`${monthValue}-01T00:00:00.000Z`).toISOString()
}

// Next month the template is due, as the automatic generation sees it
function nextDueMonth(template: RecurringTaskTemplate): string {
  let month = addMonths(currentMonth(), template.periodicity === 'WEEKLY' ? 0 : 1)
  while (!isDueMonth(template, month)) month = addMonths(month, 1)
  return month
}

// Answer of the chosen month for a client. A month of weeks shows what needs attention first
function logOfMonth(logs: RecurringGenerationLog[], clientId: string, month: string) {
  const ofMonth = logs.filter((l) => l.clientId === clientId && (l.dueMonth ?? l.duePeriod) === month)
  return ofMonth.find((l) => l.status === 'FAILED') ?? ofMonth.find((l) => l.status === 'SUCCESS') ?? ofMonth[0]
}

const LOG_TAG: Record<RecurringGenerationLog['status'], { label: string; className: string }> = {
  SUCCESS: { label: 'Gerado', className: 'bg-success-bg text-success-text' },
  FAILED: { label: 'Falhou', className: 'bg-danger-bg text-danger-text' },
  SKIPPED: { label: 'Dispensado', className: 'bg-neutral-bg text-muted-foreground border border-border' },
}

type Located = { estado?: string | null; cidade?: string | null; ibgeCityCode?: number | null }

// With "only listed places", a client whose state/city has no rule gets no task (the generation fails)
function isInListedPlaces(template: RecurringTaskTemplate, client: Located): boolean {
  if (!template.onlyListedLocations || template.dueScope === 'FEDERAL') return true
  return template.dueRules.some((r) => (template.dueScope === 'STATE' ? r.uf === client.estado : r.ibgeCityCode === client.ibgeCityCode))
}

const WEEKDAY_SHORT: Record<number, string> = { 1: 'Segunda', 2: 'Terça', 3: 'Quarta', 4: 'Quinta', 5: 'Sexta', 6: 'Sábado', 7: 'Domingo' }

// The due day this client gets: the rule of its state/city, or the template default. Null for a
// federal template, and for a client outside "only listed places" (no task at all).
function dueDayLabel(template: RecurringTaskTemplate, client: Located): string | null {
  if (template.dueScope === 'FEDERAL') return null
  const rule = template.dueRules.find((r) => (template.dueScope === 'STATE' ? r.uf === client.estado : r.ibgeCityCode === client.ibgeCityCode))
  const day = (d: number) => (template.periodicity === 'WEEKLY' ? WEEKDAY_SHORT[d] ?? `Dia ${d}` : `Dia ${d}`)
  if (rule) return `${day(rule.dueDayOfPeriod)} (exceção ${template.dueScope === 'STATE' ? rule.uf : client.cidade ?? ''})`
  return template.onlyListedLocations ? null : `${day(template.dueDayOfPeriod)} (padrão)`
}

function placeLabel(client: Located): string {
  return client.cidade && client.estado ? `${client.cidade} (${client.estado})` : 'Sem estado/cidade'
}

export default function RecurringTemplateManage() {
  const { id } = useParams<{ id: string }>()
  const qc = useQueryClient()
  const [search, setSearch] = useState('')
  const [dueMonth, setDueMonth] = useState(currentMonth())
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [toLink, setToLink] = useState<Set<string>>(new Set())
  const [dialog, setDialog] = useState<'link' | 'generate' | 'update' | null>(null)

  const templateQuery = useQuery<RecurringTaskTemplate>({
    queryKey: ['recurring-template', id],
    queryFn: () => api.get(`/recurring-templates/${id}`).then((r) => r.data),
  })
  const { data: template, isLoading: loadingTemplate } = templateQuery

  // Default do seletor = próximo ciclo normal do template (o que o cron geraria), não o mês
  // atual cru — só na primeira carga, nunca reseta a escolha do operador em refetches seguintes.
  const defaultMonthSetRef = useRef(false)
  useEffect(() => {
    if (template && !defaultMonthSetRef.current) {
      setDueMonth(nextDueMonth(template))
      defaultMonthSetRef.current = true
    }
  }, [template])

  const assignmentsQuery = useQuery<RecurringTaskAssignment[]>({
    queryKey: ['recurring-assignments', id, search],
    queryFn: () => api.get(`/recurring-templates/${id}/assignments`, { params: search ? { q: search } : {} }).then((r) => r.data),
    enabled: !!id,
  })
  const { data: assignments = [] } = assignmentsQuery

  // Lista completa (sem filtro de busca) usada pelo retryMutation pra resolver assignmentIds
  // da falha clicada no banner — independe do que está digitado na busca da lista de checkboxes.
  const allAssignmentsQuery = useQuery<RecurringTaskAssignment[]>({
    queryKey: ['recurring-assignments-all', id],
    queryFn: () => api.get(`/recurring-templates/${id}/assignments`).then((r) => r.data),
    enabled: !!id,
  })
  const { data: allAssignments = [] } = allAssignmentsQuery

  const logsQuery = useQuery<RecurringGenerationLog[]>({
    queryKey: ['recurring-generation-log', id],
    queryFn: () => api.get(`/recurring-templates/${id}/generation-log`).then((r) => r.data),
    enabled: !!id,
  })
  const { data: logs = [] } = logsQuery

  const clientsQuery = useQuery<Client[]>({
    queryKey: ['clients'],
    queryFn: () => api.get('/clients').then((r) => r.data),
  })
  const { data: clients = [] } = clientsQuery

  const allFailuresQuery = useQuery<FailedGeneration[]>({
    queryKey: ['recurring-failed-generations'],
    queryFn: () => api.get('/recurring-templates/failed-generations').then((r) => r.data),
  })
  const { data: allFailures = [] } = allFailuresQuery
  const templateFailures = allFailures.filter((f) => f.templateId === id)

  const skip = useSkipOccurrences()

  const removeMutation = useMutation({
    mutationFn: (assignmentId: string) => api.delete(`/recurring-templates/${id}/assignments/${assignmentId}`),
    onSuccess: (_data, assignmentId) => {
      toast.success('Vínculo removido')
      qc.invalidateQueries({ queryKey: ['recurring-assignments', id] })
      qc.invalidateQueries({ queryKey: ['recurring-assignments-all', id] })
      setSelected((prev) => {
        const next = new Set(prev)
        next.delete(assignmentId)
        return next
      })
    },
  })

  const retryMutation = useMutation({
    mutationFn: (failure: FailedGeneration) =>
      api.post<BulkGenerationResult>(`/recurring-templates/${failure.templateId}/assignments/bulk-generate`, {
        dueMonth: failure.dueMonth,
        duePeriod: failure.duePeriod,
        // Usa allAssignments (sem filtro de busca) — não assignments (filtrado pelo search state),
        // senão o cliente da falha pode não estar na lista filtrada e assignmentIds fica vazio,
        // o que falha a validação .min(1) do backend e quebra o botão "Gerar novamente".
        assignmentIds: allAssignments.filter((a) => a.clientId === failure.clientId).map((a) => a.id),
      }).then((r) => r.data),
    onSuccess: (result) => {
      // A chamada pode retornar 200 e ainda assim o item retentado continuar na lista de falhas
      // (ex: erro de negócio persistente) — só mostrar sucesso se algo de fato avançou.
      if (result.failed.length > 0) {
        toast.error(`Ainda falhou: ${result.failed[0].errorMessage}`)
      } else if (result.generated > 0 || result.alreadyExists > 0) {
        toast.success('Tentativa de nova geração enviada')
      } else {
        toast.error('Nenhum vínculo encontrado pra essa falha — verifique se o cliente ainda está vinculado')
      }
      qc.invalidateQueries({ queryKey: ['recurring-failed-generations'] })
      qc.invalidateQueries({ queryKey: ['recurring-generation-log', id] })
    },
    onError: (err: unknown) => {
      const message = (err as { response?: { data?: { message?: string } } })?.response?.data?.message
      toast.error(message ?? 'Erro ao tentar gerar novamente')
    },
  })

  function toggleSelected(assignmentId: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(assignmentId)) next.delete(assignmentId)
      else next.add(assignmentId)
      return next
    })
  }

  function selectAll() {
    const inside = template ? assignments.filter((a) => isInListedPlaces(template, a.client)) : assignments
    setSelected(new Set(inside.map((a) => a.id)))
  }

  const linkedIds = new Set(allAssignments.map((a) => a.clientId))
  const unlinked = !allAssignmentsQuery.data ? [] : clients.filter((c) => !linkedIds.has(c.id))

  if (templateQuery.isLoadingError) return <LoadError what="a tarefa recorrente" query={templateQuery} />
  if (loadingTemplate || !template) return <div className="p-6 text-muted-foreground text-sm">Carregando...</div>

  return (
    <div className="p-4 md:p-6 max-w-3xl space-y-4">
      <div className="flex items-center gap-3">
        <Link to="/app/settings/recurring-templates" aria-label="Voltar" className="text-muted-foreground hover:text-foreground">
          <ArrowLeft size={18} />
        </Link>
        <h1 className="text-lg md:text-xl font-bold text-foreground">{template.title}: vínculos e geração</h1>
      </div>

      <LoadNotice queries={[['as falhas de geração', allFailuresQuery]]} />

      {templateFailures.length > 0 && (
        <Card className="border-danger-text bg-danger-bg px-4 py-3 space-y-2">
          <div className="flex items-center gap-2 text-danger-text font-medium text-sm">
            <AlertTriangle size={16} />
            {templateFailures.length} {templateFailures.length === 1 ? 'tarefa não foi gerada' : 'tarefas não foram geradas'}
          </div>
          <ul className="space-y-1">
            {templateFailures.map((f, i) => (
              <li key={i} className="flex items-center justify-between text-xs text-danger-text">
                <span>{f.clientName}, vencimento {periodLabel(f.duePeriod)}: {f.errorMessage}</span>
                <button
                  type="button"
                  onClick={() => skip.mutate({ templateId: f.templateId, items: [{ clientId: f.clientId, duePeriod: f.duePeriod }] })}
                  disabled={skip.isPending}
                  className="underline hover:no-underline flex-shrink-0 ml-2"
                >
                  Dispensar
                </button>
                {f.retryable ? (
                  <button
                    type="button"
                    onClick={() => retryMutation.mutate(f)}
                    disabled={retryMutation.isPending || !allAssignmentsQuery.data}
                    className="underline hover:no-underline flex-shrink-0 ml-2 disabled:cursor-not-allowed disabled:no-underline disabled:opacity-50"
                  >
                    Gerar novamente
                  </button>
                ) : (
                  <span className="flex-shrink-0 ml-2 text-right italic">
                    Cliente não está mais vinculado a este template — vincule novamente pra poder gerar
                  </span>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <MissingOccurrences canAct templateId={template.id} />
      <RecentBatches runningOnly />

      <Card className="px-4 py-3 space-y-3">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="space-y-1.5">
            <Label className="block">Mês de vencimento</Label>
            <MonthYearPicker value={dueMonth} onChange={setDueMonth} />
          </div>
          <div className="space-y-1.5 flex-1">
            <Label className="block">Buscar cliente</Label>
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Nome do cliente..." />
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div className="flex gap-2">
            <button type="button" onClick={selectAll} className="text-xs text-accent hover:underline">Selecionar todos</button>
            <button type="button" onClick={() => setSelected(new Set())} className="text-xs text-muted-foreground hover:underline">Limpar seleção</button>
          </div>
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setDialog('update')}
              disabled={assignments.length === 0 || (selected.size > 0 && !allAssignmentsQuery.data)}
              title="Leva a configuração atual da recorrência às tarefas que já foram geradas"
            >
              {selected.size > 0 ? `Atualizar tarefas geradas (${selected.size})` : 'Atualizar tarefas geradas'}
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => setDialog('generate')}
              disabled={selected.size === 0}
            >
              {`Gerar selecionados (${selected.size})`}
            </Button>
          </div>
        </div>

        <div className="space-y-1.5 max-h-80 overflow-y-auto">
          {assignmentsQuery.isLoadingError ? (
            <LoadError what="os clientes vinculados" query={assignmentsQuery} className="py-6" />
          ) : assignmentsQuery.isPending ? (
            <p className="text-xs text-muted-foreground">Carregando...</p>
          ) : assignments.length === 0 ? (
            <p className="text-xs text-muted-foreground">Nenhum cliente encontrado.</p>
          ) : (
            assignments.map((a) => {
              const log = logOfMonth(logs, a.clientId, dueMonth)
              return (
                <div key={a.id} className="flex items-center justify-between text-sm bg-neutral-bg rounded px-2 py-1.5">
                  <label className="flex items-center gap-2 flex-1 cursor-pointer min-w-0">
                    <input type="checkbox" checked={selected.has(a.id)} onChange={() => toggleSelected(a.id)} />
                    <span className="truncate">{a.client.codigo ? `${a.client.codigo} - ${a.client.name}` : a.client.name}</span>
                    {template.dueScope !== 'FEDERAL' && <span className="text-xs text-muted-foreground flex-shrink-0">{placeLabel(a.client)}</span>}
                  </label>
                  {(() => {
                    const due = dueDayLabel(template, a.client)
                    return due ? <span className="text-xs px-1.5 py-0.5 rounded flex-shrink-0 mr-2 border border-border text-foreground">{due}</span> : null
                  })()}
                  {!isInListedPlaces(template, a.client) && (
                    <span className="text-xs px-1.5 py-0.5 rounded-full flex-shrink-0 mr-2 bg-warning-bg text-warning-text">Fora dos locais</span>
                  )}
                  <span
                    className={`text-xs px-1.5 py-0.5 rounded-full flex-shrink-0 mr-2 ${log ? LOG_TAG[log.status].className : 'bg-neutral-bg text-muted-foreground border border-border'}`}
                    title={log?.status === 'FAILED' ? log.errorMessage ?? undefined : undefined}
                  >
                    {log ? LOG_TAG[log.status].label : 'Pendente'}
                  </span>
                  <button type="button" aria-label={`Desvincular ${a.client.name}`} onClick={() => removeMutation.mutate(a.id)} className="text-muted-foreground hover:text-danger-text flex-shrink-0">
                    <Trash2 size={12} />
                  </button>
                </div>
              )
            })
          )}
        </div>
      </Card>

      <Card className="px-4 py-3 space-y-3">
        <h2 className="text-sm font-medium text-foreground">Vincular clientes</h2>
        {/* Without both lists, someone already linked would be offered again */}
        <LoadNotice queries={[['os clientes', clientsQuery], ['os vínculos', allAssignmentsQuery]]} />
        {clientsQuery.data && allAssignmentsQuery.data && (
          <ClientPicker
            clients={unlinked}
            selected={toLink}
            onChange={setToLink}
            blockedReason={(c) => !(c.servedDepartmentIds ?? []).includes(template.departmentId)
              ? `Não é atendido pelo departamento ${template.department.name}`
              : isInListedPlaces(template, c) ? null : 'Fora dos locais da recorrência'}
          />
        )}
        <Button type="button" size="sm" onClick={() => setDialog('link')} disabled={toLink.size === 0 || !template.isActive}>
          Vincular e gerar ({toLink.size})
        </Button>
        {!template.isActive && <p className="text-xs text-warning-text">Recorrência desativada: ative para vincular e gerar.</p>}
      </Card>

      <Card className="px-4 py-3 space-y-2">
        <Label className="text-sm font-medium text-foreground flex items-center gap-1.5">
          <History size={12} /> Log de geração
        </Label>
        {logsQuery.isLoadingError ? (
          <LoadError what="o log de geração" query={logsQuery} className="py-6" />
        ) : logsQuery.isPending ? (
          <p className="text-xs text-muted-foreground">Carregando...</p>
        ) : logs.length === 0 ? (
          <p className="text-xs text-muted-foreground">Nenhuma geração registrada ainda.</p>
        ) : (
          <div className="space-y-1 max-h-40 overflow-y-auto">
            {logs.map((l) => (
              <div key={l.id} className={`text-xs rounded px-2 py-1 ${LOG_TAG[l.status].className}`}>
                {l.duePeriod ? `Vencimento ${periodLabel(l.duePeriod)}` : `Competência ${formatCompetence(l.competence)}`}: {l.status === 'FAILED' ? l.errorMessage : l.status === 'SKIPPED' ? 'Dispensado' : 'Gerado'}
              </div>
            ))}
          </div>
        )}
      </Card>

      {dialog === 'link' && (
        <BatchDialog
          title={`Vincular clientes a ${template.title}`}
          target={{ templateIds: [template.id], clientIds: [...toLink], link: true }}
          templates={[template]}
          onClose={(started) => { setDialog(null); if (started) setToLink(new Set()) }}
        />
      )}
      {dialog === 'update' && (
        <TaskUpdateDialog
          title={`Atualizar tarefas de ${template.title}`}
          target={{ templateId: template.id, ...(selected.size > 0 && { clientIds: allAssignments.filter((a) => selected.has(a.id)).map((a) => a.clientId) }) }}
          month={dueMonth}
          onClose={(started) => { setDialog(null); if (started) setSelected(new Set()) }}
        />
      )}
      {dialog === 'generate' && (
        <BatchDialog
          title={`Gerar ${template.title}`}
          target={{ templateIds: [template.id], clientIds: allAssignments.filter((a) => selected.has(a.id)).map((a) => a.clientId) }}
          templates={[template]}
          months={[dueMonth]}
          onClose={(started) => { setDialog(null); if (started) setSelected(new Set()) }}
        />
      )}
    </div>
  )
}
