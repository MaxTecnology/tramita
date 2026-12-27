import { useEffect, useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, MessageSquare } from 'lucide-react'
import { ChoiceGroup } from '@/components/ui/choice-group'
import { LoadError } from '@/components/ui/load-error'
import { Comments } from '@/components/shared/Comments'
import { LIST_KEY, notificationsApi, timeAgo, UNREAD_KEY } from '@/components/shared/notifications'
import { Avatar, CountBadge, Empty, PortalPage, Row } from '@/components/portal/ui'
import { usePortalConversations, type Conversation } from '@/components/portal/data'
import { useAuth } from '@/hooks/useAuth'
import { cn } from '@/lib/utils'
import { usePortalClient } from './Layout'

function where(c: Conversation): string {
  const month = c.competence ? `, ${c.competence.slice(5, 7)}/${c.competence.slice(0, 4)}` : ''
  return `${c.kind === 'request' ? 'Solicitação' : c.process ?? c.departmentName}${month}`
}

const placeLabel = (c: Conversation) => (c.kind === 'request' ? 'Ver solicitação' : c.process ? 'Ver processo' : 'Ver documentos pedidos')

// Text another page wrote for the person to send ("Pedir guia atualizada")
function draftOf(state: unknown): string {
  return state && typeof state === 'object' && 'draft' in state && typeof state.draft === 'string' ? state.draft : ''
}

export default function PortalConversations() {
  const { clientId } = usePortalClient()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const location = useLocation()
  const [params] = useSearchParams()
  const taskId = params.get('task') ?? undefined
  const requestId = taskId ? undefined : params.get('request') ?? undefined
  const openId = taskId ?? requestId
  // The conversation the page was opened with may have no message yet, so it is asked for by id
  const [asked, setAsked] = useState({ taskId, requestId })
  const query = usePortalConversations(clientId, asked)
  const [filter, setFilter] = useState<'all' | 'unread'>('all')

  const items = query.data?.items ?? []
  const unread = items.filter((c) => c.unread > 0)
  // The last unread one was just read: back to everything
  const active = unread.length > 0 ? filter : 'all'
  const shown = active === 'unread' ? items.filter((c) => c.unread > 0 || c.id === openId) : items
  const open = items.find((c) => c.id === openId && (c.kind === 'task') === !!taskId)

  // One chosen in the list leaves it when its only message is removed: asked for by id from then on
  const missing = !!query.data && !!openId && !open && openId !== (asked.taskId ?? asked.requestId)
  useEffect(() => { if (missing) setAsked({ taskId, requestId }) }, [missing])
  // After the last unread one is read, a new message doesn't bring the filter back by itself
  const allRead = !!query.data && unread.length === 0
  useEffect(() => { if (allRead) setFilter('all') }, [allRead])

  // Opening it reads the office messages; one arriving while it is open is read too
  const toRead = !!open && open.unread > 0
  useEffect(() => {
    if (!open || !toRead) return
    void (open.kind === 'task' ? notificationsApi.readByTask(open.id) : notificationsApi.readByRequest(open.id))
      .then(() => {
        for (const queryKey of [['portal-conversations'], ['portal-home'], ['portal-requests-month'], UNREAD_KEY, LIST_KEY]) queryClient.invalidateQueries({ queryKey })
      })
      .catch(() => undefined) // stays unread, and is tried again the next time it opens
  }, [open?.id, toRead])

  const list = (
    <div className={cn('flex flex-col gap-3 lg:w-[340px] lg:shrink-0', openId && 'hidden lg:flex')}>
      {unread.length > 0 && (
        <ChoiceGroup label="Mostrar" variant="pills" value={active} onChange={setFilter} options={[{ value: 'all', label: 'Todas' }, { value: 'unread', label: `Não lidas, ${unread.length}` }]} />
      )}
      <ul aria-label="Conversas" className="rounded-lg bg-surface px-4 py-2">
        {shown.map((c) => (
          <li key={`${c.kind}-${c.id}`}>
            <Row
              to={`/portal/conversations?${c.kind}=${c.id}`}
              current={c.id === openId}
              lead={<Avatar name={c.lastMessage?.authorName ?? c.departmentName} />}
              title={c.title}
              detail={(
                <>
                  <span className="block truncate">{c.lastMessage ? `${c.lastMessage.authorName}: ${c.lastMessage.content}` : 'Nenhuma mensagem ainda'}</span>
                  <span className="block text-[13px]">{where(c)}{c.lastMessage && `, ${timeAgo(c.lastMessage.createdAt)}`}</span>
                </>
              )}
              right={c.unread > 0 ? <><span className="sr-only">{c.unread} não lidas</span><CountBadge>{c.unread}</CountBadge></> : <span />}
            />
          </li>
        ))}
      </ul>
      {query.data?.hasMore && <p className="px-1 text-sm text-muted-foreground">Aqui estão as mais recentes. As antigas continuam na tarefa ou na solicitação de cada uma.</p>}
    </div>
  )

  return (
    <PortalPage title="Conversas" subtitle={`Tudo o que você conversa com ${user?.orgName ?? 'o escritório'}, em um lugar só`}>
      {query.isLoadingError ? (
        <LoadError what="as conversas" query={query} />
      ) : !query.data ? (
        <p className="text-sm text-muted-foreground">Carregando...</p>
      ) : items.length === 0 && !openId ? (
        <Empty icon={<MessageSquare size={44} />} title="Nenhuma conversa ainda">Para falar com o escritório, abra um documento pedido, um processo ou uma solicitação.</Empty>
      ) : (
        <div className="flex flex-col gap-5 lg:flex-row lg:items-start">
          {items.length > 0 && list}
          <div className={cn('min-w-0 flex-1 rounded-lg bg-surface p-4 md:p-5', !openId && 'hidden lg:block')}>
            {openId && (
              <Link to="/portal/conversations" className="mb-2 inline-flex min-h-8 items-center gap-1.5 text-sm font-bold text-accent hover:underline lg:hidden">
                <ArrowLeft size={16} aria-hidden /> Todas as conversas
              </Link>
            )}
            {open ? (
              <>
                <div className="mb-4 flex flex-wrap items-start justify-between gap-2 border-b border-border pb-3">
                  <div className="min-w-0">
                    <h2 className="break-words text-[17px] font-bold text-foreground">{open.title}</h2>
                    <p className="text-sm text-muted-foreground">{where(open)}</p>
                  </div>
                  <Link to={open.link} className="inline-flex min-h-8 items-center text-sm font-bold text-accent hover:underline">{placeLabel(open)}</Link>
                </div>
                <Comments key={open.id} entityType={open.kind} entityId={open.id} currentUserId={clientId} role="CLIENT" initialContent={open.id === (asked.taskId ?? asked.requestId) ? draftOf(location.state) : ''} />
              </>
            ) : (
              <p className="py-14 text-center text-sm text-muted-foreground">{openId ? 'Conversa não encontrada.' : 'Escolha uma conversa.'}</p>
            )}
          </div>
        </div>
      )}
    </PortalPage>
  )
}
