import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { LayoutGrid, MessageSquare, Send } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { cn, mensagemDeErro } from '@/lib/utils'
import { usePortalClient } from './Layout'
import { useReadOnly } from '@/components/shared/read-only'
import { useAuth } from '@/hooks/useAuth'
import { useLinkedItem } from '@/hooks/useLinkedItem'
import { Comments } from '@/components/shared/Comments'
import { notificationsApi, UNREAD_KEY, LIST_KEY } from '@/components/shared/notifications'
import { PortalApproval } from '@/components/portal/PortalApproval'
import { ClientDocumentRow } from '@/components/portal/ClientDocumentRow'
import { CountBadge, Empty, PortalPage, portalField, Tag } from '@/components/portal/ui'
import { usePortalHome } from '@/components/portal/data'
import type { Approval } from '@/components/shared/approvals'
import { LoadError, LoadNotice } from '@/components/ui/load-error'

interface MonthSummary { competence: string; pending: number; total: number }
type RequestStatus = 'PENDING' | 'UPLOADED' | 'APPROVED' | 'REJECTED' | 'NOT_APPLICABLE'
interface DocumentRequest {
  id: string
  taskId: string
  name: string
  status: RequestStatus
  rejectionReason: string | null
  taskTitle: string
  departmentName: string
  fileName?: string | null
  fileUrl?: string | null
  fileSize?: number | null
  uploadedAt?: string | null
  clientCanChange?: boolean
}
interface TaskGroup {
  taskId: string
  title: string
  departmentName: string
  requests: DocumentRequest[]
  approvals: Approval[]
  unreadMessages: number
  // Concluded by the office: what was still pending is no longer asked
  closed?: boolean
}

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
const monthLabel = (c: string) => `${MONTHS[Number(c.slice(5, 7)) - 1]} de ${c.slice(0, 4)}`

function currentCompetence(): string {
  return new Date().toISOString().slice(0, 7)
}

