import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError } from '@/lib/api'
import { useLasting } from '@/lib/lasting'
import { useCompany } from '@/lib/queries'
import { request } from '@/lib/session'

export type Kind = 'task' | 'request'
export interface Conversation {
  kind: Kind
  id: string
  title: string
  departmentName: string
  competence: string | null // "2026-12"
  process: string | null
  unread: number
  link: string // of the portal
  lastMessage: { content: string; authorName: string; fromClient: boolean; createdAt: string } | null
}
export interface Message {
  id: string
  content: string | null // null: removed
  authorType: 'USER' | 'CLIENT'
  createdAt: string
  deletedAt: string | null
  user: { name: string } | null
  client: { name: string } | null
}

// With the conversation open, an answer of the office shows up by itself. Stops while the app is away
const EVERY_MS = 15_000
// The list and the count on the tab, for who has no notifications
const LIST_EVERY_MS = 60_000
export const MAX_MESSAGE = 4000

export function whereOf(c: Conversation): string {
  const place = c.kind === 'request' ? 'Solicitação' : c.process ?? c.departmentName
  return c.competence ? `${place}, ${c.competence.slice(5, 7)}/${c.competence.slice(0, 4)}` : place
}

// open: one that may still have no message, brought along by its id. watch: asks by itself; the tab does it for the list
export function useConversations(accountId: string, clientId: string | undefined, open?: { kind: Kind; id: string }, watch = !!open) {
  const include: Record<string, string> = open ? { [open.kind === 'task' ? 'taskId' : 'requestId']: open.id } : {}
  return useQuery({
    queryKey: [accountId, 'conversations', clientId, include],
    queryFn: () => request<{ items: Conversation[]; hasMore: boolean }>(accountId, '/portal/conversations', { params: { clientId: clientId ?? '', ...include } }),
    enabled: !!clientId,
    refetchInterval: watch && LIST_EVERY_MS,
  })
}

// For the tab: conversations of the company on screen with something not read yet
export function useUnread(accountId: string): number {
  const { company } = useCompany(accountId)
  return useConversations(accountId, company?.id, undefined, true).data?.items.filter((c) => c.unread > 0).length ?? 0
}

const pathOf = (kind: Kind, id: string) => `/${kind === 'task' ? 'tasks' : 'requests'}/${encodeURIComponent(id)}/comments`
const removalOf = (kind: Kind, messageId: string) => `/${kind === 'task' ? 'comments' : 'request-comments'}/${encodeURIComponent(messageId)}`
const keyOf = (accountId: string, kind: Kind, id: string) => [accountId, 'messages', kind, id]

// seen: the conversation is what the person has in front of them
// current: the list was asked for after it came to the front. One from before may lack what the office has just written
export function useMessages(accountId: string, kind: Kind, id: string, seen: boolean) {
  const queries = useQueryClient()
  const [before, setBefore] = useState<number | null>(null)
  const query = useQuery({ queryKey: keyOf(accountId, kind, id), queryFn: () => request<Message[]>(accountId, pathOf(kind, id)), refetchInterval: seen && EVERY_MS })
  // isFetching: draws again when an answer comes, even one equal to the last
  const { data, error, isPending, isFetching: _drawn, refetch } = query
  const answers = queries.getQueryState(keyOf(accountId, kind, id))?.dataUpdateCount ?? 0
  useEffect(() => {
    setBefore(seen ? (queries.getQueryState(keyOf(accountId, kind, id))?.dataUpdateCount ?? 0) : null)
    if (seen) void refetch()
  }, [seen, accountId, kind, id, queries, refetch])
  return { data, error, isPending, refetch, current: seen && before !== null && answers > before }
}

function useRefresh(accountId: string, kind: Kind, id: string) {
  const queries = useQueryClient()
  return () => {
    void queries.invalidateQueries({ queryKey: [accountId, 'conversations'] })
    // Answering what the office asked puts the request back under evaluation
    if (kind === 'request') void queries.invalidateQueries({ queryKey: [accountId, 'requests'] })
    return queries.invalidateQueries({ queryKey: keyOf(accountId, kind, id) })
  }
}

export function useSendMessage(accountId: string, kind: Kind, id: string, shown: Message[] | undefined, sent: () => void) {
  const refresh = useRefresh(accountId, kind, id)
  return useLasting([accountId, 'message', kind, id], {
    run: async (content: string) => {
      try {
        await request(accountId, pathOf(kind, id), { method: 'POST', body: { content } })
      } catch (error) {
        // No answer, or a failure after writing it: the message may be there, and sending it again would write it twice.
        // Without the list from before there is nothing to compare with
        if (!shown || !(error instanceof ApiError) || (error.status !== null && error.status < 500)) throw error
        const known = new Set(shown.map((m) => m.id))
        const now = await request<Message[]>(accountId, pathOf(kind, id)).catch(() => [])
        if (!now.some((m) => !known.has(m.id) && m.authorType === 'CLIENT' && m.content === content)) throw error
      }
    },
    done: () => { sent(); return refresh() },
    failed: () => { void refresh() },
  })
}

export function useRemoveMessage(accountId: string, kind: Kind, id: string) {
  const refresh = useRefresh(accountId, kind, id)
  return useMutation({
    mutationFn: (messageId: string) => request(accountId, removalOf(kind, messageId), { method: 'DELETE' }),
    onSettled: () => { void refresh() },
  })
}

// What the office wrote is on screen: read. Asked again when another message arrives; a failure stays unread until then
export function useMarkRead(accountId: string, kind: Kind, id: string, unread: number, messages: Message[] | undefined, seen: boolean): void {
  const queries = useQueryClient()
  const newest = messages?.filter((m) => m.authorType === 'USER').at(-1)?.id
  const done = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!seen || !newest || (done.current === newest && unread === 0)) return
    const first = done.current === undefined
    done.current = newest
    // Opened with nothing unread
    if (first && unread === 0) return
    const [path, body] = kind === 'task' ? ['/notifications/read-by-task', { taskId: id }] as const : ['/notifications/read-by-request', { requestId: id }] as const
    request(accountId, path, { method: 'POST', body })
      .then(() => {
        void queries.invalidateQueries({ queryKey: [accountId, 'conversations'] })
        void queries.invalidateQueries({ queryKey: [accountId, 'home'] })
        void queries.invalidateQueries({ queryKey: [accountId, 'notices'] })
        void queries.invalidateQueries({ queryKey: [accountId, 'sending'] })
      })
      .catch(() => undefined)
  }, [accountId, kind, id, newest, unread, seen, queries])
}
