// apps/api/src/lib/default-templates.ts
import type { MessageChannel, NotificationEvent } from '@prisma/client'

// The push of the app has no template: fixed text (push-text.ts)
export type TextChannel = Exclude<MessageChannel, 'PUSH'>

type TemplateEntry = { subject?: string; body: string }
type TemplateMap = Record<NotificationEvent, Record<TextChannel, TemplateEntry>>

export const DEFAULT_TEMPLATES: TemplateMap = {
  TASK_CREATED: {
    WHATSAPP: { body: 'Olá, {{clientName}}! Um novo processo *{{taskTitle}}* foi aberto para você.\n\nAcompanhe: {{portalUrl}}' },
    EMAIL: { subject: 'Novo processo — {{taskTitle}}', body: 'Olá, {{clientName}}!\n\nUm novo processo foi aberto: *{{taskTitle}}*.\n\nAcompanhe em: {{portalUrl}}' },
  },
  RECURRING_TASKS_CREATED: {
    WHATSAPP: { body: 'Olá, {{clientName}}! Estas são as suas próximas tarefas com {{orgName}}:\n\n{{taskListText}}\n\nAcompanhe e envie os documentos: {{portalUrl}}' },
    EMAIL: { subject: 'Suas próximas tarefas com {{orgName}}', body: 'Olá, {{clientName}}!\n\nEstas são as suas próximas tarefas com {{orgName}}:\n\n{{taskListText}}\n\nAcompanhe e envie os documentos em: {{portalUrl}}' },
  },
  RECURRING_TASKS_ADJUSTED: {
    WHATSAPP: { body: 'Olá, {{clientName}}! {{orgName}} atualizou estas tarefas:\n\n{{taskListText}}\n\nAcompanhe e envie os documentos: {{portalUrl}}' },
    EMAIL: { subject: '{{orgName}} atualizou suas tarefas', body: 'Olá, {{clientName}}!\n\n{{orgName}} atualizou estas tarefas:\n\n{{taskListText}}\n\nAcompanhe e envie os documentos em: {{portalUrl}}' },
  },
  RECURRING_TASKS_COMPLETED: {
    WHATSAPP: { body: 'Olá, {{clientName}}! {{orgName}} concluiu estas tarefas:\n\n{{taskListText}}\n\nAcompanhe: {{portalUrl}}' },
    EMAIL: { subject: '{{orgName}} concluiu {{taskCount}} tarefas', body: 'Olá, {{clientName}}!\n\n{{orgName}} concluiu estas tarefas:\n\n{{taskListText}}\n\nAcompanhe em: {{portalUrl}}' },
  },
  TASK_MOVED: {
    WHATSAPP: { body: 'Olá, {{clientName}}! Seu processo *{{taskTitle}}* avançou de *{{fromColumn}}* para *{{toColumn}}*.\n\nAcompanhe: {{portalUrl}}' },
    EMAIL: { subject: 'Atualização — {{taskTitle}}', body: 'Olá, {{clientName}}!\n\nSeu processo *{{taskTitle}}* avançou de *{{fromColumn}}* para *{{toColumn}}*.\n\nAcompanhe em: {{portalUrl}}' },
  },
  TASK_COMPLETED: {
    WHATSAPP: { body: 'Olá, {{clientName}}! Seu processo *{{taskTitle}}* foi concluído!\n\nAcompanhe: {{portalUrl}}' },
    EMAIL: { subject: 'Processo concluído — {{taskTitle}}', body: 'Olá, {{clientName}}!\n\nSeu processo *{{taskTitle}}* foi concluído com sucesso!\n\nAcompanhe em: {{portalUrl}}' },
  },
  TASK_COMMENT_ADDED: {
    WHATSAPP: { body: 'Olá, {{clientName}}! Novo comentário em *{{taskTitle}}*:\n\n"{{commentText}}"\n\n— {{commentAuthorName}}\n\nAcompanhe: {{portalUrl}}' },
    EMAIL: { subject: 'Novo comentário — {{taskTitle}}', body: 'Olá, {{clientName}}!\n\nNovo comentário em *{{taskTitle}}*:\n\n"{{commentText}}"\n\n— {{commentAuthorName}}\n\nAcompanhe em: {{portalUrl}}' },
  },
  SLA_DIGEST: {
    WHATSAPP: { body: 'Olá! Você tem {{taskCount}} tarefa(s) com prazo próximo, sendo {{criticalCount}} crítica(s).\n\n{{taskListText}}\n\nAcesse: {{portalUrl}}' },
    EMAIL: {
      subject: 'Resumo de prazos — {{taskCount}} tarefa(s) em alerta',
      body: 'Olá!\n\nVocê tem {{taskCount}} tarefa(s) com prazo próximo, sendo {{criticalCount}} crítica(s):\n\n{{taskListText}}\n\nAcesse o painel: {{portalUrl}}',
    },
  },
  TASK_BLOCKED: {
    WHATSAPP: { body: 'Olá, {{clientName}}! A tarefa *{{taskTitle}}* está com impedimento e precisa da sua atenção.\n\nAcesse: {{portalUrl}}' },
    EMAIL: { subject: 'Tarefa com impedimento — {{taskTitle}}', body: 'Olá, {{clientName}}!\n\nA tarefa *{{taskTitle}}* está com impedimento e precisa da sua atenção.\n\nAcesse: {{portalUrl}}' },
  },
  REQUEST_CREATED: {
    WHATSAPP: { body: 'Nova solicitação de {{clientName}}: *{{requestTitle}}*.' },
    EMAIL: { subject: 'Nova solicitação — {{requestTitle}}', body: 'Olá!\n\nO cliente {{clientName}} abriu uma nova solicitação: *{{requestTitle}}*.\n\nAcesse o painel para avaliar: {{portalUrl}}' },
  },
  REQUEST_APPROVED: {
    WHATSAPP: { body: 'Olá, {{clientName}}! Sua solicitação *{{requestTitle}}* foi aprovada e já está em andamento.\n\nAcompanhe: {{portalUrl}}' },
    EMAIL: { subject: 'Solicitação aprovada — {{requestTitle}}', body: 'Olá, {{clientName}}!\n\nSua solicitação *{{requestTitle}}* foi aprovada e já está em andamento.\n\nAcompanhe em: {{portalUrl}}' },
  },
  REQUEST_REJECTED: {
    WHATSAPP: { body: 'Olá, {{clientName}}! Sua solicitação *{{requestTitle}}* não foi aprovada.\n\nMotivo: {{rejectionReason}}\n\nAcompanhe: {{portalUrl}}' },
    EMAIL: { subject: 'Solicitação não aprovada — {{requestTitle}}', body: 'Olá, {{clientName}}!\n\nSua solicitação *{{requestTitle}}* não foi aprovada.\n\nMotivo: {{rejectionReason}}\n\nAcompanhe em: {{portalUrl}}' },
  },
  RECURRING_GENERATION_FAILED: {
    WHATSAPP: { body: 'Falha ao gerar a tarefa recorrente *{{templateTitle}}*: {{errorMessage}}' },
    EMAIL: { subject: 'Falha na geração de tarefa recorrente — {{templateTitle}}', body: 'A geração automática da tarefa recorrente *{{templateTitle}}* falhou.\n\nMotivo: {{errorMessage}}\n\nAcesse o painel pra reprocessar: {{portalUrl}}' },
  },
  DOCUMENT_REJECTED: {
    WHATSAPP: { body: 'Olá, {{clientName}}! O documento *{{documentName}}* enviado em *{{taskTitle}}* foi rejeitado.\n\nMotivo: {{rejectionReason}}\n\nEnvie novamente: {{portalUrl}}' },
    EMAIL: { subject: 'Documento rejeitado — {{documentName}}', body: 'Olá, {{clientName}}!\n\nO documento *{{documentName}}* enviado em *{{taskTitle}}* foi rejeitado.\n\nMotivo: {{rejectionReason}}\n\nEnvie novamente em: {{portalUrl}}' },
  },
  REQUEST_NEEDS_INFO: {
    WHATSAPP: { body: 'Olá, {{clientName}}! Precisamos de mais informações sobre sua solicitação *{{requestTitle}}*:\n\n"{{commentText}}"\n\nResponda por lá: {{portalUrl}}' },
    EMAIL: { subject: 'Precisamos de mais informações — {{requestTitle}}', body: 'Olá, {{clientName}}!\n\nPrecisamos de mais informações sobre sua solicitação *{{requestTitle}}*:\n\n"{{commentText}}"\n\nResponda em: {{portalUrl}}' },
  },
  REQUEST_COMMENT_ADDED: {
    WHATSAPP: { body: 'Olá, {{clientName}}! Novo comentário em sua solicitação *{{requestTitle}}*:\n\n"{{commentText}}"\n\n— {{commentAuthorName}}\n\nAcompanhe: {{portalUrl}}' },
    EMAIL: { subject: 'Novo comentário — {{requestTitle}}', body: 'Olá, {{clientName}}!\n\nNovo comentário em sua solicitação *{{requestTitle}}*:\n\n"{{commentText}}"\n\n— {{commentAuthorName}}\n\nAcompanhe em: {{portalUrl}}' },
  },
  REQUEST_CANCELLED: {
    WHATSAPP: { body: 'Olá, {{clientName}}! Sua solicitação *{{requestTitle}}*, já aprovada, foi cancelada pelo escritório.\n\nMotivo: {{rejectionReason}}\n\nAcompanhe: {{portalUrl}}' },
    EMAIL: { subject: 'Solicitação cancelada — {{requestTitle}}', body: 'Olá, {{clientName}}!\n\nSua solicitação *{{requestTitle}}*, já aprovada, foi cancelada pelo escritório.\n\nMotivo: {{rejectionReason}}\n\nAcompanhe em: {{portalUrl}}' },
  },
  PROTOCOL_CREATED: {
    WHATSAPP: { body: 'Olá, {{clientName}}! Você tem um novo documento: *{{protocolTitle}}*.{{paymentInfo}}\n\nAcesse o portal pra ver os detalhes: {{portalUrl}}' },
    EMAIL: { subject: 'Novo documento — {{protocolTitle}}', body: 'Olá, {{clientName}}!\n\nVocê tem um novo documento: *{{protocolTitle}}*.{{paymentInfo}}\n\nAcesse o portal pra ver os detalhes: {{portalUrl}}' },
  },
  // Client: new file, amount or due date in a document they already have
  PROTOCOL_UPDATED: {
    WHATSAPP: { body: 'Olá, {{clientName}}! O documento *{{protocolTitle}}* foi atualizado.{{paymentInfo}}\n\nUse sempre a versão que está no portal: {{portalUrl}}' },
    EMAIL: { subject: 'Documento atualizado — {{protocolTitle}}', body: 'Olá, {{clientName}}!\n\nO documento *{{protocolTitle}}* foi atualizado.{{paymentInfo}}\n\nUse sempre a versão que está no portal: {{portalUrl}}' },
  },
  // Client, the day before. Sent by e-mail only; the WhatsApp text completes the map
  DUE_REMINDER: {
    WHATSAPP: { body: 'Olá, {{clientName}}! Lembrete do que vence em {{dueDate}}:\n\n{{taskListText}}\n\nVeja no portal: {{portalUrl}}' },
    EMAIL: { subject: 'Lembrete: vence em {{dueDate}}', body: 'Olá, {{clientName}}!\n\nEste é um lembrete do que vence em {{dueDate}}:\n\n{{taskListText}}\n\nResolva pelo portal: {{portalUrl}}\n\nSe houver guia já paga na lista, marque como paga no portal.' },
  },
  // Client: the office asks them to approve a file (e.g. payroll preview)
  APPROVAL_REQUESTED: {
    WHATSAPP: { body: 'Olá, {{clientName}}! O escritório pede a sua aprovação: *{{approvalTitle}}*.\n\nVeja e responda no portal: {{portalUrl}}' },
    EMAIL: { subject: 'Aprovação pendente — {{approvalTitle}}', body: 'Olá, {{clientName}}!\n\nO escritório pede a sua aprovação: *{{approvalTitle}}*.\n\nVeja e responda no portal: {{portalUrl}}' },
  },
  // Staff: the client asked for changes on an approval
  APPROVAL_CHANGES_REQUESTED: {
    WHATSAPP: { body: '{{clientName}} pediu ajuste em *{{approvalTitle}}*: {{commentText}}' },
    EMAIL: { subject: 'Ajuste pedido — {{approvalTitle}}', body: '{{clientName}} pediu ajuste em *{{approvalTitle}}*:\n\n{{commentText}}' },
  },
  // Staff notice: a colleague took over the task(s) of the recipient (Assumir)
  TASK_ASSUMED: {
    WHATSAPP: { body: '{{assumedByName}} assumiu *{{taskTitle}}* ({{clientName}}).' },
    EMAIL: { subject: 'Tarefa assumida — {{taskTitle}}', body: '{{assumedByName}} assumiu *{{taskTitle}}* ({{clientName}}).' },
  },
}