// Monthly documents the office asked for (recurring obligations only — process requests live in the
// process). Current month opens by default; months without pending items stay collapsed in the picker.
export function SendDocumentsView({ clientId }: { clientId: string }) {
  const readOnly = useReadOnly()
  const queryClient = useQueryClient()
  // A notification link carries the month (?competence=AAAA-MM)
  const [searchParams] = useSearchParams()
  const linkedCompetence = searchParams.get('competence')
  const validLinked = linkedCompetence && /^\d{4}-\d{2}$/.test(linkedCompetence) ? linkedCompetence : ''
  const [competence, setCompetence] = useState(validLinked)
  // Also when the link is clicked while already on this page (bell → another month)
  useEffect(() => { if (validLinked) setCompetence(validLinked) }, [validLinked])

  const monthsQuery = useQuery<MonthSummary[]>({
    queryKey: ['portal-request-months', clientId],
    queryFn: () => api.get('/portal/document-requests/months', { params: { clientId } }).then((r) => r.data),
    enabled: !!clientId,
  })
  const { data: months = [] } = monthsQuery

  useEffect(() => {
    if (competence || months.length === 0) return
    const current = months.find((m) => m.competence === currentCompetence())
    setCompetence((current ?? months.find((m) => m.pending > 0) ?? months[0]).competence)
  }, [months, competence])

  const { user } = useAuth()
  const [conversationTaskId, setConversationTaskId] = useState<string | null>(null)
  const clearLinkedTask = useLinkedItem('task', setConversationTaskId)

  const dataQuery = useQuery<{ competence: string; tasks: TaskGroup[] }>({
    queryKey: ['portal-requests-month', clientId, competence],
    queryFn: () => api.get('/portal/document-requests', { params: { clientId, competence } }).then((r) => r.data),
    enabled: !!clientId && !!competence,
  })
  const { data, isLoading } = dataQuery

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['portal-requests-month', clientId] })
    queryClient.invalidateQueries({ queryKey: ['portal-request-months', clientId] })
    queryClient.invalidateQueries({ queryKey: ['portal-home', clientId] })
  }

  const uploadMutation = useMutation({
    mutationFn: ({ r, file }: { r: DocumentRequest; file: File }) => {
      const form = new FormData()
      form.append('file', file)
      return api.post(`/portal/tasks/${r.taskId}/documents/requests/${r.id}/upload`, form)
    },
    onSuccess: () => { toast.success('Documento enviado'); refresh() },
    onError: (err) => toast.error(mensagemDeErro(err, 'Erro ao enviar documento')),
  })
  const removeMutation = useMutation({
    mutationFn: (r: DocumentRequest) => api.delete(`/portal/tasks/${r.taskId}/documents/requests/${r.id}/file`),
    onSuccess: () => { toast.success('Arquivo removido — o documento voltou para pendente'); refresh() },
    onError: (err) => { toast.error(mensagemDeErro(err, 'Não foi possível remover o arquivo')); refresh() },
  })

  const notApplicableMutation = useMutation({
    mutationFn: ({ r, value }: { r: DocumentRequest; value: boolean }) => {
      const url = `/portal/tasks/${r.taskId}/documents/requests/${r.id}/not-applicable`
      return value ? api.post(url) : api.delete(url)
    },
    onSuccess: refresh,
    onError: (err) => toast.error(mensagemDeErro(err, 'Erro ao atualizar documento')),
  })

  const groups = data?.tasks ?? []

  // Opening a conversation marks its office messages as read (the bell is the source of "unread")
  useEffect(() => {
    if (!conversationTaskId) return
    notificationsApi.readByTask(conversationTaskId)
      .then(() => {
        queryClient.invalidateQueries({ queryKey: ['portal-requests-month', clientId] })
        queryClient.invalidateQueries({ queryKey: ['portal-home', clientId] })
        queryClient.invalidateQueries({ queryKey: ['portal-conversations'] })
        queryClient.invalidateQueries({ queryKey: UNREAD_KEY })
        queryClient.invalidateQueries({ queryKey: LIST_KEY })
      })
      .catch(() => undefined)
  }, [conversationTaskId])

  // Scroll to the opened conversation once its group is on screen (the month may still be loading)
  const scrolledTo = useRef<string | null>(null)
  useEffect(() => {
    if (!conversationTaskId || scrolledTo.current === conversationTaskId) return
    if (!groups.some((g) => g.taskId === conversationTaskId)) return
    scrolledTo.current = conversationTaskId
    document.getElementById(`task-${conversationTaskId}`)?.scrollIntoView?.({ block: 'start' })
  }, [conversationTaskId, groups])

  const toggleConversation = (taskId: string) => {
    if (conversationTaskId === taskId) { setConversationTaskId(null); clearLinkedTask() } else setConversationTaskId(taskId)
  }
  const homeQuery = usePortalHome(clientId)
  const { data: home } = homeQuery
  const inProcesses = home?.documentsToSendInProcesses ?? 0

  return (
    <PortalPage
      title="Enviar documentos"
      subtitle={competence ? `O que o escritório pediu para ${monthLabel(competence)}` : undefined}
      actions={months.length > 0 && (
          <select
            value={competence}
            onChange={(e) => setCompetence(e.target.value)}
            aria-label="Mês"
            className={cn(portalField, 'md:w-[290px]')}
          >
            {/* A month reached by a link that has nothing asked any more (a task disregarded meanwhile) */}
            {competence && !months.some((m) => m.competence === competence) && (
              <option value={competence}>{monthLabel(competence)}, nada pedido</option>
            )}
            {months.map((m) => (
              <option key={m.competence} value={m.competence}>
                {monthLabel(m.competence)}{m.pending > 0 ? `, ${m.pending} pendente${m.pending > 1 ? 's' : ''}` : readOnly ? '' : ', em dia'}
              </option>
            ))}
          </select>
      )}
    >

      {inProcesses > 0 && (
        <Link to="/portal/board" className="flex min-h-11 items-center gap-2.5 rounded-xl bg-warning-bg px-4 py-3 text-sm font-bold text-warning-text hover:underline">
          <LayoutGrid size={20} aria-hidden className="shrink-0" />
          <span>{inProcesses === 1 ? 'Há 1 documento pedido dentro de um processo.' : `Há ${inProcesses} documentos pedidos dentro de processos.`} Ver processos</span>
        </Link>
      )}

      <LoadNotice queries={[['os documentos pedidos em processos', homeQuery]]} />

      {monthsQuery.isLoadingError ? (
        <LoadError what="os meses" query={monthsQuery} />
      ) : monthsQuery.isLoading ? (
        <p className="text-sm text-muted-foreground">Carregando...</p>
      ) : months.length === 0 ? (
        <Empty icon={<Send size={44} />} title="Nenhum documento pedido">{!readOnly && 'Quando o escritório precisar de algo, aparece aqui.'}</Empty>
      ) : isLoading ? (
        <p className="text-sm text-muted-foreground">Carregando...</p>
      ) : dataQuery.isLoadingError ? (
        <LoadError what="os documentos do mês" query={dataQuery} />
      ) : (
        <>
          {groups.length === 0 && (
            <p className="rounded-lg bg-surface px-4 py-10 text-center text-sm text-muted-foreground">Nada pedido pelo escritório neste mês.</p>
          )}
          <div className="space-y-4">
            {groups.map((g) => {
              const talking = conversationTaskId === g.taskId
              return (
                <section key={g.taskId} id={`task-${g.taskId}`} className="scroll-mt-20 overflow-hidden rounded-lg bg-surface md:scroll-mt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
                    <div className="min-w-0">
                      <h2 className="break-words text-[17px] font-bold text-foreground">{g.title}</h2>
                      <p className="text-sm text-muted-foreground">{g.departmentName}</p>
                      {g.closed && <Tag tone="neutral">Encerrada pelo escritório</Tag>}
                    </div>
                    <button
                      type="button"
                      aria-expanded={talking}
                      aria-label={g.unreadMessages > 0 ? `Conversa (${g.unreadMessages} não lida${g.unreadMessages > 1 ? 's' : ''})` : 'Conversa'}
                      onClick={() => toggleConversation(g.taskId)}
                      className={cn(
                        'inline-flex min-h-11 items-center gap-2 rounded-md px-3 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                        talking ? 'bg-neutral-bg text-accent' : 'text-accent hover:bg-neutral-bg',
                      )}
                    >
                      <MessageSquare size={18} aria-hidden />
                      Conversa
                      {g.unreadMessages > 0 && (
                        <CountBadge>{g.unreadMessages}</CountBadge>
                      )}
                    </button>
                  </div>
                  {g.approvals.length > 0 && (
                    <div className={cn('divide-y divide-border', (g.requests.length > 0) && 'border-b border-border')}>
                      {g.approvals.map((a) => <PortalApproval key={a.id} approval={a} onChanged={refresh} />)}
                    </div>
                  )}
                  {g.requests.length > 0 && (
                    <div className="divide-y divide-border">
                      {g.requests.map((r) => (
                        <ClientDocumentRow
                          key={r.id}
                          doc={{
                            name: r.name, status: r.status, rejectionReason: r.rejectionReason,
                            fileName: r.fileName ?? null, fileUrl: r.fileUrl ?? null, fileSize: r.fileSize ?? null,
                            uploadedAt: r.uploadedAt ?? null, clientCanChange: !!r.clientCanChange,
                          }}
                          closed={!!g.closed}
                          // Only the row being changed waits; the others stay usable
                          busy={(uploadMutation.isPending && uploadMutation.variables?.r.id === r.id)
                            || (removeMutation.isPending && removeMutation.variables?.id === r.id)
                            || (notApplicableMutation.isPending && notApplicableMutation.variables?.r.id === r.id)}
                          onUpload={(file) => uploadMutation.mutate({ r, file })}
                          onRemove={() => removeMutation.mutate(r)}
                          onNotApplicable={(value) => notApplicableMutation.mutate({ r, value })}
                        />
                      ))}
                    </div>
                  )}
                  {talking && (
                    <div className="border-t border-border px-4 py-3">
                      <Comments entityType="task" entityId={g.taskId} currentUserId={clientId} role="CLIENT" />
                    </div>
                  )}
                </section>
              )
            })}
          </div>
        </>
      )}
    </PortalPage>
  )
}

export default function SendDocuments() {
  const { clientId } = usePortalClient()
  return <SendDocumentsView clientId={clientId} />
}
