import { createHash } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'
import { sendWhatsApp } from '@/lib/maximizebot'
import { sendEmail } from '@/lib/mailer'
import { wrapEmailHtml } from '@/lib/email-template'
import { classifyDeliveryFailure, UNCONFIRMED } from '@/lib/delivery-error'
import type { MessageChannel, NotificationConfig, NotificationEvent, NotificationLog, Prisma } from '@prisma/client'

// This worker stalled past its lock and another one took the notice: stop, it is theirs now
export class NoticeTakenOverError extends Error {
  constructor() {
    super('notice taken over by another worker')
    this.name = 'NoticeTakenOverError'
  }
}

// The pending notice being processed
export interface NoticeAttempt {
  id: string
  // Too old to go out: only the history is written
  expired: boolean
  last: boolean
  // Called before each send, so a long list of people does not look like a dead worker. Throws NoticeTakenOverError
  keepAlive: () => Promise<void>
}

export interface Delivery {
  organizationId: string
  clientId?: string
  event: string
  taskId?: string
  // Message about several tasks: recorded on each one
  taskIds?: string[]
  requestId?: string
  channel: MessageChannel
  recipient: string
  subject: string
  message: string
  portalUrl: string
  buttonLabel: string
  config: NotificationConfig
  notice: NoticeAttempt
}

export const EXPIRED = 'Não enviado: o aviso passou de 24 horas na fila'

// One message to one person on one channel. The history is written before the send, so a notice taken up
// again knows who was already reached. True: did not go out, try again later.
export async function deliver(d: Delivery): Promise<boolean> {
  await d.notice.keepAlive()
  const log = await reserve(d)
  if (!log) return false
  const subject = log.subject ?? d.subject
  try {
    // The text of the first attempt: the e-mail provider refuses the same key with another content
    if (d.channel === 'EMAIL') {
      const html = wrapEmailHtml(subject, log.message, d.portalUrl, d.buttonLabel)
      await sendEmail(d.recipient, subject, log.message, html, undefined, sendKey(d, log))
    } else {
      await sendWhatsApp(d.config.maximizebotToken!, {
        number: d.recipient,
        body: log.message,
        saveOnTicket: d.config.saveOnTicket,
        startChatbot: d.config.startChatbot,
        linkPreview: true,
      })
    }
  } catch (err) {
    return recordFailure(d, log, err)
  }
  await save(log.id, { status: 'SENT', sentAt: new Date(), error: null, sendingSince: null })
  return false
}

// A message about several tasks may change between attempts (see refreshed): another text, another key
const sendKey = (d: Delivery, log: NotificationLog) =>
  `notice/${log.id}${d.taskIds ? `/${createHash('sha256').update(log.message).digest('hex').slice(0, 16)}` : ''}`

async function recordFailure(d: Delivery, log: NotificationLog, err: unknown): Promise<boolean> {
  const reason = err instanceof Error ? err.message : String(err)
  const failure = classifyDeliveryFailure(err, d.channel)
  const again = failure === 'retry' && !d.notice.last
  // Recipient (phone/e-mail) stays out of the app log: it is in notification_logs
  logger.warn({ organizationId: d.organizationId, clientId: d.clientId, taskId: d.taskId, requestId: d.requestId, event: d.event, channel: d.channel, reason, again }, 'Falha ao enviar notificação')
  await save(log.id, {
    status: again ? 'PENDING' : 'FAILED',
    error: failure === 'unconfirmed' ? `${UNCONFIRMED} (${reason})` : reason,
    sendingSince: null,
  })
  return again
}

const save = (id: string, data: Prisma.NotificationLogUpdateInput) => prisma.notificationLog.update({ where: { id }, data })

const refreshed = (d: Delivery, taskIds: string[], id: string) => prisma.notificationLog.update({
  where: { id },
  data: { message: d.message, ...(d.channel === 'EMAIL' && { subject: d.subject }), tasks: { deleteMany: {}, create: taskIds.map((taskId) => ({ taskId })) } },
})

// The history row of this message, marked as being sent; null when there is nothing (more) to send
async function reserve(d: Delivery): Promise<NotificationLog | null> {
  const { notice } = d
  const previous = await prisma.notificationLog.findUnique({
    where: { noticeId_channel_recipient: { noticeId: notice.id, channel: d.channel, recipient: d.recipient } },
  })
  if (previous) {
    if (previous.status !== 'PENDING') return null
    // The worker died with the message handed over: the e-mail key avoids a repetition, WhatsApp has none
    if (previous.sendingSince && (d.channel === 'WHATSAPP' || notice.expired)) {
      await save(previous.id, { status: 'FAILED', error: UNCONFIRMED, sendingSince: null })
      return null
    }
    if (notice.expired) {
      await save(previous.id, { status: 'FAILED', error: EXPIRED })
      return null
    }
    // Only if nobody took it since it was read (another worker, had this one stalled past its lock)
    const taken = await prisma.notificationLog.updateMany({
      where: { id: previous.id, status: 'PENDING', sendingSince: previous.sendingSince },
      data: { sendingSince: new Date() },
    })
    if (taken.count === 0) throw new NoticeTakenOverError()
    // Failed before: a task hidden or deleted since then must not be in the text. After a timeout the first
    // e-mail may have arrived, and this corrected one goes too: better than repeating what must not be shown
    if (d.taskIds && !previous.sendingSince && previous.message !== d.message) return refreshed(d, d.taskIds, previous.id)
    return previous
  }
  const log = await prisma.notificationLog.create({
    data: {
      organizationId: d.organizationId, clientId: d.clientId, event: d.event as NotificationEvent, channel: d.channel,
      taskId: d.taskId, requestId: d.requestId, recipient: d.recipient, message: d.message, noticeId: notice.id,
      ...(d.channel === 'EMAIL' && { subject: d.subject }),
      ...(d.taskIds && { tasks: { create: d.taskIds.map((taskId) => ({ taskId })) } }),
      ...(notice.expired ? { status: 'FAILED', error: EXPIRED } : { status: 'PENDING', sendingSince: new Date() }),
    },
  })
  return notice.expired ? null : log
}
