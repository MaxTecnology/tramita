import { setTimeout as sleep } from 'node:timers/promises'
import { logger } from '@/lib/logger'
import { prisma } from '@/lib/prisma'
import { redis } from '@/lib/redis'
import { subscriptionStopped } from '@/lib/subscription'
import { releaseInviteTurn, sendInvite, takeInviteTurn } from '@/modules/password-links/password-links.service'
import { invitesLeftToday } from '@/modules/password-links/portal-invite-budget'
import { dueRecipientWhere, finishIfEmpty, inviteHolidays, inviteIntervalMs, SLICE_MS } from './invite-runs.service'
import { isInviteWindow } from './invite-window'
import { neverInvitedWhere } from './pending-invites'

const MAX_ATTEMPTS = 3
// So many failures in a row are the provider, not the contacts: wait before spending more people's attempt
const FAILURES_IN_A_ROW = 3
const HOLD_SECONDS = 30 * 60
const holdKey = (runId: string) => `invite-run-hold:${runId}`
// Ends early when the worker is shutting down
const pause = (ms: number, signal?: AbortSignal) => sleep(ms, undefined, { signal }).catch(() => undefined)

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

// Sends for up to budgetMs and returns how many invites went out. Short on purpose: offices take turns.
// signal: the worker is stopping (deploy), so no one else is started and the current person ends in time.
// Everything is read again before each person.
export async function processRunSlice(runId: string, { budgetMs = SLICE_MS, signal }: { budgetMs?: number; signal?: AbortSignal } = {}): Promise<number> {
  if (await redis.exists(holdKey(runId))) return 0
  const startedAt = Date.now()
  const interval = inviteIntervalMs()
  let sent = 0
  let failuresInARow = 0
  let holidays: Awaited<ReturnType<typeof inviteHolidays>> | null = null
  for (;;) {
    const run = await prisma.portalInviteRun.findUnique({ where: { id: runId }, select: { status: true, organizationId: true } })
    if (!run || run.status !== 'RUNNING') return sent
    const { organizationId } = run
    // Before the window, limit and time checks: a run with nobody left ends now, not on the next business day
    if ((await prisma.portalInviteRunRecipient.count({ where: { runId, status: 'PENDING' } })) === 0) {
      await finishIfEmpty(runId, organizationId)
      return sent
    }
    if (signal?.aborted || Date.now() - startedAt >= budgetMs) return sent
    holidays ??= await inviteHolidays(organizationId)
    if (!isInviteWindow(new Date(), holidays) || await subscriptionStopped(organizationId)) return sent
    if ((await invitesLeftToday(organizationId)) === 0) return sent

    const person = await claimNext(runId)
    if (person === 'TAKEN') continue
    if (!person) return sent
    const needed = await prisma.clientUser.count({ where: { AND: [{ id: person.clientUserId }, neverInvitedWhere(organizationId)] } })
    if (needed === 0) {
      await closeWithoutSending(person)
      continue
    }
    const subject = { clientUserId: person.clientUserId }
    // Someone is inviting this person right now (individual resend, or a run just cancelled): the attempt is
    // given back and the next slice sees how that went
    if (!(await takeInviteTurn(subject))) {
      await prisma.portalInviteRunRecipient.update({ where: { id: person.id }, data: { attempts: person.attempts, lastAttemptAt: person.lastAttemptAt } })
      return sent
    }
    const delivery = await sendInvite(subject)
    if (delivery.email || delivery.whatsapp) {
      await finish(person.id, 'SENT')
      sent++
      failuresInARow = 0
    } else {
      await releaseInviteTurn(subject)
      if (person.attempts + 1 >= MAX_ATTEMPTS) await finish(person.id, 'FAILED')
      if (++failuresInARow >= FAILURES_IN_A_ROW) {
        await redis.set(holdKey(runId), '1', 'EX', HOLD_SECONDS)
        logger.error({ runId, organizationId }, 'portal invites failing in a row: run on hold for 30 minutes')
        return sent
      }
    }
    if (interval > 0 && (await prisma.portalInviteRunRecipient.count({ where: dueRecipientWhere(runId, new Date()) })) > 0) await pause(interval, signal)
  }
}
