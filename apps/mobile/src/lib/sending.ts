import { useEffect } from 'react'
import { useIsFocused } from 'expo-router'
import { useMutation, useQuery, useQueryClient, useMutationState } from '@tanstack/react-query'
import { setDraft } from '@/lib/drafts'
import type { Picked } from '@/lib/files'
import { request } from '@/lib/session'
import { dropUpload, prepare, sendUpload, useUpload } from '@/lib/uploads'

export type AskedStatus = 'PENDING' | 'UPLOADED' | 'APPROVED' | 'REJECTED' | 'NOT_APPLICABLE'
export interface Asked {
  id: string
  taskId: string
  name: string
  status: AskedStatus
  rejectionReason: string | null
  fileName: string | null
  fileUrl: string | null
  fileSize: number | null
  uploadedAt: string | null
  // The API says whether it may still be replaced or taken back
  clientCanChange: boolean
}
export interface Approval {
  id: string
  title: string
  message: string | null
  status: 'PENDING' | 'APPROVED' | 'CHANGES_REQUESTED' | 'CLOSED_BY_OFFICE'
  decidedAt: string | null
  decisionNote: string | null
  decidedByName: string | null
  taskClosed: boolean
  fileName: string
  fileUrl: string
}
export interface TaskAsking { taskId: string; title: string; departmentName: string; closed: boolean; requests: Asked[]; approvals: Approval[]; unreadMessages: number }

// The addresses of the files last one hour
const LINKS_MS = 30 * 60_000
const monthKey = (accountId: string, clientId: string, competence: string) => [accountId, 'sending', clientId, competence]

export function useMonths(accountId: string, clientId: string) {
  return useQuery({
    queryKey: [accountId, 'sending', clientId, 'months'],
    queryFn: () => request<{ competence: string; pending: number }[]>(accountId, '/portal/document-requests/months', { params: { clientId } }),
  })
}

const readMonth = (accountId: string, clientId: string, competence: string) =>
  request<{ tasks: TaskAsking[] }>(accountId, '/portal/document-requests', { params: { clientId, competence } })
// One of them, read now: to know whether a file arrived
export const readAskedIn = async (accountId: string, clientId: string, competence: string, id: string) =>
  (await readMonth(accountId, clientId, competence)).tasks.flatMap((t) => t.requests).find((r) => r.id === id)
export function useAskedIn(accountId: string, clientId: string, competence: string | null) {
  return useQuery({
    queryKey: monthKey(accountId, clientId, competence ?? ''),
    queryFn: () => readMonth(accountId, clientId, competence ?? ''),
    enabled: competence !== null,
    refetchInterval: LINKS_MS,
  })
}

// Asked again even after an error: the server may have done it, or the office may have changed it meanwhile
function useRefresh(accountId: string) {
  const queries = useQueryClient()
  return () => {
    void queries.invalidateQueries({ queryKey: [accountId, 'home'] })
    void queries.invalidateQueries({ queryKey: [accountId, 'process'] })
    return queries.invalidateQueries({ queryKey: [accountId, 'sending'] })
  }
}

// Taken by the server, whatever the office did with it since. The name comes back as it went, however the phone writes the accents
const isThere = (now: Asked | undefined, file: Picked, before: string | null) =>
  !!now?.uploadedAt && now.uploadedAt !== before && now.fileSize === file.size && now.fileName?.normalize('NFC') === file.name.normalize('NFC')

// One document asked by the office: sending, taking back and "nothing to send". open: it still takes a file. readAt: of the list.
// read: asks for it again, now
export function useAsked(accountId: string, asked: Asked, open: boolean, readAt: number, read: () => Promise<Asked | undefined>) {
  const refresh = useRefresh(accountId)
  const path = `/portal/tasks/${encodeURIComponent(asked.taskId)}/documents/requests/${encodeURIComponent(asked.id)}`
  const key = `${accountId}/${asked.id}`
  const upload = useUpload(key, useIsFocused())
  const removing = useMutation({ mutationFn: () => request(accountId, `${path}/file`, { method: 'DELETE' }), onSuccess: refresh, onError: () => { void refresh() } })
  const nothing = useMutation({
    mutationFn: (value: boolean) => request(accountId, `${path}/not-applicable`, { method: value ? 'POST' : 'DELETE' }),
    onSuccess: refresh,
    onError: () => { void refresh() },
  })

  const { file = null, sending = false, tried = false, before = null, sentAt = null } = upload ?? {}
  // Until a newer list comes, the one on the screen would ask for the file again
  const sent = sentAt !== null && readAt < sentAt
  // The list came with it, or the office no longer takes it: there is nothing left to try
  const there = !!file && tried && !sending && isThere(asked, file, before)
  const over = there || (!!file && !sending && !open) || (sentAt !== null && !sent)
  useEffect(() => { if (over) dropUpload(key) }, [over, key])

  // One thing at a time, and the error of the last one only
  const clear = () => {
    dropUpload(key)
    removing.reset()
    nothing.reset()
  }
  return {
    file: over ? null : file,
    sent,
    tried,
    sending,
    busy: sending || removing.isPending || nothing.isPending,
    error: (over ? null : upload?.error) ?? removing.error ?? nothing.error,
    choose: (picked: Picked) => { clear(); prepare(key, accountId, picked, asked.uploadedAt) },
    giveUp: clear,
    send: () => sendUpload(key, {
      send: (picked) => request(accountId, `${path}/upload`, { method: 'POST', file: picked }),
      arrived: async (picked, was) => isThere(await read(), picked, was),
      refresh,
    }),
    remove: () => { clear(); removing.mutate() },
    setNothing: (value: boolean) => { clear(); nothing.mutate(value) },
  }
}

// note null: approves. Otherwise it is what has to be changed
// Read from the mutation cache, not from the screen: an answer on its way, or refused, is still known after changing the tab
export function useDecision(accountId: string, id: string) {
  const refresh = useRefresh(accountId)
  const cache = useQueryClient().getMutationCache()
  const mutationKey = [accountId, 'decision', id]
  const last = useMutationState({ filters: { mutationKey }, select: ({ state }) => ({ sending: state.status === 'pending', error: state.error }) }).at(-1)
  const { mutate } = useMutation({
    mutationKey,
    mutationFn: (note: string | null) => {
      const path = `/portal/approvals/${encodeURIComponent(id)}`
      return request(accountId, note === null ? `${path}/approve` : `${path}/request-changes`, { method: 'POST', body: note === null ? {} : { note } })
    },
    onSuccess: () => { setDraft(`${accountId}/${id}`, null); return refresh() },
    onError: () => { void refresh() },
  })
  const forget = () => { for (const m of cache.findAll({ mutationKey })) if (m.state.status !== 'pending') cache.remove(m) }
  return { sending: last?.sending ?? false, error: last?.error ?? null, send: mutate, forget }
}

// The month on screen when nobody chose one: the current one or, if nothing was asked in it, where something waits
export function firstMonth(months: { competence: string; pending: number }[], now = new Date()): string | null {
  const current = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  return (months.find((m) => m.competence === current) ?? months.find((m) => m.pending > 0) ?? months[0])?.competence ?? null
}

// The portal address of a task that asks for something → the same place in the app. Tasks of a process: null
export function sendPlace(link: string | undefined): { competence: string; task: string } | null {
  const [path, query] = (link ?? '').split('?')
  if (path !== '/portal/send') return null
  const params = new URLSearchParams(query)
  return { competence: params.get('competence') ?? '', task: params.get('task') ?? '' }
}
