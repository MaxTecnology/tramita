// apps/api/src/modules/notifications/notifications.schema.ts
import { z } from 'zod'
import { NotificationEvent, MessageChannel } from '@prisma/client'

export const updateConfigSchema = z.object({
  whatsappEnabled: z.boolean().optional(),
  emailEnabled: z.boolean().optional(),
  taskCreated: z.boolean().optional(),
  taskMoved: z.boolean().optional(),
  taskCompleted: z.boolean().optional(),
  commentAdded: z.boolean().optional(),
  slaTargetWarningDays: z.number().int().min(0).max(90).optional(),
  slaDueCriticalDays: z.number().int().min(0).max(90).optional(),
  slaDigestEnabled: z.boolean().optional(),
  lateClosureThresholdDays: z.number().int().min(0).max(90).optional(),
  requestCreated: z.boolean().optional(),
  requestApproved: z.boolean().optional(),
  requestRejected: z.boolean().optional(),
  requestNeedsInfo: z.boolean().optional(),
  requestCommentAdded: z.boolean().optional(),
  requestCancelled: z.boolean().optional(),
  protocolCreated: z.boolean().optional(),
  taskAssumed: z.boolean().optional(),
  approvalRequested: z.boolean().optional(),
  approvalChangesRequested: z.boolean().optional(),
  dueReminder: z.boolean().optional(),
  protocolWarningDays: z.number().int().min(0).max(90).optional(),
  taskBlocked: z.boolean().optional(),
  recurringGenerationFailed: z.boolean().optional(),
  documentRejected: z.boolean().optional(),
  maximizebotToken: z.string().trim().max(2000, 'Token muito longo').nullable().optional().describe('Token do MaximizeBot. Omitir ou enviar em branco mantém o salvo; null remove.'),
  saveOnTicket: z.boolean().optional(),
  startChatbot: z.boolean().optional(),
})

export const upsertTemplateSchema = z.object({
  subject: z.string().optional(),
  body: z.string().min(1),
})

// The push of the app has no template
export const channelParamSchema = z.enum(['WHATSAPP', 'EMAIL'])

export const previewSchema = z.object({
  event: z.nativeEnum(NotificationEvent),
  channel: channelParamSchema,
  body: z.string().optional(),
})

export const testWhatsappSchema = z.object({ number: z.string().min(10) })
export const testEmailSchema = z.object({ to: z.string().email() })

export const logsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  status: z.enum(['PENDING', 'SENT', 'FAILED']).optional(),
  channel: z.nativeEnum(MessageChannel).optional(),
})

export const eventParamSchema = z.nativeEnum(NotificationEvent)

export type UpdateConfigBody = z.infer<typeof updateConfigSchema>
export type UpsertTemplateBody = z.infer<typeof upsertTemplateSchema>
