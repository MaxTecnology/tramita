import { prisma } from '@/lib/prisma'
import { subscriptionStopped } from '@/lib/subscription'
import { sendInvite } from '@/modules/password-links/password-links.service'
import { invitesLeftToday } from '@/modules/password-links/portal-invite-budget'
import { dueRecipientWhere, finishIfEmpty, inviteHolidays, inviteIntervalMs } from './invite-runs.service'
import { isInviteWindow } from './invite-window'
import { neverInvitedWhere } from './pending-invites'

const MAX_ATTEMPTS = 3
const SLICE_MS = 50_000
const pause = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) })

interface Claimed { id: string; clientUserId: string; attempts: number; lastAttemptAt: Date | null }

const finish = (id: string, status: 'SENT' | 'FAILED' | 'SKIPPED') =>
  prisma.portalInviteRunRecipient.update({ where: { id }, data: { status, finishedAt: new Date() } })

// Next person of the queue, reserved before anything is sent: the attempt is written only if nobody else
// wrote one since it was read. Who failed before comes after everybody else.
async function claimNext(runId: string): Promise<Claimed | 'TAKEN' | null> {
  const now = new Date()
  const next = await prisma.portalInviteRunRecipient.findFirst({
    where: dueRecipientWhere(runId, now),
    orderBy: [{ attempts: 'asc' }, { position: 'asc' }],
    select: { id: true, clientUserId: true, attempts: true, lastAttemptAt: true },
  })
  if (!next) return null
  const { count } = await prisma.portalInviteRunRecipient.updateMany({
    where: { id: next.id, status: 'PENDING', attempts: next.attempts },
    data: { attempts: next.attempts + 1, lastAttemptAt: now },
  })
  return count === 1 ? next : 'TAKEN'
}

// Someone invited one by one meanwhile, with a password or deactivated is skipped. When the invite went
// out since our own last attempt, that attempt crashed before writing it down: it counts as sent.
async function closeWithoutSending(person: Claimed): Promise<void> {
  const ours = person.lastAttemptAt !== null && (await prisma.passwordLink.count({
    where: { clientUserId: person.clientUserId, kind: 'INVITE', deliveredAt: { gte: person.lastAttemptAt } },
  })) > 0
  await finish(person.id, ours ? 'SENT' : 'SKIPPED')
}

// Sends for up to budgetMs and returns how many invites went out. Short on purpose: offices take turns
// and a deploy never cuts it in the middle. Everything is read again before each person.
export async function processRunSlice(runId: string, { budgetMs = SLICE_MS }: { budgetMs?: number } = {}): Promise<number> {
  const startedAt = Date.now()
  const interval = inviteIntervalMs()
  let sent = 0
  let holidays: Awaited<ReturnType<typeof inviteHolidays>> | null = null
  for (;;) {
    if (Date.now() - startedAt >= budgetMs) return sent
    const run = await prisma.portalInviteRun.findUnique({ where: { id: runId }, select: { status: true, organizationId: true } })
    if (!run || run.status !== 'RUNNING') return sent
    const { organizationId } = run
    holidays ??= await inviteHolidays(organizationId)
    if (!isInviteWindow(new Date(), holidays) || await subscriptionStopped(organizationId)) return sent
    if ((await invitesLeftToday(organizationId)) === 0) {
      await finishIfEmpty(runId, organizationId)
      return sent
    }

    const person = await claimNext(runId)
    if (person === 'TAKEN') continue
    if (!person) {
      await finishIfEmpty(runId, organizationId)
      return sent
    }
    const needed = await prisma.clientUser.count({ where: { AND: [{ id: person.clientUserId }, neverInvitedWhere(organizationId)] } })
    if (needed === 0) {
      await closeWithoutSending(person)
      continue
    }
    const delivery = await sendInvite({ clientUserId: person.clientUserId })
    if (delivery.email || delivery.whatsapp) {
      await finish(person.id, 'SENT')
      sent++
    } else if (person.attempts + 1 >= MAX_ATTEMPTS) {
      await finish(person.id, 'FAILED')
    }
    if (interval > 0 && (await prisma.portalInviteRunRecipient.count({ where: dueRecipientWhere(runId, new Date()) })) > 0) await pause(interval)
  }
}
