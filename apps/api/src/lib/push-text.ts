import type { NotificationEvent } from '@prisma/client'

// What only the office hears about
export const OFFICE_EVENTS = [
  'REQUEST_CREATED', 'RECURRING_GENERATION_FAILED', 'SLA_DIGEST', 'TASK_ASSUMED', 'APPROVAL_CHANGES_REQUESTED',
] as const satisfies NotificationEvent[]

export type ClientEvent = Exclude<NotificationEvent, (typeof OFFICE_EVENTS)[number]>

// Shown on the locked screen, and passes through Expo, Apple and Google: always the same words, never an amount,
// a title or a name. A new event does not compile until it is here or in the list above
export const CLIENT_PUSH_TEXT: Record<ClientEvent, string> = {
  TASK_CREATED: 'Você tem uma tarefa nova.',
  RECURRING_TASKS_CREATED: 'Você tem tarefas novas.',
  RECURRING_TASKS_ADJUSTED: 'O escritório atualizou suas tarefas.',
  RECURRING_TASKS_COMPLETED: 'Tarefas suas foram concluídas.',
  TASK_MOVED: 'Uma tarefa sua mudou de etapa.',
  TASK_COMPLETED: 'Uma tarefa sua foi concluída.',
  TASK_COMMENT_ADDED: 'Você recebeu uma mensagem do escritório.',
  TASK_BLOCKED: 'Há uma pendência esperando você.',
  REQUEST_APPROVED: 'Sua solicitação foi aprovada.',
  REQUEST_REJECTED: 'Sua solicitação foi respondida.',
  REQUEST_NEEDS_INFO: 'Sua solicitação precisa de mais informação.',
  REQUEST_COMMENT_ADDED: 'Você recebeu uma mensagem do escritório.',
  REQUEST_CANCELLED: 'Sua solicitação foi cancelada pelo escritório.',
  PROTOCOL_CREATED: 'Você recebeu um documento novo.',
  PROTOCOL_UPDATED: 'Um documento seu foi atualizado.',
  DOCUMENT_REJECTED: 'Um documento enviado precisa ser corrigido.',
  APPROVAL_REQUESTED: 'O escritório espera sua aprovação.',
  // Not "tomorrow": the phone may be off and show it later
  DUE_REMINDER: 'Há um vencimento próximo esperando você.',
}
