import type { ReactNode } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FileText, MessageSquare } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { cn, mensagemDeErro } from '@/lib/utils'
import { formatBRL } from '@/lib/money'
import { formatDateOnlyUTC, isPastDateOnlyUTC, formatCompetence } from '@/lib/dates'
import { Button } from '@/components/ui/button'
import { MarkPaidForm } from '@/components/portal/MarkPaidForm'
import { Panel, PortalPage, Tag } from '@/components/portal/ui'
import { usePortalClient } from './Layout'
import { ReadOnly } from '@/components/shared/read-only'
import { documentState, STATE_UI, type ReceivedDocument } from './receivedDocuments'
import { askConfirm } from '@/components/ui/app-dialogs'
import { LoadError, isNotFound } from '@/components/ui/load-error'

interface DocumentDetail extends ReceivedDocument {
  clientId: string
  content: string | null
  attachment: { filename: string; mimeType: string } | null
  paymentProof: { filename: string } | null
  paidBy: { name: string } | null
  // The task whose conversation the client can open; null when they don't see it
  conversationTaskId: string | null
  events: { type: string; actorName: string | null; actorType: string; detail: string | null; createdAt: string }[]
}

const EVENT_LABEL: Record<string, string> = {
  SENT: 'Enviado pelo escritório',
  VIEWED: 'Visualizado',
  DOWNLOADED: 'Baixado',
  EXPIRED: 'Venceu sem visualização',
  PAID: 'Marcado como pago',
  UNPAID: 'Pagamento desfeito',
  AMOUNT_CHANGED: 'Valor/vencimento corrigido pelo escritório',
  REPLACED: 'Documento atualizado pelo escritório',
  CANCELLED: 'Cancelado',
}

