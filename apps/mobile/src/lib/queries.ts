import { useEffect, useRef } from 'react'
import { AppState } from 'react-native'
import { focusManager, keepPreviousData, QueryClient, queryOptions, useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { appVersion, isPassing, platform, send } from '@/lib/api'
import { discard, type Picked } from '@/lib/files'
import { request, useSession } from '@/lib/session'

export interface TodoItem {
  kind: 'guide' | 'document' | 'approval'
  id: string
  title: string
  taskTitle: string | null
  dueDate: string | null
  amount: string | null
  rejectionReason: string | null
  // Where it is in the portal
  link?: string
}
export interface PortalHome { todo: TodoItem[]; documentsToSendInProcesses: number; newDocuments: { id: string; title: string; createdAt: string }[] }

export const createQueryClient = () => new QueryClient({
  defaultOptions: { queries: { retry: (count, error) => count < 2 && isPassing(error), staleTime: 30_000 } },
})

// Coming back to the app refreshes what is on screen
export function useRefreshOnReturn(): void {
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => focusManager.setFocused(next === 'active'))
    return () => subscription.remove()
  }, [])
}

// However an access leaves the phone, what it brought leaves the memory
export function useForgetWhoLeft(): void {
  const queries = useQueryClient()
  const { accounts } = useSession()
  const before = useRef(accounts)
  useEffect(() => {
    for (const { id } of before.current) if (!accounts.some((a) => a.id === id)) queries.removeQueries({ queryKey: [id] })
    before.current = accounts
  }, [accounts, queries])
}

// Every key starts with the access in use: what one office sent never shows under another
// closed: the office deactivated it, and its history is only read. An older API does not say it
export interface Company { id: string; name: string; closed?: boolean }
export const companiesOf = (accountId: string) => queryOptions({
  queryKey: [accountId, 'companies'], queryFn: () => request<Company[]>(accountId, '/portal/clients'), enabled: accountId !== '',
})
export const useCompanies = (accountId: string) => useQuery(companiesOf(accountId))

export const useIsClosed = (accountId: string, clientId: string | undefined): boolean => !!useCompanies(accountId).data?.find((c) => c.id === clientId)?.closed

// The company on screen: the one chosen or, if the person no longer has it, the first
export function useCompany(accountId: string) {
  const query = useCompanies(accountId)
  const chosen = useSession().accounts.find((a) => a.id === accountId)?.companyId
  const companies = query.data ?? []
  return { query, companies, company: companies.find((c) => c.id === chosen) ?? companies[0] }
}

const homeOf = (accountId: string, clientId: string | undefined) => queryOptions({
  queryKey: [accountId, 'home', clientId],
  queryFn: () => request<PortalHome>(accountId, '/portal/home', { params: { clientId: clientId ?? '' } }),
  enabled: !!clientId,
})
export const useHome = (accountId: string, clientId: string | undefined) => useQuery(homeOf(accountId, clientId))

// How much waits in each company. Without an answer, or with one that could not be refreshed, it is unknown: never zero
export function useWaiting(accountId: string, companies: { id: string }[]): Record<string, { count: number | undefined; failed: boolean }> {
  const homes = useQueries({ queries: companies.map((c) => homeOf(accountId, c.id)) })
  return Object.fromEntries(companies.map((c, i) => [c.id, { count: homes[i]?.isError ? undefined : homes[i]?.data?.todo.length, failed: homes[i]?.isError ?? false }]))
}

export interface PortalDocument {
  id: string
  title: string
  dueDate: string | null
  status: 'SENT' | 'VIEWED' | 'DOWNLOADED' | 'EXPIRED'
  competence: string | null
  requiresPayment: boolean
  amount: string | null
  paidAt: string | null
  paidAmount: string | null
  fileUpdatedAt: string | null
  departmentName: string
}
export interface PortalDocumentDetail extends PortalDocument {
  number: string
  clientId: string
  // null: the client does not see the task this document came from
  conversationTaskId: string | null
  content: string | null
  attachment: { filename: string } | null
  paymentProof: { filename: string } | null
  paidBy: { name: string } | null
  events: { type: string; actorName: string | null; detail: string | null; createdAt: string }[]
}
// Only what was filled in: the names are the ones of GET /portal/protocols
export interface DocumentFilters { search?: string; competence?: string; departmentId?: string; paymentStatus?: 'unpaid' | 'paid' }

