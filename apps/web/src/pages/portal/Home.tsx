import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Receipt, Send, LayoutGrid, CalendarClock, MessageSquare, FileCheck } from 'lucide-react'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import { formatBRL } from '@/lib/money'
import { formatDateOnlyUTC, isPastDateOnlyUTC } from '@/lib/dates'
import { usePortalClient } from './Layout'
import { LoadError } from '@/components/ui/load-error'

interface PortalHome {
  unpaidGuides: { count: number; overdueCount: number }
  documentsToSend: number
  processesInProgress: number
  unreadMessages: { count: number; link: string | null }
  pendingApprovals: number
  pendingApprovalLink: string | null
  dueThisWeek: { kind: 'guide' | 'request'; id: string; title: string; dueDate: string; amount?: string }[]
}

export default function PortalHomePage() {
  const { clientId } = usePortalClient()
  const dataQuery = useQuery<PortalHome>({
    queryKey: ['portal-home', clientId],
    queryFn: () => api.get('/portal/home', { params: { clientId } }).then((r) => r.data),
    enabled: !!clientId,
  })
  const { data, isLoading } = dataQuery

  if (dataQuery.isLoadingError) return <LoadError what="o resumo" query={dataQuery} />
  if (isLoading || !data) return <div className="p-6 text-sm text-muted-foreground">Carregando...</div>

  const cards: { to: string; icon: typeof Receipt; label: string; value: number; hint: string | null; tone: string; hintTone?: string }[] = [
    {
      to: '/portal/documents?situacao=a-pagar',
      icon: Receipt,
      label: 'Guias a pagar',
      value: data.unpaidGuides.count,
      hint: data.unpaidGuides.overdueCount > 0 ? `${data.unpaidGuides.overdueCount} vencida${data.unpaidGuides.overdueCount > 1 ? 's' : ''}` : null,
      tone: data.unpaidGuides.overdueCount > 0 ? 'border-danger-text' : 'border-warning-text',
    },
    { to: '/portal/send', icon: Send, label: 'Documentos a enviar', value: data.documentsToSend, hint: null, tone: 'border-accent-hover' },
    { to: '/portal/board', icon: LayoutGrid, label: 'Processos em andamento', value: data.processesInProgress, hint: null, tone: 'border-success-text' },
    // Goes straight to the oldest unread conversation
    {
      to: data.unreadMessages.link ?? '/portal/send',
      icon: MessageSquare,
      label: 'Mensagens do escritório',
      value: data.unreadMessages.count,
      hint: data.unreadMessages.count > 0 ? (data.unreadMessages.count > 1 ? 'conversas não lidas' : 'conversa não lida') : null,
      tone: data.unreadMessages.count > 0 ? 'border-info-text' : 'border-border',
      hintTone: 'text-info-text',
    },
  ]

  return (
    <div className="p-4 md:p-6 space-y-5">
      <h1 className="text-lg md:text-xl font-bold text-foreground">Início</h1>

      {/* Takes priority over the other cards: the office is waiting on the client */}
      {data.pendingApprovals > 0 && (
        <Link
          to={data.pendingApprovalLink ?? '/portal/send'}
          className="flex items-center gap-3 rounded-lg border-l-4 border-warning-text bg-warning-bg p-4 shadow-sm hover:opacity-90"
        >
          <FileCheck size={22} className="text-warning-text flex-shrink-0" />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-warning-text">Aguardando sua aprovação</p>
            <p className="text-xs text-warning-text">
              {data.pendingApprovals === 1 ? 'O escritório enviou 1 arquivo para você aprovar' : `O escritório enviou ${data.pendingApprovals} arquivos para você aprovar`}
            </p>
          </div>
          <span className="ml-auto text-3xl font-bold text-warning-text">{data.pendingApprovals}</span>
        </Link>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {cards.map(({ to, icon: Icon, label, value, hint, tone, hintTone }) => (
          <Link key={label} to={to} className={cn('rounded-lg border-l-4 bg-surface p-4 shadow-sm hover:bg-neutral-bg', tone)}>
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Icon size={16} />
              {label}
            </div>
            <p className="mt-1 text-3xl font-bold text-foreground">{value}</p>
            {hint && <p className={cn('text-xs font-medium', hintTone ?? 'text-danger-text')}>{hint}</p>}
          </Link>
        ))}
      </div>

      <section className="rounded-lg bg-surface p-4 shadow-sm">
        <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-foreground">
          <CalendarClock size={16} />
          Vencendo esta semana
        </h2>
        {data.dueThisWeek.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nada vencendo nos próximos 7 dias.</p>
        ) : (
          <ul className="divide-y divide-border">
            {data.dueThisWeek.map((item) => {
              const overdue = isPastDateOnlyUTC(item.dueDate, new Date())
              return (
                <li key={`${item.kind}-${item.id}`}>
                  <Link
                    to={item.kind === 'guide' ? `/portal/documents/${item.id}` : '/portal/send'}
                    className="flex items-center justify-between gap-3 py-2 hover:bg-neutral-bg"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm text-foreground">{item.title}</p>
                      <p className="text-xs text-muted-foreground">{item.kind === 'guide' ? 'Guia a pagar' : 'Documento a enviar'}</p>
                    </div>
                    <div className="text-right">
                      {item.amount && <p className="text-sm font-semibold text-foreground">{formatBRL(item.amount)}</p>}
                      <p className={cn('text-xs', overdue ? 'font-medium text-danger-text' : 'text-muted-foreground')}>
                        {overdue ? 'Venceu' : 'Vence'} {formatDateOnlyUTC(item.dueDate)}
                      </p>
                    </div>
                  </Link>
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}