export default function ReceivedDocumentDetail() {
  const { id } = useParams<{ id: string }>()
  const queryClient = useQueryClient()
  const { setClientId, clients } = usePortalClient()

  // Opening the detail registers "Visualizado" (protocol semantics)
  const docQuery = useQuery<DocumentDetail>({
    queryKey: ['portal-protocol', id],
    queryFn: () => api.get(`/portal/protocols/${id}`).then((r) => r.data),
    enabled: !!id,
  })
  const { data: doc, isLoading } = docQuery

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['portal-protocol', id] })
    queryClient.invalidateQueries({ queryKey: ['portal-protocols'] })
    queryClient.invalidateQueries({ queryKey: ['portal-home'] })
  }
  const openFile = useMutation({
    mutationFn: () => api.get<{ url: string }>(`/portal/protocols/${id}/download`).then((r) => r.data),
    onSuccess: (data) => { window.open(data.url, '_blank', 'noopener,noreferrer'); refresh() },
    onError: () => toast.error('Erro ao abrir o documento'),
  })
  const unpay = useMutation({
    mutationFn: () => api.delete(`/portal/protocols/${id}/pay`),
    onSuccess: () => { toast.success('Pagamento desfeito'); refresh() },
    onError: (err) => toast.error(mensagemDeErro(err, 'Erro ao desfazer pagamento')),
  })

  if (isLoading) return <div className="p-6 text-sm text-muted-foreground">Carregando...</div>
  if (docQuery.isLoadingError && !isNotFound(docQuery.error)) return <LoadError what="o documento" query={docQuery} />
  if (!doc) {
    return (
      <div className="p-6 space-y-2">
        <p className="text-sm text-muted-foreground">Documento não encontrado.</p>
        <Link to="/portal/documents" className="text-sm text-accent-hover hover:underline">Voltar</Link>
      </div>
    )
  }

  const overdue = !!doc.dueDate && isPastDateOnlyUTC(doc.dueDate, new Date())
  const st = STATE_UI[documentState(doc, overdue)]
  const due = doc.dueDate ? formatDateOnlyUTC(doc.dueDate) : null
  // A link or a notice may open a document of a company that is not the one selected
  const readOnly = !!clients.find((c) => c.id === doc.clientId)?.closed
  const toPay = doc.requiresPayment && !doc.paidAt && !readOnly
  const facts: [string, ReactNode][] = [
    ['Vencimento', due ?? '—'],
    ['Competência', doc.competence ? formatCompetence(doc.competence) : '—'],
    ...(doc.attachment ? [['Arquivo', doc.attachment.filename] as [string, ReactNode]] : []),
    ...(doc.paymentProof ? [['Comprovante', doc.paymentProof.filename] as [string, ReactNode]] : []),
    ...(doc.fileUpdatedAt ? [['Atualizado pelo escritório', new Date(doc.fileUpdatedAt).toLocaleDateString('pt-BR')] as [string, ReactNode]] : []),
    ...(doc.content ? [['Recado do escritório', <span key="content" className="whitespace-pre-wrap">{doc.content}</span>] as [string, ReactNode]] : []),
  ]
  const askDraft = overdue
    ? `A guia "${doc.title}" venceu em ${due}. Pode enviar uma atualizada?`
    : `Pode enviar a guia "${doc.title}" atualizada?`

  return (
    <ReadOnly value={readOnly}><PortalPage
      title={doc.title}
      subtitle={`${doc.departmentName}, protocolo ${doc.number}`}
      back={{ to: '/portal/documents', label: 'Documentos' }}
      actions={!doc.requiresPayment && <Tag tone={st.tone}>{st.label}</Tag>}
    >
      <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:gap-6">
        <div className="flex min-w-0 flex-1 flex-col gap-4">
          {doc.requiresPayment && (
            <div className={cn('rounded-lg p-5', doc.paidAt ? 'bg-success-bg text-success-text' : overdue ? 'bg-danger-bg text-danger-text' : 'bg-info-bg text-info-text')}>
              <p className="text-[15px] font-bold">
                {doc.paidAt ? `Paga em ${new Date(doc.paidAt).toLocaleDateString('pt-BR')}` : !due ? 'A pagar' : overdue ? `Venceu em ${due}` : `Vence em ${due}`}
              </p>
              {(doc.paidAmount ?? doc.amount) && (
                <p className="mt-1 text-4xl font-bold leading-tight tracking-tight md:text-[40px]">{formatBRL((doc.paidAt && doc.paidAmount) || doc.amount || '0')}</p>
              )}
              {doc.paidAt && <p className="mt-1.5 text-sm">{doc.paidBy ? `Marcada por ${doc.paidBy.name}` : 'Marcada como paga'}{doc.paymentProof ? ', com comprovante.' : '.'}</p>}
              {toPay && overdue && <p className="mt-1.5 text-sm">O valor pode ter mudado. Peça uma guia atualizada antes de pagar.</p>}
            </div>
          )}
          <dl className="divide-y divide-border rounded-lg bg-surface px-4 py-1">
            {facts.map(([label, value]) => (
              <div key={label} className="flex items-start justify-between gap-6 py-3 text-[15px]">
                <dt className="shrink-0 text-muted-foreground">{label}</dt>
                <dd className="min-w-0 break-words text-right font-bold text-foreground">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="flex flex-wrap gap-2.5">
            {doc.attachment && (
              <Button className="gap-2" onClick={() => openFile.mutate()} disabled={openFile.isPending}>
                <FileText size={18} aria-hidden /> Abrir ou baixar
              </Button>
            )}
            {toPay && doc.conversationTaskId && (
              <Link
                to={`/portal/conversations?task=${doc.conversationTaskId}`}
                state={{ draft: askDraft }}
                // A link or a notice may open a guide of another company: its conversation is there
                onClick={() => setClientId(doc.clientId)}
                className="inline-flex min-h-11 items-center gap-2 rounded-md border border-border bg-surface px-4 text-sm font-bold text-accent hover:bg-neutral-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <MessageSquare size={18} aria-hidden /> Pedir guia atualizada
              </Link>
            )}
            {doc.paidAt && !readOnly && (
              <Button
                variant="outline" disabled={unpay.isPending}
                onClick={async () => { if (await askConfirm({ title: 'Desfazer o pagamento desta guia?', description: 'A guia volta para "a pagar".', confirmLabel: 'Desfazer pagamento', danger: true })) unpay.mutate() }}
              >
                Desfazer pagamento
              </Button>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-5 lg:w-[340px] lg:shrink-0">
          {toPay && (
            <Panel title="Já pagou?">
              <p className="mb-3.5 text-sm text-muted-foreground">Marque para o seu controle. O escritório também vê.</p>
              <MarkPaidForm key={doc.amount} protocolId={doc.id} amount={doc.amount} onDone={refresh} />
            </Panel>
          )}
          <Panel title="Histórico">
            <ul className="divide-y divide-border">
              {doc.events.map((e, i) => (
                <li key={i} className="py-2.5">
                  <p className="text-sm font-bold text-foreground">{EVENT_LABEL[e.type] ?? e.type}</p>
                  <p className="text-[13px] text-muted-foreground">{e.actorName && `${e.actorName}, `}{new Date(e.createdAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</p>
                  {e.detail && <p className="text-[13px] text-muted-foreground">{e.detail}</p>}
                </li>
              ))}
            </ul>
          </Panel>
        </div>
      </div>
    </PortalPage></ReadOnly>
  )
}
