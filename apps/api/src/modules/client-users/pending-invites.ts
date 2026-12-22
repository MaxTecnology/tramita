import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { sendInvite } from '@/modules/password-links/password-links.service'
import { invitesLeftToday } from '@/modules/password-links/portal-invite-budget'

export interface PendingInvitesJob { organizationId: string; importId?: string }

// Contacts who never got an invite: active, no password, no INVITE link ever delivered (an unused
// invite is never purged, so "invited and not accepted" keeps its link; one whose e-mail and WhatsApp
// both failed counts as not invited) and following at least one active client. Whoever was invited
// before stays with the individual resend.
export function neverInvitedWhere(organizationId: string, importId?: string): Prisma.ClientUserWhereInput {
  return {
    organizationId,
    isActive: true,
    passwordSetAt: null,
    passwordLinks: { none: { kind: 'INVITE', deliveredAt: { not: null } } },
    accesses: { some: { client: { isActive: true, ...(importId && { importRows: { some: { importId } } }) } } },
  }
}

export async function countNeverInvited(organizationId: string, importId?: string): Promise<number> {
  return prisma.clientUser.count({ where: neverInvitedWhere(organizationId, importId) })
}

// Pause between people so WhatsApp does not flag the office number for a burst of messages
function batchIntervalMs(): number {
  const value = Number(process.env.INVITE_BATCH_INTERVAL_MS)
  return Number.isFinite(value) && value >= 0 ? value : 2_000
}

const pause = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) })

// One invite per person, oldest first, up to what is left of the day's limit (the rest stays "never
// invited" for a click tomorrow). Safe to run again: a delivered invite marks its link, so whoever
// got it leaves the search (a retry after a crash, or a new click, sends only to the rest).
export async function processPendingInvites({ organizationId, importId }: PendingInvitesJob): Promise<number> {
  const room = await invitesLeftToday(organizationId)
  if (room === 0) return 0
  const people = await prisma.clientUser.findMany({
    where: neverInvitedWhere(organizationId, importId),
    orderBy: { createdAt: 'asc' },
    select: { id: true },
    take: room,
  })
  const interval = batchIntervalMs()
  let sent = 0
  for (const person of people) {
    if (sent > 0) {
      if (interval > 0) await pause(interval)
      // A big batch runs for minutes: individual invites sent meanwhile take room too
      if ((await invitesLeftToday(organizationId)) === 0) break
    }
    await sendInvite({ clientUserId: person.id })
    sent++
  }
  return sent
}
