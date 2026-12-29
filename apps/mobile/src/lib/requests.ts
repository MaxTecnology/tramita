import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError } from '@/lib/api'
import { setDraft, useDraft } from '@/lib/drafts'
import type { Picked } from '@/lib/files'
import { monthFrom } from '@/lib/format'
import { useLasting } from '@/lib/lasting'
import { request } from '@/lib/session'
import { dropUploads, moveUploads, prepare, sendInTurn, sendUpload, type Way } from '@/lib/uploads'

export type RequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED' | 'NEEDS_INFO'
export interface ClientRequest {
  id: string
  title: string
  description: string | null
  status: RequestStatus
  rejectionReason: string | null
  boardId: string | null
  cancelledByType: 'USER' | 'CLIENT' | null
  cancellationReason: string | null
  createdAt: string
  attachments: { id: string; filename: string; size: number; url: string; createdAt: string }[]
}
export interface Service { kind: 'OS' | 'PROCESS'; id: string; name: string; description: string | null; requiresCompetence: boolean }

// Still being looked at by the office: takes files and can be cancelled
export const isRequestOpen = (r: { status: RequestStatus }) => r.status === 'PENDING' || r.status === 'NEEDS_INFO'

// The addresses of the files last one hour
const LINKS_MS = 30 * 60_000
const read = (accountId: string, clientId: string) => request<ClientRequest[]>(accountId, '/portal/requests', { params: { clientId } })
export function useRequests(accountId: string, clientId: string | undefined) {
  return useQuery({ queryKey: [accountId, 'requests', clientId], queryFn: () => read(accountId, clientId ?? ''), enabled: !!clientId, refetchInterval: LINKS_MS })
}
export function useServices(accountId: string, clientId: string) {
  return useQuery({ queryKey: [accountId, 'services', clientId], queryFn: () => request<Service[]>(accountId, '/portal/services', { params: { clientId } }) })
}
function useRefresh(accountId: string) {
  const queries = useQueryClient()
  return () => {
    void queries.invalidateQueries({ queryKey: [accountId, 'conversations'] })
    return queries.invalidateQueries({ queryKey: [accountId, 'requests'] })
  }
}

export function useCancelRequest(accountId: string, id: string) {
  const refresh = useRefresh(accountId)
  return useLasting([accountId, 'cancel-request', id], {
    run: () => request(accountId, `/portal/requests/${encodeURIComponent(id)}/cancel`, { method: 'PATCH' }),
    done: refresh,
    failed: () => { void refresh() },
  })
}

// The files of a request wait in uploads.ts, each under a key of its own
export const filesOf = (accountId: string, requestId: string) => `${accountId}/request/${requestId}/`
export const filesOfNew = (accountId: string, clientId: string) => `${accountId}/new-request/${clientId}/`
let picked = 0
export const addFile = (prefix: string, accountId: string, file: Picked, before: string | null = null) => prepare(`${prefix}${++picked}`, accountId, file, before)

// One that came after the last there was when it was chosen
export const isAttached = (r: ClientRequest | undefined, file: Picked, before: string | null) =>
  r?.attachments.some((a) => a.createdAt > (before ?? '') && a.size === file.size && a.filename.normalize('NFC') === file.name.normalize('NFC')) ?? false

const wayTo = (accountId: string, clientId: string, requestId: string, refresh: () => unknown): Way => ({
  send: (file) => request(accountId, `/portal/requests/${encodeURIComponent(requestId)}/attachments`, { file }),
  arrived: async (file, before) => isAttached((await read(accountId, clientId)).find((r) => r.id === requestId), file, before),
  refresh,
})
export function useSendAttachment(accountId: string, clientId: string, requestId: string) {
  const refresh = useRefresh(accountId)
  return (key: string) => sendUpload(key, wayTo(accountId, clientId, requestId, refresh))
}

// service: "OS:id", or empty for a free request. key: the same in every try, whatever the answer to the last one, since an
// earlier one may have been created. The API then returns it, or refuses (409) if something was changed meanwhile
export interface NewRequest { service: string; title: string; description: string; departmentId: string; competence: string; key?: string }
const empty = (): NewRequest => ({ service: '', title: '', description: '', departmentId: '', competence: monthFrom(undefined, 0) })
const some = () => Math.random().toString(36).slice(2).padEnd(10, '0')
const newKey = () => `${Date.now().toString(36)}-${some()}-${some()}`

export function useNewRequest(accountId: string, clientId: string) {
  const key = `${accountId}/new-request/${clientId}`
  const draft = useDraft(key)
  const form = draft ? JSON.parse(draft) as NewRequest : empty()
  const save = (next: NewRequest) => setDraft(key, JSON.stringify(next))
  const refresh = useRefresh(accountId)

  const creating = useLasting([accountId, 'new-request', clientId], {
    run: async ({ body, form: { key: before, ...sent } }: { body: { title: string }; form: NewRequest }) => {
      const idempotencyKey = before ?? newKey()
      save({ ...sent, key: idempotencyKey })
      return (await request<{ id: string }>(accountId, '/portal/requests', { method: 'POST', body: { clientId, ...body, idempotencyKey } })).id
    },
    done: (id) => {
      setDraft(key, null)
      void sendInTurn(moveUploads(filesOfNew(accountId, clientId), filesOf(accountId, id)), wayTo(accountId, clientId, id, refresh))
      return refresh()
    },
    failed: () => { void refresh() },
  })
  const change = (over: Partial<NewRequest>) => {
    // What is on its way no longer changes
    if (creating.sending) return
    creating.forget()
    save({ ...form, ...over })
  }
  const discard = () => {
    creating.forget()
    setDraft(key, null)
    dropUploads(filesOfNew(accountId, clientId))
  }
  // This one is already with the office: sending is no longer the obvious next step
  const arrived = creating.error instanceof ApiError && creating.error.status === 409
  return { form, change, creating, arrived, discard }
}

// The portal address of a request → its id
export const requestPlace = (link: string | undefined): string | null => /^\/portal\/requests\?request=([\w-]+)$/.exec(link ?? '')?.[1] ?? null
