import { useState } from 'react'
import { Archive, CheckCheck, FileCheck, FileText, Receipt, Upload } from 'lucide-react'
import { ChoiceGroup } from '@/components/ui/choice-group'
import { LoadError, LoadNotice } from '@/components/ui/load-error'
import { Avatar, Empty, Leaf, PortalPage, Panel, ProgressBar, Row, type Tone } from '@/components/portal/ui'
import { isProcessOpen, processProgress, processStage, usePortalConversations, usePortalHome, usePortalProcesses, type TodoItem } from '@/components/portal/data'
import { cn } from '@/lib/utils'
import { formatBRL } from '@/lib/money'
import { isPastDateOnlyUTC, nearDateLabel } from '@/lib/dates'
import { usePortalClient } from './Layout'
import { useReadOnly } from '@/components/shared/read-only'

type Filter = 'all' | TodoItem['kind']
const SHOWN_ASIDE = 3

const KIND = {
  guide: { icon: <Receipt size={22} />, action: 'Ver guia' },
  document: { icon: <Upload size={22} />, action: 'Enviar' },
  approval: { icon: <FileCheck size={22} />, action: 'Ver' },
} as const

function describe(t: TodoItem, late: boolean): string {
  if (t.kind === 'guide') {
    const when = !t.dueDate ? 'Guia a pagar' : late ? 'Guia vencida' : `Guia vence ${nearDateLabel(t.dueDate)}`
    return t.amount ? `${when}, ${formatBRL(t.amount).replace(' ', '\u00a0')}` : when // the sign never stays alone in a line
  }
  if (t.rejectionReason) return `Recusado: ${t.rejectionReason}`
  if (t.kind === 'approval') return `${t.taskTitle}, falta sua aprovação`
  if (!t.dueDate) return `${t.taskTitle}, falta enviar`
  return late ? `${t.taskTitle}, era para ${nearDateLabel(t.dueDate)}` : `${t.taskTitle}, enviar até ${nearDateLabel(t.dueDate)}`
}

function TodoRow({ item }: { item: TodoItem }) {
  const late = !!item.dueDate && isPastDateOnlyUTC(item.dueDate)
  const urgent = late || !!item.rejectionReason
  const tone: Tone = late ? 'danger' : 'info'
  return (
    <Row
      to={item.link}
      lead={<Leaf date={item.dueDate} tone={tone} icon={KIND[item.kind].icon} />}
      title={item.title}
      detail={describe(item, late)}
      detailTone={urgent ? 'danger' : undefined}
      right={(
        <span className={cn('shrink-0 rounded-[10px] px-3 py-2 text-sm font-bold', late && item.kind === 'guide' ? 'bg-button text-button-foreground' : 'bg-info-bg text-info-text')}>
          {item.rejectionReason ? 'Enviar outro' : KIND[item.kind].action}
        </span>
      )}
    />
  )
}

export default function PortalHomePage() {
  const { clientId, clients } = usePortalClient()
  const readOnly = useReadOnly()
  const [filter, setFilter] = useState<Filter>('all')
  const homeQuery = usePortalHome(clientId)
  const conversationsQuery = usePortalConversations(clientId)
  const processesQuery = usePortalProcesses(clientId)
  const { data } = homeQuery

  if (homeQuery.isLoadingError) return <LoadError what="o resumo" query={homeQuery} />
  if (!data) return <div className="p-6 text-sm text-muted-foreground">Carregando...</div>

  const { todo, newDocuments } = data
  const count = (kind: TodoItem['kind']) => todo.filter((t) => t.kind === kind).length
  const filters: { value: Filter; label: string }[] = [
    { value: 'all', label: `Tudo, ${todo.length}` },
    { value: 'guide', label: `Guias a pagar, ${count('guide')}` },
    { value: 'document', label: `A enviar, ${count('document')}` },
    { value: 'approval', label: `Aprovar, ${count('approval')}` },
  ]
  const options = filters.filter((o) => o.value === 'all' || count(o.value) > 0)
  // The last item of a kind may be done while it is the one filtered: back to everything
  const active: Filter = options.some((o) => o.value === filter) ? filter : 'all'
  const shown = todo.filter((t) => active === 'all' || t.kind === active)
  const unread = conversationsQuery.data?.items.filter((c) => c.unread > 0) ?? []
  // Nothing goes on in a closed company: its processes are in "Processos"
  const processes = readOnly ? [] : processesQuery.data?.filter(isProcessOpen) ?? []

  return (
    <PortalPage
      band
      title={readOnly ? 'Só para consulta' : todo.length === 0 ? 'Tudo em dia' : todo.length === 1 ? '1 item espera você' : `${todo.length} itens esperam você`}
      subtitle={clients.find((c) => c.id === clientId)?.name}
    >
      <LoadNotice queries={[['as conversas', conversationsQuery], ['os processos', processesQuery]]} />
      <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:gap-6">
        <div className="flex min-w-0 flex-1 flex-col gap-4">
          {readOnly ? (
            <Empty icon={<Archive size={44} />} title="O histórico continua aqui">Documentos, conversas, processos e solicitações desta empresa estão no menu.</Empty>
          ) : todo.length === 0 ? (
            <Empty icon={<CheckCheck size={44} />} title="Nada esperando você agora">Quando o escritório enviar uma guia ou pedir um documento, aparece aqui.</Empty>
          ) : (
            <>
              {options.length > 2 && <ChoiceGroup label="Mostrar" variant="pills" value={active} onChange={setFilter} options={options} />}
              <ul aria-label="O que fazer" className="divide-y divide-border rounded-lg bg-surface px-4 py-1">
                {shown.map((t) => <li key={`${t.kind}-${t.id}`}><TodoRow item={t} /></li>)}
              </ul>
            </>
          )}
        </div>

        <div className="flex flex-col gap-5 lg:w-[340px] lg:shrink-0 empty:hidden">
          {unread.length > 0 && (
            <Panel title="Mensagens novas">
              {unread.slice(0, SHOWN_ASIDE).map((c) => (
                <Row
                  key={`${c.kind}-${c.id}`}
                  to={`/portal/conversations?${c.kind}=${c.id}`}
                  lead={<Avatar name={c.lastMessage?.authorName ?? c.title} />}
                  title={c.title}
                  detail={c.lastMessage && <span className="line-clamp-2">{c.lastMessage.authorName}: {c.lastMessage.content}</span>}
                />
              ))}
            </Panel>
          )}
          {newDocuments.length > 0 && (
            <Panel title="Chegou do escritório">
              {newDocuments.map((d) => (
                <Row key={d.id} to={`/portal/documents/${d.id}`} lead={<FileText size={24} aria-hidden className="shrink-0 text-accent" />} title={d.title} detail={new Date(d.createdAt).toLocaleDateString('pt-BR')} />
              ))}
            </Panel>
          )}
          {processes.length > 0 && (
            <Panel title="Processos em andamento">
              {processes.slice(0, SHOWN_ASIDE).map((p) => (
                <Row key={p.id} to={`/portal/board/${p.id}`} title={p.title} detail={<><span className="mb-2 block">{processStage(p)}</span><ProgressBar value={processProgress(p)} /></>} />
              ))}
              {processes.length > SHOWN_ASIDE && <Row to="/portal/board" title={`Ver os ${processes.length} processos`} />}
            </Panel>
          )}
        </div>
      </div>
    </PortalPage>
  )
}
