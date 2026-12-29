import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'
import { getPushReceipts, pushEnabled } from '@/lib/expo-push'
import { CLIENT_PUSH_TEXT } from '@/lib/push-text'
import { startTicker } from '@/lib/ticker'
import type { NotificationJob } from '@/lib/queue'
import { deliver, turnPhoneOff, type NoticeAttempt } from './notice-delivery'

const MINUTE = 60_000
// Expo throws the receipts away after a day
const RECEIPT_GIVE_UP_MS = 24 * 60 * MINUTE
const RECEIPT_RETRY_MS = 15 * MINUTE
const RECEIPTS_PER_TURN = 1000
// A person has one or two; without a limit, hundreds of sessions opened on purpose would hold everyone's pushes
const MAX_PHONES = 10

// One notice of the bell, to every phone of the person. Read when it goes out: a session ended, a new password or a
// deactivation since then keeps the phone silent. True: some phone was not reached, try again later
export async function deliverPush({ organizationId, clientId, taskId, taskIds, requestId, push }: NotificationJob, notice: NoticeAttempt): Promise<boolean> {
  if (!push) return false
  if (!pushEnabled()) {
    logger.warn({ organizationId, event: push.event }, 'Push desligado: falta EXPO_ACCESS_TOKEN')
    return false
  }
  const person = await prisma.clientUser.findFirst({
    where: { id: push.clientUserId, organizationId, isActive: true },
    select: {
      email: true, sessionVersion: true, organization: { select: { name: true } },
      devices: { where: { organizationId, endedAt: null, expiresAt: { gt: new Date() }, pushToken: { not: null } }, orderBy: { lastUsedAt: 'desc' }, take: MAX_PHONES },
    },
  })
  if (!person) return false
  // The company was deactivated since the bell rang: nothing goes out to it any more
  if (clientId && !(await prisma.client.count({ where: { id: clientId, organizationId, isActive: true } }))) return false

  let again = false
  const reached = new Set<string>()
  for (const { id, model, pushToken, sessionVersion } of person.devices) {
    // One phone may hold two sessions of the same person: once is enough
    if (!pushToken || sessionVersion !== person.sessionVersion || reached.has(pushToken)) continue
    reached.add(pushToken)
    const failed = await deliver({
      organizationId, clientId, event: push.event, taskId, taskIds, requestId, channel: 'PUSH',
      recipient: `${person.email} (${model}, ${id.slice(-6)})`, subject: person.organization.name, message: CLIENT_PUSH_TEXT[push.event],
      phone: { deviceId: id, token: pushToken, notificationId: push.notificationId, data: { notificationId: push.notificationId, accountId: push.clientUserId, link: push.link, type: push.event, clientId, taskId, requestId } },
      notice,
    })
    again ||= failed
  }
  return again
}

async function askLater(logs: { id: string; sentAt: Date | null; createdAt: Date }[], now: Date): Promise<void> {
  const isOld = (l: (typeof logs)[number]) => now.getTime() - (l.sentAt ?? l.createdAt).getTime() > RECEIPT_GIVE_UP_MS
  const set = (rows: typeof logs, receiptDueAt: Date | null) => prisma.notificationLog.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { receiptDueAt } })
  await set(logs.filter(isOld), null)
  await set(logs.filter((l) => !isOld(l)), new Date(now.getTime() + RECEIPT_RETRY_MS))
}

// Accepted by Expo is not delivered: here Apple or Google answer
export async function checkPushReceipts(now: Date = new Date()): Promise<number> {
  if (!pushEnabled()) return 0
  const due = await prisma.notificationLog.findMany({
    where: { receiptDueAt: { lte: now }, pushTicketId: { not: null } }, orderBy: { receiptDueAt: 'asc' }, take: RECEIPTS_PER_TURN,
    select: { id: true, organizationId: true, pushTicketId: true, deviceId: true, sentAt: true, createdAt: true },
  })
  if (due.length === 0) return 0
  const receipts = await getPushReceipts(due.flatMap((d) => d.pushTicketId ?? [])).catch(async (err: unknown) => {
    // Out of the way of the next ones, whatever the reason
    await askLater(due, now)
    throw err
  })
  await askLater(due.filter((d) => !receipts.has(d.pushTicketId ?? '')), now)
  for (const log of due) {
    const receipt = receipts.get(log.pushTicketId ?? '')
    if (!receipt) continue
    const sentAt = log.sentAt ?? log.createdAt
    if (!receipt.ok) {
      logger.warn({ organizationId: log.organizationId, deviceId: log.deviceId, code: receipt.code }, 'Push não entregue')
      if (receipt.code === 'DeviceNotRegistered' && log.deviceId) await turnPhoneOff(log.deviceId, { OR: [{ pushTokenAt: null }, { pushTokenAt: { lte: sentAt } }] })
    }
    await prisma.notificationLog.update({ where: { id: log.id }, data: { receiptDueAt: null, ...(!receipt.ok && { status: 'FAILED', error: receipt.reason }) } })
  }
  return due.length
}

export const startPushReceiptsTicker = () => startTicker(MINUTE, checkPushReceipts, 'push receipts not checked; next try in a minute')
