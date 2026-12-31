import { useQuery } from '@tanstack/react-query'
import { formatBRL, fullDay } from '@/lib/format'
import type { Approval, Asked, AskedStatus } from '@/lib/sending'
import { request } from '@/lib/session'
import type { Tone } from '@/ui/kit'

export type TaskStatus = 'OPEN' | 'STARTED' | 'DONE' | 'DISREGARDED' | 'BLOCKED'
interface Stage<T> { id: string; title: string; position: number; tasks: T[] }
interface Board<T> { id: string; title: string; dueDate: string | null; columns: Stage<T>[] }
export interface ProcessTask {
  id: string
  title: string
  description: string | null
  status: TaskStatus
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT'
  columnId: string
  dueDate: string | null
  competence: string | null
  osModelId: string | null
  releasedAt: string | null
}
export type ProcessSummary = Board<Pick<ProcessTask, 'id' | 'status' | 'columnId'>>
export type ProcessDetail = Board<ProcessTask> & { clientId: string }

// Same words as the portal
export const TASK_STATUS: Record<TaskStatus, { label: string; tone: Tone }> = {
  OPEN: { label: 'Aberto', tone: 'neutral' },
  STARTED: { label: 'Em andamento', tone: 'info' },
  DONE: { label: 'Concluído', tone: 'success' },
  DISREGARDED: { label: 'Cancelado', tone: 'neutral' },
  BLOCKED: { label: 'Com pendência', tone: 'warning' },
}
// One that depends on another has no situation of its own until the office releases it
export function taskSituation(t: Pick<ProcessTask, 'status' | 'osModelId' | 'releasedAt'>): { label: string; tone: Tone } {
  return t.osModelId && !t.releasedAt && isTaskOpen(t) ? { label: 'Aguardando outra etapa', tone: 'neutral' } : TASK_STATUS[t.status]
}
export const PRIORITY: Record<ProcessTask['priority'], string> = { LOW: 'Baixa', MEDIUM: 'Média', HIGH: 'Alta', URGENT: 'Urgente' }

// Every key starts the same way: an answer to the office renews them all (useRefresh of sending.ts)
export function useProcesses(accountId: string, clientId: string | undefined) {
  return useQuery({
    queryKey: [accountId, 'process', 'list', clientId],
    queryFn: () => request<ProcessSummary[]>(accountId, '/boards', { params: { clientId: clientId ?? '' } }),
    enabled: !!clientId,
  })
}
export function useProcess(accountId: string, id: string) {
  return useQuery({ queryKey: [accountId, 'process', 'one', id], queryFn: () => request<ProcessDetail>(accountId, `/boards/${encodeURIComponent(id)}`) })
}

interface StoredFile { filename: string; size: number; createdAt: string }
interface Requirement { id: string; taskId: string; name: string; status: AskedStatus; rejectionReason: string | null; attachment: StoredFile | null; signedUrl: string | null; clientCanChange?: boolean }
export interface Deliverable { id: string; name: string; deliveredAt: string | null; signedUrl: string | null; requiresPayment: boolean; amount: string | null; paymentDueDate: string | null }

// The addresses of the files last one hour
const LINKS_MS = 30 * 60_000
const readDocuments = async (accountId: string, taskId: string) => {
  const { requirements, ...rest } = await request<{ requirements: Requirement[]; deliverables: Deliverable[]; approvals: Approval[] }>(accountId, `/portal/tasks/${encodeURIComponent(taskId)}/documents`)
  const asked = requirements.map(({ attachment, signedUrl, ...r }): Asked => ({
    id: r.id, taskId: r.taskId, name: r.name, status: r.status, rejectionReason: r.rejectionReason, clientCanChange: !!r.clientCanChange,
    fileName: attachment?.filename ?? null, fileUrl: signedUrl, fileSize: attachment?.size ?? null, uploadedAt: attachment?.createdAt ?? null,
  }))
  return { ...rest, asked }
}
export function useTaskDocuments(accountId: string, taskId: string) {
  return useQuery({ queryKey: [accountId, 'process', 'documents', taskId], queryFn: () => readDocuments(accountId, taskId), refetchInterval: LINKS_MS })
}
// One of them, read now: to know whether a file arrived
export const readAsked = async (accountId: string, taskId: string, id: string) => (await readDocuments(accountId, taskId)).asked.find((r) => r.id === id)

