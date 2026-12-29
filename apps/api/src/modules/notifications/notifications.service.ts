// apps/api/src/modules/notifications/notifications.service.ts
import { prisma } from '@/lib/prisma'
import { AppError } from '@/errors/AppError'
import { logger } from '@/lib/logger'
import { openSecret, sealSecret, UnreadableSecretError } from '@/lib/encryption'
import { ensureNotificationConfig } from '@/lib/notification-config'
import { getTemplate, renderTemplate, previewVars, EVENT_VARIABLES } from '@/lib/template'
import { uploadFile, deleteFile } from '@/lib/b2'
import type { TextChannel } from '@/lib/default-templates'
import type { NotificationEvent, MessageChannel, NotificationStatus } from '@prisma/client'
import type { UpdateConfigBody, UpsertTemplateBody } from './notifications.schema'
import { normalizarTelefoneBr } from '@/lib/phone'

function maskToken(saved: string): string {
  let token: string
  try {
    token = openSecret(saved)
  } catch {
    return '••••••••' // another key: there is a token, but nobody can read it
  }
  if (token.length < 24) return '••••••••'
  return token.slice(0, 10) + '••••••••' + token.slice(-4)
}

function sealToken(token: string): string {
  try {
    return sealSecret(token)
  } catch {
    logger.error('WhatsApp token not saved: check ENCRYPTION_KEY')
    throw new AppError(503, 'Não foi possível guardar o token com segurança. Avise o suporte do Tramita.')
  }
}

export async function getConfig(organizationId: string) {
  await ensureNotificationConfig(organizationId)
  const config = await prisma.notificationConfig.findUniqueOrThrow({
    where: { organizationId },
    select: {
      id: true,
      organizationId: true,
      whatsappEnabled: true,
      emailEnabled: true,
      taskCreated: true,
      taskMoved: true,
      taskCompleted: true,
      commentAdded: true,
      slaTargetWarningDays: true,
      slaDueCriticalDays: true,
      slaDigestEnabled: true,
      lateClosureThresholdDays: true,
      customSlaSoundLabel: true,
      requestCreated: true,
      requestApproved: true,
      requestRejected: true,
      requestNeedsInfo: true,
      requestCommentAdded: true,
      requestCancelled: true,
      protocolCreated: true,
      taskAssumed: true,
      approvalRequested: true,
      approvalChangesRequested: true,
      dueReminder: true,
      protocolWarningDays: true,
      taskBlocked: true,
      recurringGenerationFailed: true,
      documentRejected: true,
      saveOnTicket: true,
      startChatbot: true,
      createdAt: true,
      updatedAt: true,
      maximizebotToken: true, // fetched only to produce the masked preview
    },
  })

  const { maximizebotToken, ...rest } = config
  return {
    ...rest,
    maximizebotTokenPreview: maximizebotToken ? maskToken(maximizebotToken) : null,
  }
}

export async function updateConfig(organizationId: string, data: UpdateConfigBody) {
  await ensureNotificationConfig(organizationId)
  // Blank is "not informed": only null removes the saved token
  const maximizebotToken = data.maximizebotToken ? sealToken(data.maximizebotToken) : data.maximizebotToken === null ? null : undefined
  await prisma.notificationConfig.update({ where: { organizationId }, data: { ...data, maximizebotToken } })
  // Never the saved row: it holds the token
  return getConfig(organizationId)
}

export async function getTemplateForOrg(
  organizationId: string,
  event: NotificationEvent,
  channel: TextChannel,
) {
  const custom = await prisma.messageTemplate.findUnique({
    where: { organizationId_event_channel: { organizationId, event, channel } },
  })
  const template = await getTemplate(organizationId, event, channel)
  return { ...template, isDefault: !custom, variables: EVENT_VARIABLES[event] }
}

export async function upsertTemplate(
  organizationId: string,
  event: NotificationEvent,
  channel: TextChannel,
  data: UpsertTemplateBody,
) {
  return prisma.messageTemplate.upsert({
    where: { organizationId_event_channel: { organizationId, event, channel } },
    create: { organizationId, event, channel, ...data },
    update: data,
  })
}

export async function deleteTemplate(
  organizationId: string,
  event: NotificationEvent,
  channel: TextChannel,
) {
  const template = await prisma.messageTemplate.findUnique({
    where: { organizationId_event_channel: { organizationId, event, channel } },
  })
  if (!template) throw new AppError(404, 'Template não encontrado')
  await prisma.messageTemplate.delete({
    where: { organizationId_event_channel: { organizationId, event, channel } },
  })
  return { ok: true }
}

export async function previewTemplate(
  organizationId: string,
  event: NotificationEvent,
  channel: TextChannel,
  body?: string,
) {
  const templateBody = body ?? (await getTemplate(organizationId, event, channel)).body
  return { rendered: renderTemplate(templateBody, previewVars(event)) }
}

function providerErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export async function testWhatsApp(organizationId: string, number: string) {
  const config = await prisma.notificationConfig.findUnique({ where: { organizationId } })
  if (!config?.maximizebotToken) throw new AppError(422, 'MaximizeBot não configurado')
  // Typed as people write it ("(82) 99999-1234"): sent in the provider's format, invalid → 400
  const to = normalizarTelefoneBr(number)
  const { sendWhatsApp } = await import('@/lib/maximizebot')
  try {
    await sendWhatsApp(config.maximizebotToken, {
      number: to,
      body: 'Teste de integração MaximizeBot — Tramita AutoHubs',
      saveOnTicket: false,
    })
  } catch (err) {
    if (err instanceof UnreadableSecretError) {
      logger.error({ organizationId, error: err.name }, 'WhatsApp token unreadable: check ENCRYPTION_KEY')
      throw new AppError(503, 'O servidor não conseguiu ler o token salvo. Avise o suporte do Tramita.')
    }
    const reason = providerErrorMessage(err)
    logger.warn({ organizationId, reason }, 'Envio de WhatsApp de teste recusado pelo MaximizeBot')
    throw new AppError(502, `Não foi possível enviar o WhatsApp de teste: o MaximizeBot recusou o envio (${reason}).`)
  }
  return { ok: true }
}

export async function testEmail(organizationId: string, to: string) {
  const { sendEmail } = await import('@/lib/mailer')
  const { wrapEmailHtml } = await import('@/lib/email-template')
  const subject = 'Teste de Email — Tramita'
  const body = 'Este é um email de teste enviado pelo Tramita.\n\nSe você recebeu esta mensagem, a integração de email está funcionando corretamente.'
  try {
    await sendEmail(to, subject, body, wrapEmailHtml(subject, body))
  } catch (err) {
    const reason = providerErrorMessage(err)
    logger.warn({ organizationId, reason }, 'Envio de e-mail de teste recusado pelo provedor')
    throw new AppError(502, `Não foi possível enviar o e-mail de teste: o provedor recusou o envio (${reason}).`)
  }
  return { ok: true }
}

export async function listLogs(
  organizationId: string,
  filters: { page: number; limit: number; status?: NotificationStatus; channel?: MessageChannel },
) {
  const skip = (filters.page - 1) * filters.limit
  return prisma.notificationLog.findMany({
    where: {
      organizationId,
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.channel ? { channel: filters.channel } : {}),
    },
    orderBy: { createdAt: 'desc' },
    skip,
    take: filters.limit,
    omit: { deviceId: true, pushTicketId: true, receiptDueAt: true },
  })
}

const SLA_SOUND_MAX_SIZE = 500 * 1024
const SLA_SOUND_ALLOWED_TYPES = new Set(['audio/mpeg', 'audio/wav', 'audio/x-wav'])
const SLA_SOUND_EXTENSION: Record<string, string> = {
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
}
const SLA_SOUND_LABEL_MAX_LENGTH = 100

export function isAllowedSlaSoundType(mimeType: string): boolean {
  return SLA_SOUND_ALLOWED_TYPES.has(mimeType)
}

export const SLA_SOUND_MAX_SIZE_BYTES = SLA_SOUND_MAX_SIZE

// O Content-Type é declarado pelo cliente e pode ser forjado — confirma a assinatura real dos
// primeiros bytes do arquivo antes de aceitar, como qualquer validação de upload deveria fazer.
export function hasValidAudioSignature(buffer: Buffer, mimeType: string): boolean {
  if (mimeType === 'audio/mpeg') {
    const isId3 = buffer.length >= 3 && buffer[0] === 0x49 && buffer[1] === 0x44 && buffer[2] === 0x33 // "ID3"
    const isMpegFrameSync = buffer.length >= 2 && buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0
    return isId3 || isMpegFrameSync
  }
  if (mimeType === 'audio/wav' || mimeType === 'audio/x-wav') {
    return (
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WAVE'
    )
  }
  return false
}

export async function uploadSlaSound(
  organizationId: string,
  file: { buffer: Buffer; mimeType: string; label: string },
): Promise<void> {
  const extension = SLA_SOUND_EXTENSION[file.mimeType] ?? 'mp3'
  const key = `sla-sounds/${organizationId}.${extension}`
  const label = file.label.slice(0, SLA_SOUND_LABEL_MAX_LENGTH)
  await uploadFile(key, file.buffer, file.mimeType)
  await ensureNotificationConfig(organizationId)
  await prisma.notificationConfig.update({
    where: { organizationId },
    data: { customSlaSoundKey: key, customSlaSoundLabel: label },
  })
}

export async function deleteSlaSound(organizationId: string): Promise<void> {
  const config = await prisma.notificationConfig.findUnique({ where: { organizationId } })
  if (!config?.customSlaSoundKey) return
  await deleteFile(config.customSlaSoundKey)
  await prisma.notificationConfig.update({
    where: { organizationId },
    data: { customSlaSoundKey: null, customSlaSoundLabel: null },
  })
}
