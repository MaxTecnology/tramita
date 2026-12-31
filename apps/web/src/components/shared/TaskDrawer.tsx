import { useState } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { Link } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { X, Pencil, Paperclip, MessageSquare, Clock, Trash2, FileCheck, Stamp, ChevronDown, ChevronRight, AlertCircle } from 'lucide-react'
import { api } from '@/lib/api'
import { UPLOAD_ACCEPT } from '@/lib/upload'
import { cn, mensagemDeErro } from '@/lib/utils'
import { waitsForAnotherOS } from '@/lib/os'
import { Button } from '@/components/ui/button'
import { formatDateOnlyUTC, isPastDateOnlyUTC } from '@/lib/dates'
import { Comments } from '@/components/shared/Comments'
import { useServedDepartments } from '@/hooks/useServedDepartments'
import { useMyScope } from '@/hooks/useMyScope'
import { hasUnseenClientReply } from '@/lib/request-comments'
import type { Task, TaskActions, Attachment, AttachmentPurpose, TaskHistory, DrawerRole, TaskDocumentRequirement, TaskDeliverable, DeliveryCheck, Protocol, Comment } from '@/types'
import { toast } from 'sonner'
import { formatBRL, toApiAmount } from '@/lib/money'
import { PaymentFields, type PaymentValues } from './task-documents/PaymentFields'
import { robotCheckFile } from './task-documents/robotCheck'
import { withDelayReason, registerDelayReason } from './task-documents/delayReason'
import { DeadlineChip } from './DeadlineChip'
import { ProtocolOfficeCard } from './task-documents/ProtocolOfficeCard'
import { AddDeliverableForm } from './task-documents/AddDeliverableForm'
import { PortalApproval } from '@/components/portal/PortalApproval'
import type { Approval } from './approvals'
import { ApprovalsSection, useTaskApprovals } from './task-documents/ApprovalsSection'
import { askConfirm, askText } from '@/components/ui/app-dialogs'
import { ClientDocumentRow } from '@/components/portal/ClientDocumentRow'
import { askReconsiderReason, withStatusReason } from './task-proof/taskReason'
import { TaskUpdateDialog } from '@/components/recurring/TaskUpdateDialog'
import { LockedBadge, lockedForRole } from './task-proof/LockedBadge'
import { LoadError, LoadNotice } from '@/components/ui/load-error'

function isValidAmount(value: string): boolean {
  try { toApiAmount(value); return true } catch { return false }
}

interface Props {
  task: Task
  currentUserId: string
  role: DrawerRole
  boardDueDate?: string | null
  /** cliente do processo — o seletor de departamento só oferece os que atendem esse cliente */
  clientId?: string
  /** which part opens first (a link to something that waits in "Documentos") */
  initialTab?: Tab
  onClose: () => void
}

const ACTION_LABELS: Record<string, string> = {
  assumed: 'assumiu a tarefa',
  moved_to: 'moveu para',
  created: 'criou a tarefa',
  updated_priority: 'alterou prioridade para',
  updated_title: 'alterou título para',
  updated_assignee: 'alterou responsável para',
  updated_due_date: 'alterou vencimento para',
  attachment_added: 'adicionou o anexo',
  attachment_deleted: 'removeu o anexo',
  status_changed: 'alterou status para',
  priority_changed: 'alterou prioridade para',
  details_changed: 'editou',
  adjusted_to_model: 'ajustou ao modelo da recorrência:',
  assigned_to: 'alterou responsável para',
  department_changed: 'alterou departamento para',
  approval_requested: 'pediu aprovação do cliente:',
  approval_approved: 'aprovou',
  approval_changes_requested: 'pediu ajuste:',
  approval_closed_by_office: 'fechou a aprovação sem o portal',
}

const CLOSE_REASON_HISTORY: Record<string, string> = {
  APPROVED_OUTSIDE: 'cliente aprovou fora da plataforma',
  NO_RESPONSE: 'sem resposta do cliente',
}

// History values are stored raw (status enum, user ids): shown with the screen's words and names
function formatHistoryAction(h: TaskHistory, userName: (id: string) => string, statusLabels: Record<Task['status'], string> = STATUS_LABEL): string {
  const label = ACTION_LABELS[h.action] ?? h.action
  if (h.action === 'status_changed' && h.toValue) return `${label} ${statusLabels[h.toValue as Task['status']] ?? h.toValue}${h.reason ? ` — motivo: ${h.reason}` : ''}`
  if ((h.action === 'assigned_to' || h.action === 'updated_assignee') && h.toValue) return `${label} ${userName(h.toValue)}`
  if (h.action === 'assumed') return h.fromValue ? `${label} (era de ${userName(h.fromValue)})` : label
  if (h.action === 'attachment_deleted' && h.fromValue) return `${label} "${h.fromValue}"`
  if (h.action === 'attachment_added' && h.toValue) return `${label} "${h.toValue}"`
  if (h.action === 'approval_approved' && h.fromValue) return `${label} "${h.fromValue}"`
  // The clock, the delay reasons and the document trail
  switch (h.action) {
    case 'os_paused': return 'pausou o prazo: aguardando o cliente'
    case 'os_resumed': return 'retomou a contagem do prazo'
    case 'os_released': return 'liberou a tarefa'
    case 'os_released_early': return `liberou a tarefa antes da hora${h.toValue ? ` — motivo: ${h.toValue}` : ''}`
    case 'delay_reason_set': return `registrou o motivo do atraso: ${h.fromValue ?? ''}${h.toValue ? ` — ${h.toValue}` : ''}`
    case 'process_delay_reason_set': return `registrou o motivo do atraso do processo: ${h.fromValue ?? ''}${h.toValue ? ` — ${h.toValue}` : ''}`
    case 'document_requested': return `adicionou documento a cobrar "${h.toValue ?? ''}"`
    case 'document_uploaded': return `enviou "${h.fromValue ?? ''}" (${h.toValue ?? ''})`
    case 'document_approved': return `aprovou "${h.fromValue ?? ''}"${h.toValue ? ` (${h.toValue})` : ''}`
    case 'document_rejected': return `recusou "${h.fromValue ?? ''}" — motivo: ${h.toValue ?? ''}`
    case 'document_contested': return `contestou "Nada a enviar" em "${h.fromValue ?? ''}" — motivo: ${h.toValue ?? ''}`
    case 'document_not_applicable': return `marcou "Nada a enviar" em "${h.toValue ?? ''}"`
    case 'document_not_applicable_undone': return `desfez "Nada a enviar" em "${h.toValue ?? ''}"`
    case 'document_removed': return `removeu o arquivo "${h.toValue ?? ''}" de "${h.fromValue ?? ''}"`
    case 'deliverable_requested': return `adicionou documento a entregar "${h.toValue ?? ''}"`
    case 'deliverable_delivered': return `entregou "${h.fromValue ?? ''}" (${h.toValue ?? ''})`
    case 'deliverable_delivered_robot': return `entregou "${h.fromValue ?? ''}" (${h.toValue ?? ''}) — conferido pelo robô`
    case 'deliverable_delivered_with_warnings': return `entregou "${h.fromValue ?? ''}" apesar do aviso do robô: ${h.toValue ?? ''}`
  }
  if (h.action === 'approval_closed_by_office') return `${label} (${CLOSE_REASON_HISTORY[h.toValue ?? ''] ?? h.toValue ?? ''})`
  if (h.toValue) return `${label} ${h.toValue}`
  return label
}

export const PRIORITY_LABEL: Record<Task['priority'], string> = {
  LOW: 'Baixa',
  MEDIUM: 'Média',
  HIGH: 'Alta',
  URGENT: 'Urgente',
}

export const PRIORITY_COLOR: Record<Task['priority'], string> = {
  LOW: 'bg-neutral-bg text-muted-foreground',
  MEDIUM: 'bg-info-bg text-info-text',
  HIGH: 'bg-warning-bg text-warning-text',
  URGENT: 'bg-danger-bg text-danger-text',
}

export const STATUS_LABEL: Record<Task['status'], string> = {
  OPEN: 'Aberto',
  STARTED: 'Iniciado',
  DONE: 'Concluído',
  DISREGARDED: 'Desconsiderado',
  BLOCKED: 'Com Impedimento',
}

// The same status in the client's words (the portal): no office jargon
export const CLIENT_STATUS_LABEL: Record<Task['status'], string> = {
  OPEN: 'Aberto',
  STARTED: 'Em andamento',
  DONE: 'Concluído',
  DISREGARDED: 'Cancelado',
  BLOCKED: 'Com pendência',
}
// Waiting for another task: not which one, it may be internal to the office
export const CLIENT_WAITING_LABEL = 'Aguardando outra etapa'