type Purpose =
  | { kind: 'REQUIREMENT'; name: string; review: 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED' | 'REPLACED' | 'REMOVED_BY_CLIENT' | null; rejectionReason: string | null; current: boolean }
  | { kind: 'DELIVERABLE' | 'APPROVAL_FILE' | 'APPROVAL_PROOF' | 'PROTOCOL'; name: string }
export interface Attachment extends StoredFile { id: string; uploaderName: string; deletedAt: string | null; deletedByName: string | null; signedUrl: string | null; purpose: Purpose | null }
export function useAttachments(accountId: string, taskId: string) {
  return useQuery({
    queryKey: [accountId, 'process', 'attachments', taskId],
    queryFn: () => request<Attachment[]>(accountId, `/tasks/${encodeURIComponent(taskId)}/attachments`),
    refetchInterval: LINKS_MS,
  })
}
const REVIEW = { PENDING_REVIEW: 'em conferência', APPROVED: 'aprovado', REJECTED: 'recusado', REPLACED: 'substituído antes da conferência', REMOVED_BY_CLIENT: 'removido pelo cliente' }
export function purposeText(p: Purpose | null): string | null {
  if (!p) return null
  switch (p.kind) {
    case 'REQUIREMENT': return `${p.name}${p.review ? `, ${REVIEW[p.review]}` : ''}${p.review === 'REJECTED' && p.rejectionReason ? `: ${p.rejectionReason}` : ''}${p.current ? ', versão atual' : ''}`
    case 'DELIVERABLE': return `${p.name}, entregue pelo escritório`
    case 'APPROVAL_FILE': return `Para sua aprovação: ${p.name}`
    default: return p.name
  }
}
export function fileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',').replace(',0', '')} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}
export const paymentText = (d: Deliverable) =>
  d.requiresPayment && d.amount ? `${formatBRL(d.amount)}${d.paymentDueDate ? `, vence em ${fullDay(d.paymentDueDate)}` : ''}` : null

export interface TaskEvent { id: string; action: string; fromValue: string | null; toValue: string | null; actorName: string; createdAt: string }
export function useTaskHistory(accountId: string, taskId: string) {
  return useQuery({ queryKey: [accountId, 'process', 'history', taskId], queryFn: () => request<TaskEvent[]>(accountId, `/portal/tasks/${encodeURIComponent(taskId)}/history`) })
}
// null: an event this version does not know. It is left out, instead of showing its code
export function eventText({ action, fromValue, toValue, actorName }: TaskEvent): string | null {
  const from = fromValue ?? ''
  const to = toValue ?? ''
  const did: Record<string, string> = {
    created: 'criou a tarefa',
    moved: `moveu para ${to}`,
    moved_to: `moveu para ${to}`,
    status_changed: `alterou status para ${TASK_STATUS[to as TaskStatus]?.label ?? 'outro'}`,
    attachment_added: `adicionou o anexo "${to}"`,
    attachment_deleted: `removeu o anexo "${from}"`,
    document_requested: `pediu o documento "${to}"`,
    document_uploaded: `enviou "${from}" (${to})`,
    document_approved: `aprovou "${from}"${to && ` (${to})`}`,
    document_rejected: `recusou "${from}": ${to}`,
    document_contested: `contestou "Nada a enviar" em "${from}": ${to}`,
    document_not_applicable: `marcou "Nada a enviar" em "${to}"`,
    document_not_applicable_undone: `desfez "Nada a enviar" em "${to}"`,
    document_removed: `removeu o arquivo "${to}" de "${from}"`,
    deliverable_requested: `vai entregar "${to}"`,
    deliverable_delivered: `entregou "${from}" (${to})`,
    deliverable_delivered_robot: `entregou "${from}" (${to})`,
    approval_requested: `pediu sua aprovação: ${to}`,
    approval_approved: `aprovou "${from || to}"`,
    approval_changes_requested: `pediu ajuste: ${to}`,
  }
  if (action === 'os_paused') return 'O prazo parou de contar: aguardando o cliente'
  if (action === 'os_resumed') return 'O prazo voltou a contar'
  if (action === 'os_released') return 'A tarefa foi liberada'
  const text = did[action]
  return text ? `${actorName} ${text}` : null
}

// Same rules as apps/web/src/components/portal/data.ts
type Columns = Pick<ProcessSummary, 'columns'>
export const isTaskOpen = (t: { status: TaskStatus }) => t.status !== 'DONE' && t.status !== 'DISREGARDED'
export const isProcessOpen = (p: Columns) => p.columns.some((c) => c.tasks.some(isTaskOpen))
// How far the tasks went through the stages, 0 to 100
export function processProgress(p: Columns): number {
  const tasks = p.columns.flatMap((c) => c.tasks).filter((t) => t.status !== 'DISREGARDED')
  const last = p.columns.length - 1
  if (tasks.length === 0 || last <= 0) return 0
  const sum = tasks.reduce((acc, t) => acc + (p.columns.find((c) => c.id === t.columnId)?.position ?? 0) / last, 0)
  return Math.round((sum / tasks.length) * 100)
}
function currentStage(p: Columns) {
  // Nothing the client can see yet: it has just begun, it is not at the last stage
  if (p.columns.every((c) => c.tasks.length === 0)) return p.columns[0]
  return p.columns.find((c) => c.tasks.some(isTaskOpen)) ?? p.columns.at(-1)
}
export const processStage = (p: Columns) => currentStage(p)?.title ?? 'Sem etapas'
export const isCurrentStage = (p: Columns, stageId: string) => isProcessOpen(p) && currentStage(p)?.id === stageId
// Finished, with everything done. One with nothing to see yet has not finished
export const isFinished = (p: Columns) => p.columns.some((c) => c.tasks.length > 0) && !isProcessOpen(p)

// The portal address of a task of a process → the same place in the app
export function processPlace(link: string | undefined): { id: string; task: string; tab: string } | null {
  const [path = '', query] = (link ?? '').split('?')
  const id = /^\/portal\/board\/([\w-]+)$/.exec(path)?.[1]
  const params = new URLSearchParams(query)
  const task = params.get('task')
  return id && task ? { id, task, tab: params.get('tab') ?? '' } : null
}
