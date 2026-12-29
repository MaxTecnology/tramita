import { useEffect, useRef } from 'react'
import { AppState } from 'react-native'
import { focusManager, QueryClient, queryOptions, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError, appVersion, platform, send } from '@/lib/api'
import { request, useSession } from '@/lib/session'

export interface TodoItem {
  kind: 'guide' | 'document' | 'approval'
  id: string
  title: string
  taskTitle: string | null
  dueDate: string | null
  amount: string | null
  rejectionReason: string | null
}
export interface PortalHome { todo: TodoItem[]; newDocuments: { id: string; title: string; createdAt: string }[] }

// Worth another try: the answer never came, or the server failed. A refusal is final
const isPassing = (error: Error) => error instanceof ApiError && (error.status === null || error.status >= 500)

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
export function useCompanies(accountId: string) {
  return useQuery({ queryKey: [accountId, 'companies'], queryFn: () => request<{ id: string; name: string }[]>(accountId, '/portal/clients') })
}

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
