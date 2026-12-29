// apps/api/src/lib/template.ts
import type { TextChannel } from '@/lib/default-templates'
import type { NotificationEvent } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { DEFAULT_TEMPLATES } from '@/lib/default-templates'

export interface TemplateVars {
  clientName: string
  orgName: string
  taskTitle?: string
  requestTitle?: string
  rejectionReason?: string
  fromColumn?: string
  toColumn?: string
  dueDate?: string         // the day, dd/mm/aaaa (DUE_REMINDER)
  portalUrl: string
  commentText?: string
  commentAuthorName?: string
  documentName?: string      // novo — nome do documento rejeitado (DOCUMENT_REJECTED)
  templateTitle?: string     // novo — título do template de recorrência (RECURRING_GENERATION_FAILED)
  errorMessage?: string      // novo — mensagem de erro da geração (RECURRING_GENERATION_FAILED)
  taskCount?: string       // novo — quantidade total de tarefas em alerta (SLA_DIGEST)
  criticalCount?: string   // novo — quantidade em nível crítico (SLA_DIGEST)
  taskListText?: string    // novo — lista formatada em texto simples, uma tarefa por linha (SLA_DIGEST)
  protocolTitle?: string   // novo — título do protocolo (PROTOCOL_CREATED e PROTOCOL_UPDATED)
  approvalTitle?: string   // title of the approval request (APPROVAL_*)
  assumedByName?: string   // colleague who took over the task(s) (TASK_ASSUMED)
  paymentInfo?: string     // "\nValor: R$ 1.234,56 — vencimento 20/11/2026" em guia de pagamento, '' nos demais (PROTOCOL_CREATED e PROTOCOL_UPDATED)
}

export const PREVIEW_VARS: TemplateVars = {
  clientName: 'João Silva',
  orgName: 'Escritório G2A',
  taskTitle: 'Abertura de LTDA',
  fromColumn: 'Documentação Pendente',
  toColumn: 'Em Revisão',
  dueDate: '30/06/2026',
  portalUrl: 'https://tramita.autohubs.com.br/portal',
  commentText: 'Documento recebido, obrigado!',
  commentAuthorName: 'Dr. Carlos Mendes',
  documentName: 'Extrato bancário',
  templateTitle: 'Folha de pagamento',
  errorMessage: 'Coluna do processo não encontrada',
  taskCount: '3',
  criticalCount: '1',
  taskListText: '- Abertura de LTDA (João Silva) — vence 20/10/2026 [crítico]\n- Folha de pagamento (Maria Souza) — meta 25/10/2026 [atenção]',
  protocolTitle: 'Guia de DARF — Outubro/2026',
  paymentInfo: '\nValor: R$ 1.234,56 — vencimento 20/11/2026',
  requestTitle: 'Alteração de endereço',
  rejectionReason: 'Falta o comprovante de residência',
  approvalTitle: 'Folha de outubro',
  assumedByName: 'Ana Paula',
}

// The example of the notices whose list is not the one of the office's daily summary
const PREVIEW_BY_EVENT: Partial<Record<NotificationEvent, Partial<TemplateVars>>> = {
  DUE_REMINDER: {
    clientName: 'Padaria Central Ltda', dueDate: '20/11/2026', taskCount: '2',
    taskListText: '- Pagar: DAS 10/2026 — R$ 1.234,56\n- Enviar: Extrato bancário (Fechamento contábil)',
  },
}
export const previewVars = (event: NotificationEvent): TemplateVars => ({ ...PREVIEW_VARS, ...PREVIEW_BY_EVENT[event] })

export type TemplateVarKey = keyof TemplateVars

// What each notice actually fills when sent (from what its emitter and the worker provide).
// A variable outside this list goes out empty — the template screen only offers these.
const CLIENT_BASE = ['clientName', 'orgName', 'portalUrl'] as const
export const EVENT_VARIABLES: Record<NotificationEvent, readonly TemplateVarKey[]> = {
  TASK_CREATED: [...CLIENT_BASE, 'taskTitle'],
  RECURRING_TASKS_CREATED: [...CLIENT_BASE, 'taskCount', 'taskListText'],
  RECURRING_TASKS_ADJUSTED: [...CLIENT_BASE, 'taskCount', 'taskListText'],
  RECURRING_TASKS_COMPLETED: [...CLIENT_BASE, 'taskCount', 'taskListText'],
  TASK_MOVED: [...CLIENT_BASE, 'taskTitle', 'fromColumn', 'toColumn'],
  TASK_COMPLETED: [...CLIENT_BASE, 'taskTitle'],
  TASK_COMMENT_ADDED: [...CLIENT_BASE, 'taskTitle', 'commentText', 'commentAuthorName'],
  TASK_BLOCKED: [...CLIENT_BASE, 'taskTitle'],
  DOCUMENT_REJECTED: [...CLIENT_BASE, 'taskTitle', 'documentName', 'rejectionReason'],
  REQUEST_CREATED: [...CLIENT_BASE, 'requestTitle'],
  REQUEST_APPROVED: [...CLIENT_BASE, 'requestTitle'],
  REQUEST_REJECTED: [...CLIENT_BASE, 'requestTitle', 'rejectionReason'],
  REQUEST_NEEDS_INFO: [...CLIENT_BASE, 'requestTitle', 'commentText'],
  REQUEST_COMMENT_ADDED: [...CLIENT_BASE, 'requestTitle', 'commentText', 'commentAuthorName'],
  REQUEST_CANCELLED: [...CLIENT_BASE, 'requestTitle', 'rejectionReason'],
  PROTOCOL_CREATED: [...CLIENT_BASE, 'protocolTitle', 'paymentInfo'],
  PROTOCOL_UPDATED: [...CLIENT_BASE, 'protocolTitle', 'paymentInfo'],
  APPROVAL_REQUESTED: [...CLIENT_BASE, 'taskTitle', 'approvalTitle', 'commentText'],
  DUE_REMINDER: [...CLIENT_BASE, 'dueDate', 'taskCount', 'taskListText'],
  // Office-side notices
  RECURRING_GENERATION_FAILED: ['orgName', 'portalUrl', 'templateTitle', 'errorMessage'],
  SLA_DIGEST: ['orgName', 'portalUrl', 'taskCount', 'criticalCount', 'taskListText'],
  TASK_ASSUMED: [...CLIENT_BASE, 'taskTitle', 'assumedByName'],
  APPROVAL_CHANGES_REQUESTED: [...CLIENT_BASE, 'taskTitle', 'approvalTitle', 'commentText', 'commentAuthorName'],
}

export function renderTemplate(body: string, vars: TemplateVars): string {
  return body.replace(/\{\{(\w+)\}\}/g, (_, key) => vars[key as keyof TemplateVars] ?? '')
}

export async function getTemplate(
  organizationId: string,
  event: NotificationEvent,
  channel: TextChannel,
): Promise<{ body: string; subject?: string | null }> {
  const custom = await prisma.messageTemplate.findUnique({
    where: { organizationId_event_channel: { organizationId, event, channel } },
  })
  return custom ?? DEFAULT_TEMPLATES[event][channel]
}
