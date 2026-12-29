import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { resolveDepartmentSelection } from './requestDepartment'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Comments } from '@/components/shared/Comments'
import { cn, mensagemDeErro } from '@/lib/utils'
import { Inbox, LayoutGrid, MessageSquare, Paperclip, Plus } from 'lucide-react'
import type { ClientRequest, PortalService } from '@/types'
import { toast } from 'sonner'
import { Empty, PortalPage, Tag, type Tone } from '@/components/portal/ui'
import { usePortalClient } from './Layout'
import { useReadOnly } from '@/components/shared/read-only'
import { useReadConversation } from '@/components/portal/useReadConversation'
import { useLinkedItem } from '@/hooks/useLinkedItem'
import { askConfirm } from '@/components/ui/app-dialogs'
import { RequestAttachments, uploadRequestAttachment } from '@/components/requests/RequestAttachments'
import { UPLOAD_ACCEPT } from '@/lib/upload'
import { LoadError, LoadNotice } from '@/components/ui/load-error'

const STATUS_LABEL: Record<ClientRequest['status'], string> = {
  PENDING: 'Em análise',
  APPROVED: 'Aprovada',
  REJECTED: 'Não aprovada',
  CANCELLED: 'Cancelada',
  NEEDS_INFO: 'Aguardando resposta',
}

const STATUS_TONE: Record<ClientRequest['status'], Tone> = {
  PENDING: 'warning',
  APPROVED: 'success',
  REJECTED: 'danger',
  CANCELLED: 'neutral',
  NEEDS_INFO: 'info',
}

const EMPTY = { title: '', description: '', departmentId: '', service: '', competence: '' }

