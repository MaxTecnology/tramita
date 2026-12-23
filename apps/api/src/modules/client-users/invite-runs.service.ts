import type { PortalInviteRun, Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { AppError } from '@/errors/AppError'
import { brtMidnightInstant, todayInBRT } from '@/lib/date-only'
import type { HolidaySet } from '@/lib/business-days'
import { subscriptionStopped } from '@/lib/subscription'
import { loadHolidaySet } from '@/modules/holidays/holidays.service'
import { recordAudit, toAuditActor } from '@/modules/audit/audit.service'
import type { AuditActor } from '@/modules/audit/audit.types'
import { resolveActorName, type Actor } from '@/modules/tasks/tasks.service'
import { inviteDailyLimit, invitesLeftToday } from '@/modules/password-links/portal-invite-budget'
import { endOfInviteDay, estimateEnd, isInviteWindow, nextInviteWindow } from './invite-window'
import { heldUntil, releaseHold } from './invite-run-hold'
import { neverInvitedWhere } from './pending-invites'
import type { InviteAudience } from './invite-runs.schema'

const OPEN = ['RUNNING', 'PAUSED'] as const
const NOT_FOUND = 'Envio de convites não encontrado'
// How long the result of a finished run stays on screen
const SHOW_DONE_MS = 7 * 24 * 60 * 60 * 1000
const MAX_FAILURES_LISTED = 200
// How long the worker sends for one office before giving the turn to the others; it comes back every minute
export const SLICE_MS = 50_000
const SYSTEM: AuditActor = { type: 'system', id: null, name: null, role: null, ip: null, userAgent: null }

export interface InviteRunView {
  id: string
  status: PortalInviteRun['status']
  total: number
  sent: number
  failed: number
  skipped: number
  pending: number
  // When the next invites go out, if none can go now (night, weekend, holiday, daily limit used up)
  waitingNextWindow: string | null
  // The provider refused several in a row: the run tries again at this time
  heldUntil: string | null
  estimatedEnd: string | null
  subscriptionStopped: boolean
  failures: { id: string; name: string; email: string }[]
}

// Pause between people so WhatsApp does not flag the office number for a burst of messages
export function inviteIntervalMs(): number {
  const value = Number(process.env.INVITE_BATCH_INTERVAL_MS || NaN)
  return Number.isFinite(value) && value >= 0 ? value : 10_000
}

// Holidays around now: this year and the next
export function inviteHolidays(organizationId: string, now = new Date()): Promise<HolidaySet> {
  const year = new Date(todayInBRT(now)).getUTCFullYear()
  return loadHolidaySet(organizationId, [year, year + 1])
}

// People still to try today: a failed attempt waits for the next day
export function dueRecipientWhere(runId: string, now: Date): Prisma.PortalInviteRunRecipientWhereInput {
  return { runId, status: 'PENDING', OR: [{ lastAttemptAt: null }, { lastAttemptAt: { lt: brtMidnightInstant(now) } }] }
}

// Creating, extending and ending a run of the office take turns: nobody is added to a run that is ending
async function withInvitesLock<T>(organizationId: string, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'portal-invites:' + organizationId}::text))`
    return fn(tx)
  }, { timeout: 15_000, maxWait: 10_000 })
}

async function assertAudience(organizationId: string, { importId, clientIds }: InviteAudience): Promise<void> {
  if (importId && !(await prisma.clientImport.findFirst({ where: { id: importId, organizationId }, select: { id: true } }))) {
    throw new AppError(404, 'Importação não encontrada')
  }
  if (clientIds) {
    const ids = [...new Set(clientIds)]
    if ((await prisma.client.count({ where: { id: { in: ids }, organizationId } })) !== ids.length) throw new AppError(404, 'Cliente não encontrado')
  }
}

// Who a click reaches. Waiting in the open run already: left out. Skipped there and needing the invite again
// (e.g. a client deactivated and reactivated meanwhile), or not delivered: a new click tries again
function audienceWhere(organizationId: string, { importId, clientIds }: InviteAudience, openRunId?: string): Prisma.ClientUserWhereInput {
  return {
    AND: [
      neverInvitedWhere(organizationId, importId),
      ...(clientIds ? [{ accesses: { some: { clientId: { in: clientIds }, client: { isActive: true } } } }] : []),
      ...(openRunId ? [{ inviteRunRecipients: { none: { runId: openRunId, status: { in: ['PENDING' as const, 'SENT' as const] } } } }] : []),
    ],
  }
}

const people = (n: number) => (n === 1 ? '1 contato' : `${n} contatos`)

// One click: the people of the audience who never got an invite go to a run. With one already open they
// join its end (a paused run stays paused). actor null: a request queued by the previous version.
export async function startOrExtendRun(organizationId: string, actor: Actor | null, audience: InviteAudience = {}): Promise<{ created: boolean; added: number; run: InviteRunView | null }> {
  await assertAudience(organizationId, audience)
  const auditActor = actor ? toAuditActor(actor, await resolveActorName(actor.id, actor.type)) : SYSTEM
  const outcome = await withInvitesLock(organizationId, async (tx) => {
    const open = await tx.portalInviteRun.findFirst({ where: { organizationId, status: { in: [...OPEN] } }, select: { id: true } })
    const chosen = await tx.clientUser.findMany({
      where: audienceWhere(organizationId, audience, open?.id),
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
    })
    if (chosen.length === 0) return { created: false, added: 0 }
    const run = open ?? await tx.portalInviteRun.create({ data: { organizationId, createdById: actor?.id ?? null, importId: audience.importId ?? null }, select: { id: true } })
    if (open) {
      await tx.portalInviteRunRecipient.updateMany({
        where: { runId: run.id, status: { in: ['SKIPPED', 'FAILED'] }, clientUserId: { in: chosen.map((c) => c.id) } },
        data: { status: 'PENDING', attempts: 0, lastAttemptAt: null, finishedAt: null },
      })
    }
    await tx.portalInviteRunRecipient.createMany({ data: chosen.map((c) => ({ runId: run.id, clientUserId: c.id })), skipDuplicates: true })
    await recordAudit(tx, auditActor, {
      action: open ? 'portal_invites.extended' : 'portal_invites.started', entityType: 'portal_invite_run', entityId: run.id, organizationId, clientId: null,
      summary: open ? `Acrescentou ${people(chosen.length)} ao envio de convites do portal` : `Iniciou o envio de convites do portal para ${people(chosen.length)}`,
    })
    return { created: !open, added: chosen.length }
  })
  return { ...outcome, run: await currentRun(organizationId) }
}

// When the next invites go out and when the last one does. due: how many of the pending can still go today
async function forecast(organizationId: string, { pending, due }: { pending: number; due: number }, now: Date): Promise<{ canGoNow: boolean; next: Date; end: Date | null }> {
  const [leftToday, holidays] = await Promise.all([invitesLeftToday(organizationId, now), inviteHolidays(organizationId, now)])
  // Nobody can go today any more: limit used up, or only people whose attempt of the day failed
  const room = Math.min(leftToday, due)
  const next = room > 0 ? nextInviteWindow(now, holidays) : nextInviteWindow(new Date(Math.max(now.getTime(), endOfInviteDay(now).getTime())), holidays)
  // The worker sends in slices of SLICE_MS, one a minute
  const intervalMs = inviteIntervalMs() * (60_000 / SLICE_MS)
  return {
    canGoNow: isInviteWindow(now, holidays) && room > 0,
    next,
    end: estimateEnd({ pending, leftToday: room, dailyLimit: inviteDailyLimit(), intervalMs, now, holidays }),
  }
}

export interface InviteRunPreview { people: number; startsAt: string | null; endsAt: string | null; paused: boolean }

// What the click would do, for the confirmation: how many people enter, and when they are reached
export async function previewRun(organizationId: string, audience: InviteAudience = {}): Promise<InviteRunPreview> {
  await assertAudience(organizationId, audience)
  const now = new Date()
  const open = await prisma.portalInviteRun.findFirst({ where: { organizationId, status: { in: [...OPEN] } }, select: { id: true, status: true } })
  const [count, pending, due] = await Promise.all([
    prisma.clientUser.count({ where: audienceWhere(organizationId, audience, open?.id) }),
    open ? prisma.portalInviteRunRecipient.count({ where: { runId: open.id, status: 'PENDING' } }) : 0,
    open ? prisma.portalInviteRunRecipient.count({ where: dueRecipientWhere(open.id, now) }) : 0,
  ])
  const paused = open?.status === 'PAUSED'
  if (count === 0 || paused) return { people: count, startsAt: null, endsAt: null, paused }
  const { canGoNow, next, end } = await forecast(organizationId, { pending: pending + count, due: due + count }, now)
  return { people: count, startsAt: (canGoNow ? now : next).toISOString(), endsAt: end?.toISOString() ?? null, paused }
}

async function present(run: PortalInviteRun): Promise<InviteRunView> {
  const now = new Date()
  const { organizationId } = run
  const [groups, due, failures, stopped] = await Promise.all([
    prisma.portalInviteRunRecipient.groupBy({ by: ['status'], where: { runId: run.id }, _count: { _all: true } }),
    prisma.portalInviteRunRecipient.count({ where: dueRecipientWhere(run.id, now) }),
    prisma.portalInviteRunRecipient.findMany({
      where: { runId: run.id, status: 'FAILED' }, orderBy: { position: 'asc' }, take: MAX_FAILURES_LISTED,
      select: { clientUser: { select: { id: true, name: true, email: true } } },
    }),
    subscriptionStopped(organizationId),
  ])
  const count = (status: string) => groups.find((g) => g.status === status)?._count._all ?? 0
  const pending = count('PENDING')
  const sending = run.status === 'RUNNING' && pending > 0 && !stopped
  const held = sending ? await heldUntil(run.id, now) : null
  const when = sending ? await forecast(organizationId, { pending, due }, now) : null
  return {
    id: run.id,
    status: run.status,
    total: groups.reduce((sum, g) => sum + g._count._all, 0),
    sent: count('SENT'), failed: count('FAILED'), skipped: count('SKIPPED'), pending,
    waitingNextWindow: when && !when.canGoNow ? when.next.toISOString() : null,
    heldUntil: held && nextInviteWindow(held, await inviteHolidays(organizationId, now)).toISOString(),
    estimatedEnd: when?.end?.toISOString() ?? null,
    subscriptionStopped: stopped,
    failures: failures.map((f) => f.clientUser),
  }
}

// The open run; without one, the last run when it ended by itself in the last days
export async function currentRun(organizationId: string): Promise<InviteRunView | null> {
  const run = await prisma.portalInviteRun.findFirst({ where: { organizationId, status: { in: [...OPEN] } } })
    ?? await prisma.portalInviteRun.findFirst({ where: { organizationId }, orderBy: { createdAt: 'desc' } })
  if (!run || run.status === 'CANCELLED') return null
  if (run.status === 'DONE' && (!run.finishedAt || run.finishedAt.getTime() < Date.now() - SHOW_DONE_MS)) return null
  return present(run)
}

async function change(
  id: string, organizationId: string, from: PortalInviteRun['status'][], data: Prisma.PortalInviteRunUpdateManyMutationInput, conflict: string,
  after?: (tx: Prisma.TransactionClient) => Promise<unknown>,
): Promise<InviteRunView> {
  await withInvitesLock(organizationId, async (tx) => {
    const { count } = await tx.portalInviteRun.updateMany({ where: { id, organizationId, status: { in: from } }, data })
    if (count === 0) {
      const exists = await tx.portalInviteRun.count({ where: { id, organizationId } })
      throw exists ? new AppError(409, conflict) : new AppError(404, NOT_FOUND)
    }
    await after?.(tx)
  })
  return present(await prisma.portalInviteRun.findFirstOrThrow({ where: { id, organizationId } }))
}

export const pauseRun = (id: string, organizationId: string) =>
  change(id, organizationId, ['RUNNING'], { status: 'PAUSED' }, 'Este envio não está em andamento.')

export const resumeRun = (id: string, organizationId: string) =>
  change(id, organizationId, ['PAUSED'], { status: 'RUNNING' }, 'Este envio não está pausado.', () => releaseHold(id))

export async function cancelRun(id: string, organizationId: string, actor: Actor): Promise<InviteRunView> {
  const auditActor = toAuditActor(actor, await resolveActorName(actor.id, actor.type))
  return change(id, organizationId, [...OPEN], { status: 'CANCELLED', finishedAt: new Date() }, 'Este envio já terminou.', (tx) =>
    recordAudit(tx, auditActor, {
      action: 'portal_invites.cancelled', entityType: 'portal_invite_run', entityId: id, organizationId, clientId: null,
      summary: 'Cancelou o envio de convites do portal',
    }))
}

// Under the lock: a click adding people at the same moment keeps the run open
export async function finishIfEmpty(id: string, organizationId: string): Promise<void> {
  await withInvitesLock(organizationId, async (tx) => {
    if ((await tx.portalInviteRunRecipient.count({ where: { runId: id, status: 'PENDING' } })) > 0) return
    await tx.portalInviteRun.updateMany({ where: { id, status: { in: [...OPEN] } }, data: { status: 'DONE', finishedAt: new Date() } })
  })
}
