import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import type { Href, useRouter } from 'expo-router'
import { processPlace } from '@/lib/processes'
import { companiesOf } from '@/lib/queries'
import { requestPlace } from '@/lib/requests'
import { sendPlace } from '@/lib/sending'
import { chooseCompany, request } from '@/lib/session'

export interface InboxNotice {
  id: string
  type: string
  title: string
  body: string
  link: string // of the portal
  clientId: string | null
  taskId: string | null
  requestId: string | null
  readAt: string | null
  createdAt: string
}
export type NoticeFilter = 'all' | 'unread' | 'read'

// The count on the bell, for who has no notifications on the phone
const COUNT_EVERY_MS = 60_000

export function useNotices(accountId: string, status: NoticeFilter) {
  return useInfiniteQuery({
    queryKey: [accountId, 'notices', 'list', status],
    queryFn: ({ pageParam }) => request<{ items: InboxNotice[]; nextCursor: string | null }>(accountId, '/notifications', { params: { status, limit: '30', ...(pageParam && { cursor: pageParam }) } }),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  })
}
export function useUnreadNotices(accountId: string): number {
  return useQuery({ queryKey: [accountId, 'notices', 'unread'], queryFn: () => request<{ count: number }>(accountId, '/notifications/unread-count'), refetchInterval: COUNT_EVERY_MS }).data?.count ?? 0
}

const refresh = (queries: QueryClient, accountId: string) => queries.invalidateQueries({ queryKey: [accountId, 'notices'] })
const mark = (accountId: string, id: string, read: boolean) => request(accountId, `/notifications/${encodeURIComponent(id)}/${read ? 'read' : 'unread'}`, { method: 'POST' })

export function useMarkNotice(accountId: string) {
  const queries = useQueryClient()
  return useMutation({ mutationFn: ({ id, read }: { id: string; read: boolean }) => mark(accountId, id, read), onSettled: () => refresh(queries, accountId) })
}
export function useReadAll(accountId: string) {
  const queries = useQueryClient()
  return useMutation({ mutationFn: () => request(accountId, '/notifications/read-all', { method: 'POST' }), onSettled: () => refresh(queries, accountId) })
}

// What a notice says about where it happened. The one of the phone comes from outside: anything may be missing
export interface NoticePlace { id?: string; type?: string; link?: string; clientId?: string | null; taskId?: string | null; requestId?: string | null }

// null: nothing of its own to open, the first screen. Only the addresses of the portal that the app knows
function placeOf(n: NoticePlace): Href | null {
  if (n.clientId && n.taskId && n.type?.startsWith('TASK_COMMENT')) return { pathname: '/conversation/[id]', params: { id: n.taskId, kind: 'task', clientId: n.clientId } }
  if (n.clientId && n.requestId && n.type?.startsWith('REQUEST_COMMENT')) return { pathname: '/conversation/[id]', params: { id: n.requestId, kind: 'request', clientId: n.clientId } }
  const document = /^\/portal\/documents\/([\w-]+)$/.exec(n.link ?? '')?.[1]
  if (document) return { pathname: '/document/[id]', params: { id: document } }
  const task = processPlace(n.link)
  if (task) return { pathname: '/process/[id]/[task]', params: task }
  const process = /^\/portal\/board\/([\w-]+)$/.exec(n.link ?? '')?.[1]
  if (process) return { pathname: '/process/[id]', params: { id: process } }
  const from = requestPlace(n.link)
  return from ? { pathname: '/requests', params: { request: from } } : null
}

// Changing to one the person no longer has would lose the choice of the one in use. Asked again when it is not in the list:
// it may have been given just now
async function isMine(queries: QueryClient, accountId: string, clientId: string): Promise<boolean> {
  const companies = companiesOf(accountId)
  const has = (list: { id: string }[] | undefined) => !!list?.some((c) => c.id === clientId)
  return has(queries.getQueryData(companies.queryKey)) || has(await queries.fetchQuery({ ...companies, staleTime: 0, retry: false }).catch(() => undefined))
}

// Marks it as read, changes to its company and opens what it is about. A mark that fails never holds the person
export async function openNotice(router: ReturnType<typeof useRouter>, queries: QueryClient, accountId: string, n: NoticePlace): Promise<void> {
  if (n.id) mark(accountId, n.id, true).then(() => refresh(queries, accountId)).catch(() => undefined)
  // What is on the phone may be from before it
  void queries.invalidateQueries({ queryKey: [accountId] })
  if (n.clientId && await isMine(queries, accountId, n.clientId)) await chooseCompany(accountId, n.clientId)
  const asked = sendPlace(n.link)
  const place = placeOf(n)
  if (place) router.push(place)
  else router.dismissTo(asked ? { pathname: '/send', params: asked } : '/')
}
