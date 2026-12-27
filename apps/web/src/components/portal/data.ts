import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'

export interface TodoItem {
  kind: 'guide' | 'document' | 'approval'
  id: string
  title: string
  taskTitle: string | null
  dueDate: string | null
  amount: string | null
  rejectionReason: string | null
  link: string
}

export interface PortalHome {
  documentsToSendInProcesses: number
  todo: TodoItem[]
  newDocuments: { id: string; title: string; createdAt: string }[]
}

export interface Conversation {
  kind: 'task' | 'request'
  id: string
  title: string
  departmentName: string
  competence: string | null
  process: string | null
  unread: number
  link: string
  lastMessage: { content: string; authorName: string; fromClient: boolean; createdAt: string } | null
}

export interface ProcessSummary {
  id: string
  title: string
  dueDate: string | null
  columns: { id: string; title: string; position: number; tasks: { id: string; status: string; columnId: string }[] }[]
}

// Shared by the menu counters and the pages: one request for both
export function usePortalHome(clientId: string) {
  return useQuery<PortalHome>({
    queryKey: ['portal-home', clientId],
    queryFn: () => api.get('/portal/home', { params: { clientId } }).then((r) => r.data),
    enabled: !!clientId,
  })
}

// The link of the logo lasts one hour: renewed well before that
export function usePortalOffice() {
  return useQuery<{ name: string; logoUrl: string | null }>({
    queryKey: ['portal-office'],
    queryFn: () => api.get('/portal/office').then((r) => r.data),
    staleTime: 30 * 60_000,
    refetchInterval: 30 * 60_000,
  })
}

// `include`: one conversation that may still be empty (the person is about to write in it)
export function usePortalConversations(clientId: string, include: { taskId?: string; requestId?: string } = {}) {
  return useQuery<{ items: Conversation[]; hasMore: boolean }>({
    queryKey: ['portal-conversations', clientId, include.taskId ?? '', include.requestId ?? ''],
    queryFn: () => api.get('/portal/conversations', { params: { clientId, ...include } }).then((r) => r.data),
    enabled: !!clientId,
    // Opening another conversation keeps the list on screen, never the one of another company
    placeholderData: (previous, query) => (query?.queryKey[1] === clientId ? previous : undefined),
  })
}

export function usePortalProcesses(clientId: string) {
  return useQuery<ProcessSummary[]>({
    queryKey: ['portal-boards', clientId],
    queryFn: () => api.get('/boards', { params: { clientId } }).then((r) => r.data),
    enabled: !!clientId,
  })
}

const isOpen = (t: { status: string }) => t.status !== 'DONE' && t.status !== 'DISREGARDED'

// How far the tasks went through the stages, 0 to 100
export function processProgress(p: Pick<ProcessSummary, 'columns'>): number {
  const tasks = p.columns.flatMap((c) => c.tasks).filter((t) => t.status !== 'DISREGARDED')
  const maxPos = p.columns.length - 1
  if (tasks.length === 0 || maxPos <= 0) return 0
  const sum = tasks.reduce((acc, t) => acc + (p.columns.find((c) => c.id === t.columnId)?.position ?? 0) / maxPos, 0)
  return Math.round((sum / tasks.length) * 100)
}

export const isProcessOpen = (p: Pick<ProcessSummary, 'columns'>) => p.columns.some((c) => c.tasks.some(isOpen))

export function processStage(p: Pick<ProcessSummary, 'columns'>): string {
  // Nothing the client can see yet: it has just begun, it is not at the last stage
  if (p.columns.every((c) => c.tasks.length === 0)) return p.columns[0]?.title ?? '—'
  return (p.columns.find((c) => c.tasks.some(isOpen)) ?? p.columns.at(-1))?.title ?? '—'
}