export default function PortalRequests() {
  const qc = useQueryClient()
  const { clientId } = usePortalClient()
  const readOnly = useReadOnly()
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState(EMPTY)
  const [files, setFiles] = useState<File[]>([])
  const [expandedId, setExpandedId] = useState<string | null>(null)
  useLinkedItem('request', setExpandedId)
  useReadConversation('request', expandedId)

  const requestsQuery = useQuery<ClientRequest[]>({
    queryKey: ['portal-requests', clientId],
    queryFn: () => api.get('/portal/requests', { params: { clientId } }).then((r) => r.data),
    enabled: !!clientId,
  })
  const { data: requests = [], isLoading } = requestsQuery

  // Scroll once to the request opened from a notification, after the list has it
  const scrolledTo = useRef<string | null>(null)
  useEffect(() => {
    if (!expandedId || scrolledTo.current === expandedId || !requests.some((r) => r.id === expandedId)) return
    scrolledTo.current = expandedId
    document.getElementById(`request-${expandedId}`)?.scrollIntoView?.({ block: 'center' })
  }, [expandedId, requests])

  // Só os departamentos a que este usuário tem acesso na empresa selecionada.
  const departmentsQuery = useQuery<{ id: string; name: string }[]>({
    queryKey: ['portal-departments', clientId],
    queryFn: () => api.get('/portal/departments', { params: { clientId } }).then((r) => r.data),
    enabled: !!clientId,
  })
  const { data: departments = [] } = departmentsQuery

  // Troca de empresa com o formulário aberto não pode carregar o departamento da empresa anterior.
  useEffect(() => {
    setForm((f) => {
      const departmentId = resolveDepartmentSelection(f.departmentId, departments)
      return departmentId === f.departmentId ? f : { ...f, departmentId }
    })
  }, [departments])

  // "Solicitar serviço": standalone OS and processes the office lets the client ask for
  const servicesQuery = useQuery<PortalService[]>({
    queryKey: ['portal-services', clientId],
    queryFn: () => api.get('/portal/services', { params: { clientId } }).then((r) => r.data),
    enabled: !!clientId && !readOnly,
  })
  const { data: services = [] } = servicesQuery
  const service = services.find((s) => `${s.kind}:${s.id}` === form.service) ?? null

  const createMutation = useMutation({
    mutationFn: () => api.post('/portal/requests', {
      clientId,
      title: form.title,
      description: form.description,
      // A service brings its own department; a free request names one
      ...(service
        ? { [service.kind === 'OS' ? 'osModelId' : 'processTemplateId']: service.id, ...(service.requiresCompetence ? { competence: form.competence } : {}) }
        : { departmentId: form.departmentId }),
    }).then((r) => r.data as { id: string }),
    onSuccess: async (created) => {
      // The files go right after the request exists; one failing does not undo the request
      let failed = 0
      for (const file of files) {
        try { await uploadRequestAttachment(created.id, file) } catch { failed++ }
      }
      if (failed > 0) toast.error(`Solicitação enviada, mas ${failed === 1 ? '1 arquivo não foi anexado' : `${failed} arquivos não foram anexados`} — anexe de novo no card`)
      else toast.success('Solicitação enviada')
      qc.invalidateQueries({ queryKey: ['portal-requests'] })
      setOpen(false)
      setForm(EMPTY)
      setFiles([])
    },
    onError: (err) => toast.error(mensagemDeErro(err, 'Erro ao enviar solicitação')),
  })

  const cancelMutation = useMutation({
    mutationFn: (id: string) => api.patch(`/portal/requests/${id}/cancel`),
    onSuccess: () => {
      toast.success('Solicitação cancelada')
      qc.invalidateQueries({ queryKey: ['portal-requests'] })
    },
    onError: () => toast.error('Erro ao cancelar'),
  })

  if (isLoading) return <div className="p-6 text-muted-foreground text-sm">Carregando...</div>

  return (
    <PortalPage
      title="Solicitações"
      subtitle={readOnly ? 'O que foi pedido ao escritório' : 'Peça um serviço e acompanhe a resposta'}
      actions={!readOnly && <Button onClick={() => setOpen(true)} className="gap-2"><Plus size={18} aria-hidden /> Nova solicitação</Button>}
    >
      {requestsQuery.isLoadingError ? (
        <LoadError what="as solicitações" query={requestsQuery} />
      ) : requests.length === 0 ? (
        <Empty icon={<Inbox size={44} />} title="Nenhuma solicitação ainda">{!readOnly && 'Use o botão acima para pedir algo ao seu escritório.'}</Empty>
      ) : (
        <div className="divide-y divide-border rounded-lg bg-surface px-4 md:px-5">
          {requests.map((r) => {
            const isExpanded = expandedId === r.id
            return (
              <div key={r.id} id={`request-${r.id}`} className="scroll-mt-20 py-4 md:scroll-mt-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="break-words text-base font-bold text-foreground">{r.title}</h2>
                    {r.description && <p className="mt-0.5 whitespace-pre-wrap break-words text-sm text-muted-foreground">{r.description}</p>}
                    {r.status === 'REJECTED' && r.rejectionReason && (
                      <p className="mt-1 text-sm text-danger-text">Motivo: {r.rejectionReason}</p>
                    )}
                    {r.status === 'CANCELLED' && r.cancelledByType === 'USER' && r.cancellationReason && (
                      <p className="mt-1 text-sm text-muted-foreground">Cancelada pelo escritório — motivo: {r.cancellationReason}</p>
                    )}
                    <RequestAttachments requestId={r.id} attachments={r.attachments ?? []} canUpload={r.status === 'PENDING' || r.status === 'NEEDS_INFO'} />
                  </div>
                  <Tag tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</Tag>
                </div>

                <div className="flex gap-2 mt-2 items-center flex-wrap">
                  <button
                    type="button"
                    onClick={() => setExpandedId(isExpanded ? null : r.id)}
                    aria-expanded={isExpanded}
                    className={cn('-ml-3 inline-flex min-h-11 items-center gap-2 rounded-md px-3 text-sm font-bold text-accent hover:bg-neutral-bg', isExpanded && 'bg-neutral-bg')}
                  >
                    <MessageSquare size={18} aria-hidden />
                    {r.status === 'NEEDS_INFO' && !readOnly ? 'Responder' : 'Conversa'}
                  </button>
                  {!readOnly && (r.status === 'PENDING' || r.status === 'NEEDS_INFO') && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={async () => { if (await askConfirm({ title: 'Cancelar esta solicitação?', confirmLabel: 'Cancelar solicitação', danger: true })) cancelMutation.mutate(r.id) }}
                      className="text-danger-text hover:bg-danger-bg hover:text-danger-hover"
                    >
                      Cancelar
                    </Button>
                  )}
                  {/* CANCELLED pode ter boardId (foi aprovada antes de cancelar) — a tarefa virou
                      DISREGARDED, não é mais um processo ativo pra "ver". */}
                  {r.boardId && r.status !== 'CANCELLED' && (
                    <Link
                      to={`/portal/board/${r.boardId}`}
                      className="inline-flex min-h-11 items-center gap-2 rounded-md px-3 text-sm font-bold text-accent hover:bg-neutral-bg"
                    >
                      <LayoutGrid size={18} aria-hidden />
                      Ver processo
                    </Link>
                  )}
                </div>

                {isExpanded && (
                  <div className="mt-3 pt-3 border-t border-border">
                    <Comments entityType="request" entityId={r.id} currentUserId={clientId} role="CLIENT" />
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      <Dialog open={open && !readOnly} onOpenChange={setOpen}>
        <DialogContent className="max-h-[calc(100dvh-1rem)] w-[calc(100%-1rem)] overflow-y-auto sm:max-w-md">
          <DialogHeader><DialogTitle>Nova solicitação</DialogTitle></DialogHeader>
          <LoadNotice queries={[['os departamentos', departmentsQuery], ['os serviços', servicesQuery]]} />
          <form
            onSubmit={(e) => { e.preventDefault(); if (form.title.trim()) createMutation.mutate() }}
            className="space-y-4 mt-2"
          >
            <div className="space-y-1.5">
              <Label htmlFor="req-service">Serviço</Label>
              <select
                id="req-service"
                value={form.service}
                onChange={(e) => {
                  const next = services.find((s) => `${s.kind}:${s.id}` === e.target.value)
                  // The service name becomes the title when none was typed yet
                  setForm((f) => ({ ...f, service: e.target.value, title: next && (!f.title.trim() || services.some((s) => s.name === f.title)) ? next.name : f.title }))
                }}
                className="flex h-11 w-full rounded-md border border-border bg-surface text-foreground px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <option value="">Outro (descrever o pedido)</option>
                {services.map((s) => (
                  <option key={`${s.kind}:${s.id}`} value={`${s.kind}:${s.id}`}>{s.name}{s.kind === 'PROCESS' ? ' (processo)' : ''}</option>
                ))}
              </select>
              {service?.description && <p className="text-xs text-muted-foreground">{service.description}</p>}
            </div>
            {service?.requiresCompetence && (
              <div className="space-y-1.5">
                <Label htmlFor="req-competence">Competência</Label>
                <Input id="req-competence" type="month" value={form.competence} onChange={(e) => setForm({ ...form, competence: e.target.value })} required />
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="req-title">Título</Label>
              <Input
                id="req-title"
                placeholder="Ex: Preciso de uma certidão atualizada"
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="req-desc">Descrição</Label>
              <textarea
                id="req-desc"
                rows={4}
                placeholder="Detalhe o que você precisa..."
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                className="flex w-full rounded-md border border-border bg-surface text-foreground px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent resize-none"
              />
            </div>
            {!service && (
            <div className="space-y-1.5">
              <Label htmlFor="req-department">Departamento</Label>
              <select
                id="req-department"
                value={form.departmentId}
                onChange={(e) => setForm({ ...form, departmentId: e.target.value })}
                className="flex h-11 w-full rounded-md border border-border bg-surface text-foreground px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <option value="" disabled>Selecione o departamento</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>{d.name}</option>
                ))}
              </select>
            </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="req-files">Arquivos (opcional)</Label>
              {/* The browser's own picker shows its language ("Choose Files"): a button of ours instead */}
              <label className="flex items-center gap-2 cursor-pointer">
                <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface min-h-11 px-4 text-sm font-bold text-accent hover:bg-neutral-bg">
                  <Paperclip size={14} /> Escolher arquivos
                </span>
                <span className="text-xs text-muted-foreground truncate">
                  {files.length === 0 ? 'Nenhum arquivo' : files.map((f) => f.name).join(', ')}
                </span>
                <input id="req-files" type="file" multiple accept={UPLOAD_ACCEPT} className="sr-only"
                  onChange={(e) => setFiles(Array.from(e.target.files ?? []))} />
              </label>
            </div>
            {createMutation.isError && <p className="text-sm text-danger-text">Erro ao enviar. Tente novamente.</p>}
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancelar</Button>
              <Button type="submit" disabled={createMutation.isPending || !form.title.trim() || (!service && !form.departmentId) || (!!service?.requiresCompetence && !form.competence)}>
                {createMutation.isPending ? 'Enviando...' : 'Enviar'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </PortalPage>
  )
}