export const STATUS_COLOR: Record<Task['status'], string> = {
  OPEN: 'bg-neutral-bg text-muted-foreground',
  STARTED: 'bg-info-bg text-info-text',
  DONE: 'bg-success-bg text-success-text',
  DISREGARDED: 'bg-neutral-bg text-muted-foreground',
  BLOCKED: 'bg-danger-bg text-danger-text',
}

type Tab = 'comments' | 'documents' | 'attachments' | 'history' | 'protocols'

const isOrgRole = (role: DrawerRole): role is Exclude<DrawerRole, 'CLIENT'> => role !== 'CLIENT'

const historyEndpoint = (taskId: string, role: DrawerRole) =>
  role === 'CLIENT'
    ? `/portal/tasks/${taskId}/history`
    : `/tasks/${taskId}/history`

const documentsEndpoint = (taskId: string, role: DrawerRole) =>
  role === 'CLIENT'
    ? `/portal/tasks/${taskId}/documents`
    : `/tasks/${taskId}/documents`

export function TaskDrawer({ task, currentUserId, role, boardDueDate, clientId, initialTab = 'comments', onClose }: Props) {
  const queryClient = useQueryClient()
  const [tab, setTab] = useState<Tab>(initialTab)
  const [editingTitle, setEditingTitle] = useState(false)
  const [titleValue, setTitleValue] = useState(task.title)
  // Follow changes that arrive while the drawer is open (SSE, refetch) unless the person is editing
  const [descValue, setDescValue] = useSyncedValue(task.description ?? '')
  const [dueValue, setDueValue] = useSyncedValue(task.dueDate ? task.dueDate.slice(0, 10) : '')
  const [targetValue, setTargetValue] = useSyncedValue(task.targetDate ? task.targetDate.slice(0, 10) : '')

  const isStaff = isOrgRole(role)
  // Same list the Tasks screen uses (id, name, departments): who can receive the task and names in the history
  const userOptionsQuery = useQuery<{ id: string; name: string; departmentIds?: string[] }[]>({
    queryKey: ['user-options'],
    queryFn: () => api.get('/users/options').then((r) => r.data),
    enabled: isStaff,
  })
  const { data: userOptions = [] } = userOptionsQuery
  const userName = (id: string) => userOptions.find((u) => u.id === id)?.name ?? 'outro colaborador'
  // The task goes to someone of its department (the API refuses anyone else for a member)
  // The task may go to anyone of the team: its department first, then the others (it stays in its
  // department; the person who receives it sees it and the process)
  const inTaskDepartment = (u: { id: string; departmentIds?: string[] }) => u.id === task.assigneeId || (!!task.departmentId && !!u.departmentIds?.includes(task.departmentId))
  const sameDepartmentChoices = userOptions.filter(inTaskDepartment)
  const otherDepartmentChoices = userOptions.filter((u) => !inTaskDepartment(u))
  const approvalsQuery = useTaskApprovals(task.id, isStaff)
  const { data: approvals = [] } = approvalsQuery
  const awaitingApproval = approvals.some((a) => a.status === 'PENDING')
  // Office staff sees everything in the drawer; changing it needs the task to be theirs (or their
  // portfolio / manager scope). A colleague's task seen through the department must be assumed first.
  // Without the API's answer (a screen that does not send it), only the admin or the assignee edits
  const canEdit = isStaff && (task.viewerCanEdit ?? (role === 'ORG_ADMIN' || task.assigneeId === currentUserId))
  const me = useMyScope(isStaff)
  const statusLabels = isStaff ? STATUS_LABEL : CLIENT_STATUS_LABEL
  const isOpen = task.status !== 'DONE' && task.status !== 'DISREGARDED'
  // A disregarded task only comes back through the admin (Reconsiderar)
  const statusLocked = canEdit && lockedForRole(task, role)
  const canAssume = isStaff && !!me && isOpen && task.assigneeId !== currentUserId
    && (me.role === 'ORG_ADMIN' || (!!task.departmentId && me.departments.some((d) => d.id === task.departmentId)))
    && (me.role !== 'ORG_MEMBER' || me.seesDepartmentWork)
  const [assumeError, setAssumeError] = useState<string | null>(null)

  const { departments, query: servedQuery } = useServedDepartments(isStaff ? clientId : undefined)

  // OS waiting for another one: no status change until it is released (the manager may release early)
  const waitingDependency = waitsForAnotherOS(task)
  const canReleaseEarly = role === 'ORG_ADMIN' || role === 'ORG_MANAGER'
  const releaseMutation = useMutation({
    mutationFn: (reason: string) => api.post(`/tasks/${task.id}/release`, { reason }),
    onSuccess: () => {
      toast.success('OS liberada — o prazo começou a contar')
      queryClient.invalidateQueries({ queryKey: ['board'] })
      queryClient.invalidateQueries({ queryKey: ['tasks'] })
      queryClient.invalidateQueries({ queryKey: ['os'] })
    },
    onError: (err) => toast.error(mensagemDeErro(err, 'Erro ao liberar OS')),
  })

  const updateMutation = useMutation({
    // Finishing an OS after its deadline asks the reason (the API says when it is missing)
    // Disregarding and reconsidering ask why (the API answers 422 without it)
    mutationFn: async (data: Partial<Pick<Task, 'title' | 'priority' | 'status' | 'description' | 'dueDate' | 'departmentId' | 'visibleToClient' | 'targetDate' | 'competence' | 'assigneeId'>>) => {
      const send = (extra: object) => api.patch(`/tasks/${task.id}`, { ...data, ...extra }).then((r) => r.data)
      const result = await withStatusReason(task.status, data.status ?? task.status, (reasonExtra) =>
        data.status === 'DONE' ? withDelayReason((extra) => send({ ...reasonExtra, ...extra })) : send(reasonExtra))
      return { saved: result !== null, task: result }
    },
    onSuccess: ({ saved }) => {
      if (!saved) return
      toast.success('Tarefa atualizada')
      // TaskDrawer é usado tanto no Kanban por board (Board.tsx, query ['board', boardId]) quanto
      // na tela flat de Tarefas (Tasks.tsx, query ['tasks', filters]) — precisa invalidar os dois,
      // senão a edição fica invisível em um dos dois lugares até um refresh manual.
      queryClient.invalidateQueries({ queryKey: ['board'] })
      queryClient.invalidateQueries({ queryKey: ['tasks'] })
    },
    onError: (err) => toast.error(mensagemDeErro(err, 'Erro ao salvar tarefa')),
  })

  const [updating, setUpdating] = useState(false)

  // What this person may do with the task (delete only without history; reconsider only the admin)
  const actionsQuery = useQuery<TaskActions>({
    queryKey: ['task-actions', task.id, task.status],
    queryFn: () => api.get(`/tasks/${task.id}/actions`).then((r) => r.data),
    enabled: isStaff,
  })
  const { data: actions } = actionsQuery
  const afterProofAction = () => {
    queryClient.invalidateQueries({ queryKey: ['board'] })
    queryClient.invalidateQueries({ queryKey: ['tasks'] })
    queryClient.invalidateQueries({ queryKey: ['task-history', task.id] })
    queryClient.invalidateQueries({ queryKey: ['task-actions', task.id] })
  }
  const reconsiderMutation = useMutation({
    mutationFn: (reason: string) => api.post(`/tasks/${task.id}/reconsider`, { reason }).then((r) => r.data),
    onSuccess: () => { toast.success('Tarefa reconsiderada'); afterProofAction() },
    onError: (err) => toast.error(mensagemDeErro(err, 'Não foi possível reconsiderar a tarefa')),
  })
  const deleteMutation = useMutation({
    mutationFn: () => api.delete(`/tasks/${task.id}`),
    onSuccess: () => { toast.success('Tarefa excluída'); afterProofAction(); onClose() },
    onError: (err) => toast.error(mensagemDeErro(err, 'Não foi possível excluir a tarefa')),
  })

  const attachmentsQuery = useQuery<Attachment[]>({
    queryKey: ['attachments', task.id],
    queryFn: () => api.get(`/tasks/${task.id}/attachments`).then((r) => r.data),
    enabled: tab === 'attachments' || tab === 'protocols',
  })
  const { data: attachments = [] } = attachmentsQuery

  const protocolsQuery = useQuery<Protocol[]>({
    queryKey: ['protocols', task.id],
    queryFn: () => api.get(`/tasks/${task.id}/protocols`).then((r) => r.data),
    enabled: tab === 'protocols',
  })
  const { data: protocols = [] } = protocolsQuery

  const [creatingProtocol, setCreatingProtocol] = useState(false)
  const [protocolMode, setProtocolMode] = useState<'attachment' | 'text'>('attachment')
  const [protocolTitle, setProtocolTitle] = useState('')
  const [protocolDueDate, setProtocolDueDate] = useState('')
  const [protocolAttachmentId, setProtocolAttachmentId] = useState('')
  const [protocolContent, setProtocolContent] = useState('')
  const [protocolRequiresPayment, setProtocolRequiresPayment] = useState(false)
  const [protocolAmount, setProtocolAmount] = useState('')

  const createProtocolMutation = useMutation({
    mutationFn: () => api.post(`/tasks/${task.id}/protocols`, {
      title: protocolTitle,
      dueDate: protocolDueDate ? new Date(protocolDueDate).toISOString() : undefined,
      attachmentId: protocolMode === 'attachment' ? protocolAttachmentId : undefined,
      content: protocolMode === 'text' ? protocolContent : undefined,
      requiresPayment: protocolRequiresPayment,
      amount: protocolRequiresPayment ? toApiAmount(protocolAmount) : undefined,
    }),
    onSuccess: () => {
      toast.success('Protocolo criado')
      queryClient.invalidateQueries({ queryKey: ['protocols', task.id] })
      setCreatingProtocol(false)
      setProtocolTitle('')
      setProtocolDueDate('')
      setProtocolAttachmentId('')
      setProtocolContent('')
      setProtocolRequiresPayment(false)
      setProtocolAmount('')
    },
    onError: (err: unknown) => toast.error(mensagemDeErro(err, 'Erro ao criar protocolo')),
  })

  async function openProtocolReceipt(protocolId: string) {
    // Abre a aba em branco de forma síncrona com o clique (senão navegadores bloqueiam o popup
    // quando window.open roda só depois da resposta assíncrona do fetch).
    const win = window.open('', '_blank')
    try {
      const { data: html } = await api.get<string>(`/protocols/${protocolId}/receipt`)
      if (win) {
        win.document.write(html)
        win.document.close()
      }
    } catch {
      win?.close()
      toast.error('Erro ao abrir comprovante')
    }
  }

  const [sourceRequestOpen, setSourceRequestOpen] = useState(false)

  const sourceRequestCommentsQuery = useQuery<Comment[]>({
    queryKey: ['request-comments', task.sourceRequestId],
    queryFn: () => api.get(`/requests/${task.sourceRequestId}/comments`).then((r) => r.data),
    enabled: tab === 'comments' && !!task.sourceRequestId && isOrgRole(role),
  })
  const { data: sourceRequestComments = [] } = sourceRequestCommentsQuery

  const historyQuery = useQuery<TaskHistory[]>({
    queryKey: ['task-history', task.id],
    queryFn: () => api.get(historyEndpoint(task.id, role)).then((r) => r.data),
    enabled: tab === 'history',
  })
  const { data: history = [] } = historyQuery

  const documentsQuery = useQuery<{ requirements: TaskDocumentRequirement[]; deliverables: TaskDeliverable[]; approvals?: Approval[] }>({
    queryKey: ['task-documents', task.id],
    queryFn: () => api.get(documentsEndpoint(task.id, role)).then((r) => r.data),
    enabled: tab === 'documents',
  })
  const { data: documents } = documentsQuery
  const refreshDocuments = () => {
    queryClient.invalidateQueries({ queryKey: ['task-documents', task.id] })
    // What waits for the client is counted in the menu of the portal
    if (role === 'CLIENT') queryClient.invalidateQueries({ queryKey: ['portal-home'] })
  }

  const addRequirementMutation = useMutation({
    mutationFn: (name: string) => api.post(`/tasks/${task.id}/documents/requests`, { name }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['task-documents', task.id] }),
  })

  const addDeliverableMutation = useMutation({
    mutationFn: ({ name, requiresPayment }: { name: string; requiresPayment: boolean }) =>
      api.post(`/tasks/${task.id}/documents/deliveries`, { name, requiresPayment }),
    onSuccess: () => { setAddingDeliverable(false); queryClient.invalidateQueries({ queryKey: ['task-documents', task.id] }) },
  })
  const [addingDeliverable, setAddingDeliverable] = useState(false)
  // Payment guide delivery waits for amount/due date before uploading
  const [pendingDelivery, setPendingDelivery] = useState<{ reqId: string; file: File; acceptWarnings?: boolean; read?: DeliveryCheck['read'] } | null>(null)

  const uploadRequirementMutation = useMutation({
    mutationFn: ({ reqId, file }: { reqId: string; file: File }) => {
      const form = new FormData()
      form.append('file', file)
      const url = role === 'CLIENT'
        ? `/portal/tasks/${task.id}/documents/requests/${reqId}/upload`
        : `/tasks/${task.id}/documents/requests/${reqId}/upload`
      return api.post(url, form)
    },
    onSuccess: () => {
      toast.success('Arquivo enviado')
      refreshDocuments()
    },
    // A refusal says why (the office started on it, the document changed meanwhile) and the list reloads
    onError: (err: unknown) => {
      toast.error(mensagemDeErro(err, 'Erro ao enviar arquivo'))
      refreshDocuments()
    },
  })

  const notApplicableMutation = useMutation({
    mutationFn: ({ reqId, value }: { reqId: string; value: boolean }) => {
      const url = `/portal/tasks/${task.id}/documents/requests/${reqId}/not-applicable`
      return value ? api.post(url) : api.delete(url)
    },
    onSuccess: () => refreshDocuments(),
    onError: (err: unknown) => toast.error(mensagemDeErro(err, 'Erro ao atualizar documento')),
  })

  // attachmentId: the file on screen — if the client replaced or removed it meanwhile, the API refuses
  const reviewRequirementMutation = useMutation({
    mutationFn: ({ reqId, decision, rejectionReason, attachmentId }: { reqId: string; decision: 'APPROVED' | 'REJECTED'; rejectionReason?: string; attachmentId?: string }) =>
      api.patch(`/tasks/${task.id}/documents/requests/${reqId}`, { decision, rejectionReason, attachmentId }),
    onSuccess: () => {
      toast.success('Documento avaliado')
      queryClient.invalidateQueries({ queryKey: ['task-documents', task.id] })
    },
    onError: (err: unknown) => {
      toast.error(mensagemDeErro(err, 'Erro ao avaliar documento'))
      queryClient.invalidateQueries({ queryKey: ['task-documents', task.id] })
    },
  })

  const removeClientFileMutation = useMutation({
    mutationFn: (reqId: string) => api.delete(`/portal/tasks/${task.id}/documents/requests/${reqId}/file`),
    onSuccess: () => {
      toast.success('Arquivo removido — o documento voltou para pendente')
      refreshDocuments()
    },
    onError: (err: unknown) => {
      toast.error(mensagemDeErro(err, 'Não foi possível remover o arquivo'))
      refreshDocuments()
    },
  })

  const deliverMutation = useMutation({
    mutationFn: ({ reqId, file, payment, acceptWarnings }: { reqId: string; file: File; payment?: Partial<PaymentValues>; acceptWarnings?: boolean }) => {
      const form = new FormData()
      // Text fields BEFORE the file: the API reads them from the same multipart stream
      if (acceptWarnings) form.append('acceptWarnings', 'true')
      if (payment?.amount) form.append('amount', payment.amount)
      if (payment?.paymentDueDate) form.append('paymentDueDate', payment.paymentDueDate)
      form.append('file', file)
      return api.post(`/tasks/${task.id}/documents/deliveries/${reqId}/upload`, form)
    },
    onSuccess: async (res) => {
      setPendingDelivery(null)
      queryClient.invalidateQueries({ queryKey: ['task-documents', task.id] })
      queryClient.invalidateQueries({ queryKey: ['protocols', task.id] })
      // The delivery may have finished the task: the template completes it, or the office is asked
      const completion = (res.data as { completion?: 'AUTO_COMPLETED' | 'READY' | 'PENDING' }).completion
      if (completion === 'AUTO_COMPLETED') {
        toast.success('Tudo entregue — tarefa concluída automaticamente')
        queryClient.invalidateQueries({ queryKey: ['tasks'] })
        queryClient.invalidateQueries({ queryKey: ['board'] })
        return
      }
      toast.success('Documento entregue')
      if (completion === 'READY' && await askConfirm({
        title: 'Tudo entregue. Concluir a tarefa agora?',
        description: 'Os documentos do cliente estão resolvidos e todas as entregas foram feitas.',
        confirmLabel: 'Concluir', cancelLabel: 'Agora não',
      })) updateMutation.mutate({ status: 'DONE' })
    },
    onError: (err: unknown) => toast.error(mensagemDeErro(err, 'Erro ao entregar documento')),
  })

  // A delivery marked for the robot is checked before it goes in: another client's document is
  // blocked; divergences ask "Entregar mesmo assim" (the API records them in the history).
  async function startDelivery(d: TaskDeliverable, file: File) {
    let acceptWarnings = false
    let read: DeliveryCheck['read'] = {}
    if (d.obligationTypeId) {
      const outcome = await robotCheckFile(task.id, d.id, file)
      if (!outcome.proceed) return
      acceptWarnings = outcome.acceptWarnings
      read = outcome.read
    }
    if (d.requiresPayment) setPendingDelivery({ reqId: d.id, file, acceptWarnings, read })
    else deliverMutation.mutate({ reqId: d.id, file, acceptWarnings })
  }

  const uploadMutation = useMutation({
    mutationFn: (file: File) => {
      const form = new FormData()
      form.append('file', file)
      return api.post(`/tasks/${task.id}/attachments`, form)
    },
    onSuccess: () => {
      toast.success('Arquivo anexado')
      queryClient.invalidateQueries({ queryKey: ['attachments', task.id] })
    },
    onError: () => toast.error('Erro ao anexar arquivo'),
  })

  const deleteAttachmentMutation = useMutation({
    mutationFn: (attachmentId: string) =>
      api.delete(`/tasks/${task.id}/attachments/${attachmentId}`),
    onSuccess: () => {
      toast.success('Anexo removido')
      queryClient.invalidateQueries({ queryKey: ['attachments', task.id] })
    },
    onError: () => toast.error('Erro ao remover anexo'),
  })

  const isOverdue =
    task.dueDate !== null &&
    task.status !== 'DONE' &&
    task.status !== 'DISREGARDED' &&
    isPastDateOnlyUTC(task.dueDate)

  // Vencimento e meta de uma tarefa recorrente vêm do motor de recorrência (template) — travados
  // pra todo mundo, sem exceção, mesmo quem pode editar os outros campos da tarefa. Corrigir
  // significa ajustar o template e gerar de novo, não editar a tarefa já criada.
  const isRecurring = task.recurringTemplateId !== null
  const canEditDates = canEdit && !isRecurring

  const assumeMutation = useMutation({
    mutationFn: () => api.post(`/tasks/${task.id}/assume`, { expectedAssigneeId: task.assigneeId ?? null }),
    onSuccess: () => {
      setAssumeError(null)
      toast.success('Tarefa assumida')
      queryClient.invalidateQueries({ queryKey: ['board'] })
      queryClient.invalidateQueries({ queryKey: ['tasks'] })
    },
    onError: (err) => {
      const message = mensagemDeErro(err, 'Erro ao assumir a tarefa')
      setAssumeError(message)
      toast.error(message)
      queryClient.invalidateQueries({ queryKey: ['board'] })
      queryClient.invalidateQueries({ queryKey: ['tasks'] })
    },
  })

  const TABS: { id: Tab; label: string; icon: React.ReactNode }[] = [
    { id: 'comments', label: 'Comentários', icon: <MessageSquare size={14} /> },
    { id: 'documents', label: 'Documentos', icon: <FileCheck size={14} /> },
    { id: 'attachments', label: 'Anexos', icon: <Paperclip size={14} /> },
    ...(isStaff ? [{ id: 'protocols' as Tab, label: 'Protocolos', icon: <Stamp size={14} /> }] : []),
    { id: 'history', label: 'Histórico', icon: <Clock size={14} /> },
  ]

  const toUtcIso = (val: string) => {
    if (!val) return null
    const [y, m, d] = val.split('-').map(Number)
    return new Date(Date.UTC(y, m - 1, d)).toISOString()
  }
  const fieldCls = 'h-9 w-full rounded-md border border-border bg-surface px-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'
  const fixedByRecurrence = isRecurring ? 'Definida pela tarefa recorrente' : undefined

  return (
    // A modal dialog: focus stays inside, Escape and a click outside close it, the title names it
    <DialogPrimitive.Root open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-black/30" />
      <DialogPrimitive.Content asChild aria-describedby={undefined}>
      <aside className="fixed inset-y-0 right-0 z-50 flex flex-col bg-surface shadow-2xl w-full max-w-[560px] focus:outline-none">

        {/* Fixed top: the task title and the way out */}
        <div className="flex flex-shrink-0 items-start gap-3 border-b border-border px-5 py-4">
          {canEdit && editingTitle && (
            <input
              autoFocus
              aria-label="Título da tarefa"
              value={titleValue}
              onChange={(e) => setTitleValue(e.target.value)}
              onBlur={() => {
                setEditingTitle(false)
                if (titleValue.trim() && titleValue !== task.title) {
                  updateMutation.mutate({ title: titleValue.trim() })
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                if (e.key === 'Escape') { setTitleValue(task.title); setEditingTitle(false) }
              }}
              className="flex-1 text-base font-semibold text-foreground border-b border-accent focus:outline-none bg-transparent"
            />
          )}
          {/* The title names the dialog; while it is being renamed it stays for screen readers only */}
          <DialogPrimitive.Title asChild>
            <h2
              className={cn(
                'flex-1 text-base font-semibold leading-tight text-foreground',
                canEdit && editingTitle && 'sr-only',
                canEdit && 'cursor-pointer hover:text-accent',
              )}
              onClick={() => canEdit && setEditingTitle(true)}
            >
              {task.title}
            </h2>
          </DialogPrimitive.Title>
          {canEdit && !editingTitle && (
            <button type="button" onClick={() => setEditingTitle(true)} aria-label={`Renomear: ${task.title}`} title="Renomear"
              className="flex-shrink-0 rounded-md p-1 text-muted-foreground hover:bg-neutral-bg hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
              <Pencil size={16} aria-hidden />
            </button>
          )}
          <button type="button" onClick={onClose} aria-label="Fechar" className="flex-shrink-0 rounded-md p-1 text-muted-foreground hover:bg-neutral-bg hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
            <X size={20} aria-hidden />
          </button>
        </div>

        {/* Everything below scrolls together; the tabs stay at the top while their content scrolls */}
        <div className="flex-1 overflow-y-auto">
          <div className="space-y-4 px-5 py-4">
            {actions?.clientDeactivated && (
              <p className="rounded-md border border-warning-text/40 bg-warning-bg px-3 py-2 text-xs text-warning-text">
                Cliente desativado: nada mais sai para ele. Ainda dá para concluir ou desconsiderar a tarefa.
              </p>
            )}
            {(canAssume || (isStaff && !canEdit)) && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning-text/40 bg-warning-bg px-3 py-2">
                <div className="text-xs text-warning-text">
                  {!canEdit ? <p>Assuma a tarefa para alterá-la</p> : <p>{task.assigneeId ? 'Esta tarefa está com outro colaborador.' : 'Esta tarefa está sem responsável.'}</p>}
                  {assumeError && <p className="font-medium text-danger-text">{assumeError}</p>}
                </div>
                {canAssume && (
                  <Button size="sm" onClick={() => assumeMutation.mutate()} disabled={assumeMutation.isPending}>
                    {assumeMutation.isPending ? 'Assumindo...' : 'Assumir'}
                  </Button>
                )}
              </div>
            )}

            {/* Where the task stands: approval, internal deadline, waiting for another OS */}
            {(awaitingApproval || (task.osModel && task.deadline) || (waitingDependency && isStaff) || (task.delayReasonPending && canEdit)) && (
              <div className="flex flex-wrap items-center gap-2">
                {awaitingApproval && (
                  <span className="inline-flex rounded-full bg-warning-bg px-2.5 py-0.5 text-xs font-medium text-warning-text">Aguardando aprovação do cliente</span>
                )}
                {waitingDependency && isStaff && (
                  <DeadlineChip deadline={task.deadline ?? { state: 'WAITING_DEPENDENCY', officeBusinessDays: 0, clientBusinessDays: 0 }} waitingFor={task.waitingFor?.join(', ')} />
                )}
                {waitingDependency && canReleaseEarly && (
                  <button type="button" disabled={releaseMutation.isPending}
                    onClick={async () => {
                      const reason = await askText({ title: 'Liberar esta OS agora?', description: `Ela aguarda: ${task.waitingFor?.join(', ') || 'outra OS'}. O prazo começa a contar hoje.`, label: 'Por que liberar antes?', confirmLabel: 'Liberar' })
                      if (reason) releaseMutation.mutate(reason)
                    }}
                    className="text-xs font-medium text-accent hover:underline">
                    Liberar agora
                  </button>
                )}
                {task.osModel && task.deadline && !waitingDependency && (
                  <span className="inline-flex items-center gap-1.5" title="Prazo interno em dias úteis (pausa enquanto aguarda o cliente)">
                    <DeadlineChip deadline={task.deadline} />
                    {(task.deadline.officeBusinessDays > 0 || task.deadline.clientBusinessDays > 0) && (
                      <span className="text-[11px] text-muted-foreground">
                        {task.deadline.officeBusinessDays} dias úteis do escritório · {task.deadline.clientBusinessDays} aguardando o cliente
                      </span>
                    )}
                  </span>
                )}
                {task.delayReasonPending && canEdit && (
                  <button type="button" onClick={() => void registerDelayReason(task.id).then((ok) => { if (ok) { queryClient.invalidateQueries({ queryKey: ['tasks'] }); queryClient.invalidateQueries({ queryKey: ['os'] }) } })}
                    className="text-xs font-medium text-danger-text hover:underline">
                    Concluída com atraso — registrar o motivo
                  </button>
                )}
              </div>
            )}

            {/* The fields of the task, each with its name */}
            <ul aria-label="Dados da tarefa" className="grid grid-cols-2 gap-x-4 gap-y-3">
              {waitingDependency && !isStaff && (
                <DrawerField label="Status">
                  <span className={cn('inline-flex rounded-full px-2 py-0.5 text-xs font-medium', STATUS_COLOR.OPEN)}>{CLIENT_WAITING_LABEL}</span>
                </DrawerField>
              )}
              {!waitingDependency && (
                <DrawerField label="Status" htmlFor={canEdit && !statusLocked ? 'task-status' : undefined}>
                  {statusLocked ? (
                    <div>
                      <span className={cn('inline-flex rounded-full px-2 py-0.5 text-xs font-medium', STATUS_COLOR[task.status])}>{statusLabels[task.status]}</span>
                      <LockedBadge />
                    </div>
                  ) : canEdit ? (
                    <select id="task-status" value={task.status} onChange={(e) => updateMutation.mutate({ status: e.target.value as Task['status'] })} className={fieldCls}>
                      {(['OPEN', 'STARTED', 'BLOCKED', 'DONE', 'DISREGARDED'] as Task['status'][]).map((st) => (
                        <option key={st} value={st}>{STATUS_LABEL[st]}</option>
                      ))}
                    </select>
                  ) : (
                    <span className={cn('inline-flex rounded-full px-2 py-0.5 text-xs font-medium', STATUS_COLOR[task.status])}>{statusLabels[task.status]}</span>
                  )}
                </DrawerField>
              )}
              {isStaff && (
                <DrawerField label="Prioridade" htmlFor={canEdit ? 'task-priority' : undefined}>
                  {canEdit ? (
                    <select id="task-priority" value={task.priority} onChange={(e) => updateMutation.mutate({ priority: e.target.value as Task['priority'] })} className={fieldCls}>
                      {(['LOW', 'MEDIUM', 'HIGH', 'URGENT'] as Task['priority'][]).map((pr) => (
                        <option key={pr} value={pr}>{PRIORITY_LABEL[pr]}</option>
                      ))}
                    </select>
                  ) : (
                    <span className="text-sm text-foreground">{PRIORITY_LABEL[task.priority]}</span>
                  )}
                </DrawerField>
              )}
              {isStaff && (
                <DrawerField label="Departamento" htmlFor={canEdit ? 'task-department' : undefined}>
                  {canEdit ? (
                    <select id="task-department" value={task.departmentId ?? ''} onChange={(e) => e.target.value && updateMutation.mutate({ departmentId: e.target.value })} className={fieldCls}>
                      {!task.departmentId && <option value="" disabled>Escolha o departamento</option>}
                      {departments.map((d) => (
                        <option key={d.id} value={d.id}>{d.name}</option>
                      ))}
                    </select>
                  ) : (
                    <span className="text-sm text-foreground">{departments.find((d) => d.id === task.departmentId)?.name ?? me?.departments.find((d) => d.id === task.departmentId)?.name ?? '—'}</span>
                  )}
                </DrawerField>
              )}
              {isStaff && (
                <DrawerField label="Responsável" htmlFor={canEdit ? 'task-assignee' : undefined}>
                  {canEdit ? (
                    <select
                      id="task-assignee"
                      value={task.assigneeId ?? ''}
                      onChange={(e) => e.target.value && e.target.value !== task.assigneeId && updateMutation.mutate({ assigneeId: e.target.value })}
                      className={fieldCls}
                    >
                      {!task.assigneeId && <option value="">Sem responsável</option>}
                      <optgroup label="Do departamento">
                        {sameDepartmentChoices.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                      </optgroup>
                      {otherDepartmentChoices.length > 0 && (
                        <optgroup label="Outros departamentos">
                          {otherDepartmentChoices.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                        </optgroup>
                      )}
                    </select>
                  ) : (
                    <span className="text-sm text-foreground">{task.assigneeId ? userName(task.assigneeId) : 'Sem responsável'}</span>
                  )}
                </DrawerField>
              )}
              {(canEditDates || task.dueDate) && (
                <DrawerField label="Prazo" htmlFor={canEditDates ? 'task-due' : undefined} hint={fixedByRecurrence}>
                  {canEditDates ? (
                    <>
                      <input id="task-due" type="date" value={dueValue} onChange={(e) => { setDueValue(e.target.value); updateMutation.mutate({ dueDate: toUtcIso(e.target.value) }) }} className={fieldCls} />
                      {task.dueDate && boardDueDate && new Date(task.dueDate) > new Date(boardDueDate) && (
                        <p className="mt-1 text-xs text-warning-text">Depois do prazo do processo ({formatDateOnlyUTC(boardDueDate)})</p>
                      )}
                    </>
                  ) : task.dueDate && (
                    <span className={cn('text-sm', isOverdue ? 'font-medium text-danger-text' : 'text-foreground')}>
                      {formatDateOnlyUTC(task.dueDate)}{isOverdue && ' (vencido)'}
                    </span>
                  )}
                </DrawerField>
              )}
              {(canEditDates || task.targetDate) && (
                <DrawerField label="Meta" htmlFor={canEditDates ? 'task-target' : undefined} hint={fixedByRecurrence ?? 'Meta interna do escritório'}>
                  {canEditDates ? (
                    <input id="task-target" type="date" value={targetValue} onChange={(e) => { setTargetValue(e.target.value); updateMutation.mutate({ targetDate: toUtcIso(e.target.value) }) }} className={fieldCls} />
                  ) : task.targetDate && (
                    <span className="text-sm text-foreground">{formatDateOnlyUTC(task.targetDate)}</span>
                  )}
                </DrawerField>
              )}
              {task.competence && (
                <DrawerField label="Competência">
                  <span className="text-sm capitalize text-foreground">
                    {new Date(task.competence).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' })}
                  </span>
                </DrawerField>
              )}
            </ul>

            {actions?.replacedBy && (
              <p className="rounded-md bg-neutral-bg px-3 py-2 text-sm text-foreground">
                Substituída por outra tarefa. <Link to={`/app/tasks?task=${actions.replacedBy.id}`} className="text-accent hover:underline">Abrir a nova</Link>
              </p>
            )}
            {actions?.replaces && (
              <p className="rounded-md bg-neutral-bg px-3 py-2 text-sm text-foreground">
                Gerada no lugar de uma tarefa desconsiderada. <Link to={`/app/tasks?task=${actions.replaces.id}`} className="text-accent hover:underline">Abrir a anterior</Link>
              </p>
            )}

            {(canEdit || (isRecurring && role === 'ORG_ADMIN') || actions?.canDelete || actions?.canReconsider) && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                {canEdit && (
                  <label className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
                    <input type="checkbox" checked={task.visibleToClient} onChange={(e) => updateMutation.mutate({ visibleToClient: e.target.checked })} className="h-4 w-4 accent-[var(--color-accent)]" />
                    Cliente pode ver
                  </label>
                )}
                {isRecurring && role === 'ORG_ADMIN' && task.status !== 'DONE' && task.status !== 'DISREGARDED' && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setUpdating(true)}
                  >
                    Atualizar pelo modelo
                  </Button>
                )}
                {actions?.canReconsider && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={reconsiderMutation.isPending}
                    onClick={async () => {
                      const reason = await askReconsiderReason()
                      if (reason) reconsiderMutation.mutate(reason)
                    }}
                  >
                    Reconsiderar
                  </Button>
                )}
                {actions?.canDelete && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="text-danger-text"
                    disabled={deleteMutation.isPending}
                    onClick={async () => {
                      if (await askConfirm({
                        title: 'Excluir a tarefa?',
                        description: 'A tarefa ainda não tem histórico e será excluída. Isso fica registrado.',
                        confirmLabel: 'Excluir',
                        danger: true,
                      })) deleteMutation.mutate()
                    }}
                  >
                    Excluir tarefa
                  </Button>
                )}
              </div>
            )}

            {canEdit ? (
              <div>
                <label htmlFor="task-description" className="mb-1 block text-xs font-medium text-muted-foreground">Descrição</label>
                <textarea
                  id="task-description"
                  value={descValue}
                  onChange={(e) => setDescValue(e.target.value)}
                  onBlur={() => {
                    if (descValue !== (task.description ?? '')) {
                      updateMutation.mutate({ description: descValue || null })
                    }
                  }}
                  placeholder="Detalhes, combinados, o que falta..."
                  rows={2}
                  className="w-full resize-y rounded-md border border-border bg-surface px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-accent"
                />
              </div>
            ) : (
              task.description && <p className="whitespace-pre-wrap text-sm text-foreground">{task.description}</p>
            )}
          </div>

          <div role="tablist" aria-label="Seções da tarefa" className="sticky top-0 z-10 flex overflow-x-auto border-b border-border bg-surface px-2 [scrollbar-width:none]">
            {TABS.map((t) => (
              <button
                key={t.id}
                id={`task-tab-${t.id}`}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                aria-controls="task-tabpanel"
                tabIndex={tab === t.id ? 0 : -1}
                onClick={() => setTab(t.id)}
                onKeyDown={(e) => {
                  // Arrows, Home and End move between tabs (the selected one follows the focus)
                  const i = TABS.findIndex((x) => x.id === t.id)
                  const next = e.key === 'ArrowRight' ? (i + 1) % TABS.length
                    : e.key === 'ArrowLeft' ? (i - 1 + TABS.length) % TABS.length
                    : e.key === 'Home' ? 0 : e.key === 'End' ? TABS.length - 1 : -1
                  if (next === -1) return
                  e.preventDefault()
                  setTab(TABS[next].id)
                  document.getElementById(`task-tab-${TABS[next].id}`)?.focus()
                }}
                className={cn(
                  'flex flex-1 items-center justify-center gap-1 whitespace-nowrap border-b-2 px-1.5 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent',
                  tab === t.id ? 'border-accent text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
                )}
              >
                <span className={role === 'CLIENT' ? 'hidden sm:contents' : 'contents'}>{t.icon}</span>
                {t.label}
              </button>
            ))}
          </div>

          <div role="tabpanel" id="task-tabpanel" aria-labelledby={`task-tab-${tab}`} className="p-5">

          <LoadNotice
            className="mb-4"
            queries={[['a equipe', userOptionsQuery], ['os departamentos do cliente', servedQuery], ['a situação da aprovação', approvalsQuery], ['as ações da tarefa', actionsQuery]]}
          />

          {tab === 'comments' && (
            <div className="space-y-5">
              <section aria-labelledby="task-comments-title">
                <h3 id="task-comments-title" className="mb-2 text-sm font-semibold text-foreground">Comentários da tarefa</h3>
                <Comments entityType="task" entityId={task.id} currentUserId={currentUserId} role={role} allowInternal={isStaff && task.visibleToClient} />
              </section>
              {task.sourceRequestId && isOrgRole(role) && (
                <section className="rounded-lg border border-border">
                  <button
                    type="button"
                    aria-expanded={sourceRequestOpen}
                    aria-controls="source-request-conversation"
                    onClick={() => setSourceRequestOpen((v) => !v)}
                    className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
                  >
                    <span className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                      {sourceRequestOpen ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
                      Conversa da solicitação de origem
                    </span>
                    {hasUnseenClientReply(sourceRequestComments) && (
                      <span className="flex items-center gap-1 rounded-full bg-warning-bg px-2 py-0.5 text-xs font-medium text-warning-text">
                        <AlertCircle size={12} aria-hidden />
                        Resposta não vista
                      </span>
                    )}
                  </button>
                  <LoadNotice className="mx-3 mb-2" queries={sourceRequestOpen ? [] : [['a conversa da solicitação', sourceRequestCommentsQuery]]} />
                  {sourceRequestOpen && (
                    <div id="source-request-conversation" className="border-t border-border px-3 pb-3 pt-2">
                      <p className="mb-2 text-xs text-muted-foreground">O que o cliente escreveu ao pedir este serviço. Responder aqui fala na solicitação, não na tarefa.</p>
                      <Comments entityType="request" entityId={task.sourceRequestId} currentUserId={currentUserId} role={role} />
                    </div>
                  )}
                </section>
              )}
            </div>
          )}

          {tab === 'documents' && documentsQuery.isLoadingError && <LoadError what="os documentos" query={documentsQuery} />}
          {tab === 'documents' && documents && (
            <div className="space-y-5">
              {!isStaff && !!documents.approvals?.length && (
                <div>
                  <h4 className="mb-2 text-sm font-semibold text-foreground">Aprovações</h4>
                  <div className="divide-y divide-border overflow-hidden rounded-lg border border-border">
                    {documents.approvals.map((a) => <PortalApproval key={a.id} approval={a} onChanged={refreshDocuments} />)}
                  </div>
                </div>
              )}
              <div>
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">A cobrar do cliente</p>
                {documents.requirements.length === 0 && <p className="text-sm text-muted-foreground">Nenhum documento a cobrar.</p>}
                <div className="space-y-2">
                  {documents.requirements.map((r) => role === 'CLIENT' ? (
                    <div key={r.id} className="rounded-lg border border-border bg-surface">
                      <ClientDocumentRow
                        doc={{
                          name: r.name, status: r.status, rejectionReason: r.rejectionReason,
                          fileName: r.attachment?.filename ?? null, fileUrl: r.signedUrl, fileSize: r.attachment?.size ?? null,
                          uploadedAt: r.attachment?.createdAt ?? null, clientCanChange: !!r.clientCanChange,
                        }}
                        closed={task.status === 'DONE' || task.status === 'DISREGARDED'}
                        busy={(uploadRequirementMutation.isPending && uploadRequirementMutation.variables?.reqId === r.id)
                          || (removeClientFileMutation.isPending && removeClientFileMutation.variables === r.id)
                          || (notApplicableMutation.isPending && notApplicableMutation.variables?.reqId === r.id)}
                        onUpload={(file) => uploadRequirementMutation.mutate({ reqId: r.id, file })}
                        onRemove={() => removeClientFileMutation.mutate(r.id)}
                        onNotApplicable={(value) => notApplicableMutation.mutate({ reqId: r.id, value })}
                      />
                    </div>
                  ) : (
                    <div key={r.id} className="bg-neutral-bg rounded-lg px-3 py-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-sm text-foreground">{r.name}</span>
                        <span className={cn(
                          'text-xs font-medium px-2 py-0.5 rounded-full',
                          r.status === 'PENDING' && 'bg-neutral-bg text-neutral-text border border-border',
                          r.status === 'UPLOADED' && 'bg-blue-500/10 text-accent-hover',
                          (r.status === 'APPROVED' || r.status === 'NOT_APPLICABLE') && 'bg-success-bg text-success-text',
                          r.status === 'REJECTED' && 'bg-danger-bg text-danger-text',
                        )}>
                          {{ PENDING: 'Pendente', UPLOADED: 'Enviado', APPROVED: 'Aprovado', REJECTED: 'Rejeitado', NOT_APPLICABLE: 'Nada a enviar' }[r.status]}
                        </span>
                      </div>
                      {r.rejectionReason && <p className="text-xs text-danger-text mt-1">Motivo: {r.rejectionReason}</p>}
                      {r.signedUrl && (
                        <a href={r.signedUrl} target="_blank" rel="noopener noreferrer" className="text-xs text-info-text hover:underline mt-1 block">
                          Ver arquivo enviado
                        </a>
                      )}
                      {canEdit && r.status === 'UPLOADED' && (
                        <div className="flex gap-2 mt-2">
                          <button onClick={() => reviewRequirementMutation.mutate({ reqId: r.id, decision: 'APPROVED', attachmentId: r.attachment?.id })} className="text-xs text-success-text hover:underline">
                            Aprovar
                          </button>
                          <button
                            onClick={async () => {
                              const reason = await askText({
                                title: `Rejeitar "${r.name}"`, label: 'Motivo da rejeição',
                                description: 'O cliente vê o motivo e envia o documento de novo.',
                                placeholder: 'Ex.: arquivo ilegível, falta a página 2', confirmLabel: 'Rejeitar documento', danger: true,
                              })
                              if (reason) reviewRequirementMutation.mutate({ reqId: r.id, decision: 'REJECTED', rejectionReason: reason, attachmentId: r.attachment?.id })
                            }}
                            className="text-xs text-danger-text hover:underline"
                          >
                            Rejeitar
                          </button>
                        </div>
                      )}
                      {canEdit && r.status === 'NOT_APPLICABLE' && (
                        <button
                          onClick={async () => {
                            const reason = await askText({
                              title: `Contestar "Nada a enviar" — ${r.name}`, label: 'Por que o cliente precisa enviar este documento?',
                              confirmLabel: 'Contestar', danger: true,
                            })
                            if (reason) reviewRequirementMutation.mutate({ reqId: r.id, decision: 'REJECTED', rejectionReason: reason })
                          }}
                          className="text-xs text-danger-text hover:underline mt-2"
                        >
                          Contestar "Nada a enviar"
                        </button>
                      )}
                      {(r.status === 'PENDING' || r.status === 'REJECTED') && (
                        <label className="inline-block mt-2 cursor-pointer">
                          <input type="file" accept={UPLOAD_ACCEPT} className="hidden" onChange={(e) => {
                            const file = e.target.files?.[0]
                            if (file) uploadRequirementMutation.mutate({ reqId: r.id, file })
                            e.target.value = ''
                          }} />
                          <span className="text-xs text-info-text hover:underline">Enviar arquivo</span>
                        </label>
                      )}
                    </div>
                  ))}
                </div>
                {canEdit && (
                  <button
                    onClick={async () => {
                      const name = await askText({ title: 'Documento a cobrar do cliente', label: 'Nome do documento', placeholder: 'Ex.: Extrato bancário de outubro', confirmLabel: 'Adicionar' })
                      if (name) addRequirementMutation.mutate(name)
                    }}
                    className="text-xs text-info-text hover:underline mt-2"
                  >
                    + Adicionar documento a cobrar
                  </button>
                )}
              </div>

              <div>
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">A entregar ao cliente</p>
                {documents.deliverables.length === 0 && <p className="text-sm text-muted-foreground">Nenhum documento a entregar.</p>}
                <div className="space-y-2">
                  {documents.deliverables.map((d) => (
                    <div key={d.id} className="bg-neutral-bg rounded-lg px-3 py-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm text-foreground">
                          {d.name}
                          {d.requiresPayment && <span className="ml-2 text-xs text-muted-foreground">guia de pagamento</span>}
                        </span>
                        <span className={cn('text-xs font-medium px-2 py-0.5 rounded-full', d.deliveredAt ? 'bg-success-bg text-success-text' : 'bg-neutral-bg text-neutral-text')}>
                          {d.deliveredAt ? 'Entregue' : 'Pendente'}
                        </span>
                      </div>
                      {d.requiresPayment && d.amount && (
                        <p className="text-xs text-muted-foreground mt-1">
                          {formatBRL(d.amount)}{d.paymentDueDate && ` · vence ${formatDateOnlyUTC(d.paymentDueDate)}`}
                        </p>
                      )}
                      {d.signedUrl && (
                        <a href={d.signedUrl} target="_blank" rel="noopener noreferrer" className="text-xs text-info-text hover:underline mt-1 block">
                          Ver arquivo entregue
                        </a>
                      )}
                      {canEdit && (
                        <label className="inline-block mt-2 cursor-pointer">
                          <input type="file" accept={UPLOAD_ACCEPT} className="hidden" onChange={(e) => {
                            const file = e.target.files?.[0]
                            if (file) void startDelivery(d, file)
                            e.target.value = ''
                          }} />
                          <span className="text-xs text-accent-hover hover:underline">{d.deliveredAt ? 'Substituir arquivo' : 'Enviar arquivo'}</span>
                        </label>
                      )}
                      {pendingDelivery?.reqId === d.id && (
                        <PaymentFields
                          initialAmount={pendingDelivery.read?.amount ?? d.amount}
                          initialDueDate={pendingDelivery.read?.dueDate ?? d.paymentDueDate ?? task.dueDate}
                          submitLabel={`Enviar ${pendingDelivery.file.name}`}
                          pending={deliverMutation.isPending}
                          onSubmit={(payment) => deliverMutation.mutate({ reqId: d.id, file: pendingDelivery.file, payment, acceptWarnings: pendingDelivery.acceptWarnings })}
                          onCancel={() => setPendingDelivery(null)}
                        />
                      )}
                    </div>
                  ))}
                </div>
                {canEdit && (addingDeliverable ? (
                  <AddDeliverableForm
                    pending={addDeliverableMutation.isPending}
                    onSubmit={(v) => addDeliverableMutation.mutate(v)}
                    onCancel={() => setAddingDeliverable(false)}
                  />
                ) : (
                  <button onClick={() => setAddingDeliverable(true)} className="text-xs text-accent-hover hover:underline mt-2">
                    + Adicionar documento a entregar
                  </button>
                ))}
              </div>

              {isStaff && <ApprovalsSection taskId={task.id} canEdit={canEdit} visibleToClient={task.visibleToClient} />}
            </div>
          )}

          {tab === 'attachments' && (
            <div className="space-y-2">
              {attachmentsQuery.isLoadingError && <LoadError what="os anexos" query={attachmentsQuery} className="py-6" />}
              {attachmentsQuery.data?.length === 0 && (
                <p className="text-sm text-muted-foreground">Nenhum anexo ainda.</p>
              )}
              {attachments.map((a) => {
                const isDeleted = !!a.deletedAt
                return (
                  <div
                    key={a.id}
                    className={cn(
                      'flex items-start justify-between rounded-lg px-3 py-2.5 gap-2',
                      isDeleted ? 'bg-danger-bg border border-danger-text/30' : 'bg-neutral-bg',
                    )}
                  >
                    <div className="flex items-start gap-2 min-w-0">
                      {isDeleted
                        ? <Trash2 size={14} className="text-danger-text flex-shrink-0 mt-0.5" />
                        : <Paperclip size={14} className="text-muted-foreground flex-shrink-0 mt-0.5" />
                      }
                      <div className="min-w-0">
                        {isDeleted ? (
                          <span className="text-sm text-danger-text line-through block truncate">{a.filename}</span>
                        ) : (
                          <a
                            href={a.signedUrl ?? '#'}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-sm text-info-text hover:underline block truncate"
                          >
                            {a.filename}
                          </a>
                        )}
                        <p className="text-xs text-muted-foreground mt-0.5">
                          {(a.size / 1024).toFixed(0)} KB
                          {' · '}
                          <span>Adicionado por {a.uploaderName}</span>
                          {' · '}
                          {new Date(a.createdAt).toLocaleString('pt-BR')}
                        </p>
                        <AttachmentPurposeLine purpose={a.purpose ?? null} />
                        {isDeleted && (
                          <p className="text-xs text-danger-text mt-0.5">
                            Removido por {a.deletedByName} · {new Date(a.deletedAt!).toLocaleString('pt-BR')}
                          </p>
                        )}
                      </div>
                    </div>
                    {!isDeleted && canEdit && (
                      <button
                        type="button"
                        onClick={() => deleteAttachmentMutation.mutate(a.id)}
                        className="text-xs text-danger-text hover:text-danger-hover flex-shrink-0 mt-0.5"
                      >
                        Remover
                      </button>
                    )}
                  </div>
                )
              })}
              {!attachments.some((a) => !a.deletedAt) && attachments.length > 0 && (
                <p className="text-xs text-muted-foreground pt-1">Todos os anexos foram removidos.</p>
              )}
              {canEdit && (
                <label className="flex items-center gap-2 cursor-pointer pt-1">
                  <input
                    type="file"
                    accept={UPLOAD_ACCEPT}
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0]
                      if (file) uploadMutation.mutate(file)
                      e.target.value = ''
                    }}
                  />
                  <span className="text-sm text-info-text hover:underline">
                    {uploadMutation.isPending ? 'Enviando...' : '+ Adicionar arquivo'}
                  </span>
                </label>
              )}
            </div>
          )}

          {tab === 'protocols' && (
            <div className="space-y-4">
              <Button size="sm" onClick={() => setCreatingProtocol(true)} className="gap-2">
                <Stamp size={14} />
                Criar protocolo
              </Button>

              <LoadNotice queries={[['os anexos', attachmentsQuery]]} />

              {protocolsQuery.isLoadingError ? (
                <LoadError what="os protocolos" query={protocolsQuery} className="py-6" />
              ) : protocolsQuery.isPending ? (
                <p className="text-sm text-muted-foreground">Carregando...</p>
              ) : protocols.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nenhum protocolo criado pra esta tarefa.</p>
              ) : (
                <div className="space-y-2">
                  {protocols.map((p) => (
                    <ProtocolOfficeCard key={p.id} protocol={p} taskId={task.id} onReceipt={openProtocolReceipt} />
                  ))}
                </div>
              )}

              {creatingProtocol && (
                <div className="rounded-lg border border-border p-4 space-y-3">
                  <div className="flex rounded-md border border-border overflow-hidden w-fit">
                    <button
                      type="button"
                      onClick={() => setProtocolMode('attachment')}
                      className={cn('px-3 py-1.5 text-sm font-medium', protocolMode === 'attachment' ? 'bg-accent text-accent-foreground' : 'bg-surface text-muted-foreground')}
                    >
                      Anexo existente
                    </button>
                    <button
                      type="button"
                      onClick={() => setProtocolMode('text')}
                      className={cn('px-3 py-1.5 text-sm font-medium', protocolMode === 'text' ? 'bg-accent text-accent-foreground' : 'bg-surface text-muted-foreground')}
                    >
                      Só texto
                    </button>
                  </div>

                  <input
                    placeholder="Título do protocolo"
                    value={protocolTitle}
                    onChange={(e) => setProtocolTitle(e.target.value)}
                    className="flex h-9 w-full rounded-md border border-border bg-surface text-foreground px-3 text-sm"
                  />

                  <input
                    type="date"
                    value={protocolDueDate}
                    onChange={(e) => setProtocolDueDate(e.target.value)}
                    className="flex h-9 w-full rounded-md border border-border bg-surface text-foreground px-3 text-sm"
                  />

                  {protocolMode === 'attachment' ? (
                    <select
                      value={protocolAttachmentId}
                      onChange={(e) => setProtocolAttachmentId(e.target.value)}
                      className="flex h-9 w-full rounded-md border border-border bg-surface text-foreground px-3 text-sm"
                    >
                      <option value="">Selecione um anexo já enviado nesta tarefa</option>
                      {attachments.filter((a) => !a.deletedAt).map((a) => (
                        <option key={a.id} value={a.id}>{a.filename}</option>
                      ))}
                    </select>
                  ) : (
                    <textarea
                      rows={3}
                      placeholder="Texto do aviso formal"
                      value={protocolContent}
                      onChange={(e) => setProtocolContent(e.target.value)}
                      className="flex w-full rounded-md border border-border bg-surface text-foreground px-3 py-2 text-sm resize-none"
                    />
                  )}

                  <div className="flex flex-wrap items-center gap-3">
                    <label className="flex items-center gap-2 text-sm text-foreground">
                      <input type="checkbox" checked={protocolRequiresPayment} onChange={(e) => setProtocolRequiresPayment(e.target.checked)} />
                      Guia de pagamento
                    </label>
                    {protocolRequiresPayment && (
                      <input
                        placeholder="Valor (1.234,56)"
                        inputMode="decimal"
                        value={protocolAmount}
                        onChange={(e) => setProtocolAmount(e.target.value)}
                        className="flex h-9 w-40 rounded-md border border-border bg-surface text-foreground px-3 text-sm"
                      />
                    )}
                  </div>

                  <div className="flex justify-end gap-2">
                    <Button variant="outline" onClick={() => setCreatingProtocol(false)}>Cancelar</Button>
                    <Button
                      onClick={() => createProtocolMutation.mutate()}
                      disabled={
                        createProtocolMutation.isPending || !protocolTitle.trim() ||
                        (protocolRequiresPayment && !isValidAmount(protocolAmount)) ||
                        (protocolMode === 'attachment' ? !protocolAttachmentId : !protocolContent.trim())
                      }
                      className="bg-accent hover:bg-accent-hover text-accent-foreground"
                    >
                      {createProtocolMutation.isPending ? 'Criando...' : 'Criar'}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'history' && (
            <div className="relative pl-4">
              {historyQuery.isLoadingError && <LoadError what="o histórico" query={historyQuery} className="py-6" />}
              {historyQuery.data?.length === 0 && (
                <p className="text-sm text-muted-foreground">Sem histórico ainda.</p>
              )}
              <div className="absolute left-1.5 top-0 bottom-0 w-px bg-border" />
              {history.map((h) => (
                <div key={h.id} className="relative mb-4 last:mb-0">
                  <div className="absolute -left-[11px] top-1.5 w-2 h-2 rounded-full bg-accent" />
                  <p className="text-xs text-muted-foreground">
                    <span className="font-medium text-foreground">{h.actorName}</span>
                    {' — '}
                    {formatHistoryAction(h, userName, statusLabels)}
                  </p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {new Date(h.createdAt).toLocaleString('pt-BR')}
                  </p>
                </div>
              ))}
            </div>
          )}

          </div>
        </div>
        {updating && (
          <TaskUpdateDialog
            title="Atualizar pelo modelo"
            target={{ taskId: task.id }}
            // The task may be another one now: the list behind shows which
            onClose={(started) => { setUpdating(false); if (started) onClose() }}
          />
        )}
      </aside>
      </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

// A field's local value that follows its source when the source changes, unless the person changed it
function useSyncedValue(source: string): [string, (v: string) => void] {
  const [value, setValue] = useState(source)
  const [seen, setSeen] = useState(source)
  if (source !== seen) {
    setSeen(source)
    if (value === seen) setValue(source)
  }
  return [value, setValue]
}

// One field of the task in the drawer: its name above, the control or the value below
function DrawerField({ label, htmlFor, hint, children }: { label: string; htmlFor?: string; hint?: string; children: React.ReactNode }) {
  return (
    <li className="min-w-0">
      {htmlFor
        ? <label htmlFor={htmlFor} className="mb-1 block text-xs font-medium text-muted-foreground">{label}</label>
        : <span className="mb-1 block text-xs font-medium text-muted-foreground">{label}</span>}
      {children}
      {hint && <p className="mt-1 text-[11px] text-muted-foreground">{hint}</p>}
    </li>
  )
}

const REVIEW_LABEL: Record<string, { text: string; className: string }> = {
  PENDING_REVIEW: { text: 'Em conferência', className: 'text-warning-text' },
  APPROVED: { text: 'Aprovado', className: 'text-success-text' },
  REJECTED: { text: 'Recusado', className: 'text-danger-text' },
  REPLACED: { text: 'Substituído antes da conferência', className: 'text-muted-foreground' },
  REMOVED_BY_CLIENT: { text: 'Removido pelo cliente', className: 'text-muted-foreground' },
}

// "Ponto do mês · Recusado" / "Holerites · Entregue ao cliente" under each attachment
function AttachmentPurposeLine({ purpose }: { purpose: AttachmentPurpose | null }) {
  if (!purpose) return null
  if (purpose.kind === 'REQUIREMENT') {
    const review = purpose.review ? REVIEW_LABEL[purpose.review] : null
    return (
      <div className="mt-0.5 text-xs">
        <p className={cn('font-medium', review?.className)}>
          {purpose.name}{review && ` · ${review.text}`}{purpose.current && ' · versão atual'}
        </p>
        {purpose.review === 'REJECTED' && purpose.rejectionReason && (
          <p className="text-muted-foreground">
            {purpose.rejectionReason}{purpose.reviewedByName && ` — por ${purpose.reviewedByName}`}
            {purpose.reviewedAt && ` em ${new Date(purpose.reviewedAt).toLocaleDateString('pt-BR')}`}
          </p>
        )}
        {purpose.review === 'APPROVED' && purpose.reviewedByName && (
          <p className="text-muted-foreground">por {purpose.reviewedByName}{purpose.reviewedAt && ` em ${new Date(purpose.reviewedAt).toLocaleDateString('pt-BR')}`}</p>
        )}
      </div>
    )
  }
  const text = {
    DELIVERABLE: `${purpose.name} · Entregue ao cliente`,
    APPROVAL_FILE: `Aprovação do cliente: ${purpose.name}`,
    APPROVAL_PROOF: `Comprovante da aprovação fora da plataforma: ${purpose.name}`,
    PROTOCOL: `Documento enviado ao cliente: ${purpose.name}`,
  }[purpose.kind]
  return <p className="mt-0.5 text-xs font-medium text-info-text">{text}</p>
}