// The previous list stays while the next one loads: the screen is mounted again for each company, so it never is of another
export function useDocuments(accountId: string, clientId: string, filters: DocumentFilters) {
  return useQuery({
    queryKey: [accountId, 'documents', clientId, filters],
    queryFn: () => request<PortalDocument[]>(accountId, '/portal/protocols', { params: { clientId, ...filters } }),
    placeholderData: keepPreviousData,
  })
}
export function useDepartments(accountId: string, clientId: string) {
  return useQuery({
    queryKey: [accountId, 'departments', clientId],
    queryFn: () => request<{ id: string; name: string }[]>(accountId, '/portal/departments', { params: { clientId } }),
  })
}

const pathOf = (id: string) => `/portal/protocols/${encodeURIComponent(id)}`
// The screens that show documents in a list
const refreshLists = (queries: QueryClient, accountId: string) => {
  void queries.invalidateQueries({ queryKey: [accountId, 'documents'] })
  void queries.invalidateQueries({ queryKey: [accountId, 'home'] })
}
// Opening it tells the office it was seen, and a failure may mean it was cancelled: the lists are asked again
export function useDocument(accountId: string, id: string) {
  const queries = useQueryClient()
  const query = useQuery({ queryKey: [accountId, 'document', id], queryFn: () => request<PortalDocumentDetail>(accountId, pathOf(id)) })
  const { dataUpdatedAt, errorUpdatedAt } = query
  useEffect(() => {
    if (dataUpdatedAt > 0 || errorUpdatedAt > 0) refreshLists(queries, accountId)
  }, [accountId, dataUpdatedAt, errorUpdatedAt, queries])
  return query
}

// null: undo. Asked again even after an error: the answer may have been lost after the server had done it
export function usePayment(accountId: string, id: string) {
  const queries = useQueryClient()
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const refresh = () => {
    // Here too: the person may have left the document before the answer
    refreshLists(queries, accountId)
    return queries.invalidateQueries({ queryKey: [accountId, 'document', id] })
  }
  return useMutation({
    mutationFn: (paid: { amount: string; proof?: Picked } | null) =>
      request(accountId, `${pathOf(id)}/pay`, paid ? { method: 'POST', body: { amount: paid.amount }, file: paid.proof } : { method: 'DELETE' }),
    onSuccess: (_data, paid) => {
      if (paid?.proof) discard(paid.proof)
      return refresh()
    },
    onError: (_error, paid) => {
      // Nobody is there to try again
      if (paid?.proof && !mounted.current) discard(paid.proof)
      void refresh()
    },
  })
}
// The address of the file, good for one hour. Asking for it enters the history, and finds out about one that was cancelled
export function useFile(accountId: string, id: string, open: (url: string) => Promise<unknown>) {
  const queries = useQueryClient()
  return useMutation({
    mutationFn: async () => { await open((await request<{ url: string }>(accountId, `${pathOf(id)}/download`)).url) },
    onSettled: () => { void queries.invalidateQueries({ queryKey: [accountId, 'document', id] }) },
  })
}

// The link of the logo lasts one hour: renewed well before that
export function useOffice(accountId: string) {
  return useQuery({
    queryKey: [accountId, 'office'],
    queryFn: () => request<{ name: string; logoUrl: string | null }>(accountId, '/portal/office'),
    staleTime: 30 * 60_000,
    refetchInterval: 30 * 60_000,
  })
}

// Unknown (no internet) counts as supported: this question never keeps anyone out
export function useIsSupported(): boolean {
  const { data } = useQuery({
    queryKey: ['version'],
    queryFn: () => send<{ supported: boolean }>('/auth/app/version', { params: { platform, version: appVersion } }),
    staleTime: 60 * 60_000,
  })
  return data?.supported ?? true
}
