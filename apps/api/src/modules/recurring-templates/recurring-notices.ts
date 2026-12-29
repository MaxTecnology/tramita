import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'
import { brtMidnightInstant, startOfTodayInBRT } from '@/lib/date-only'
import { queueNotice, saveRecurringNotice } from '@/lib/queue'
import { subscriptionStopped } from '@/lib/subscription'
import { AUDITED_TX } from '@/modules/tasks/tasks.service'

// The notice of new recurring tasks: one per client, however many tasks. The tasks say they still have to be
// told (RecurringGenerationLog.noticeDueAt, written with them); here they become one pending notice, in one
// transaction. Whoever stops in between loses nothing and repeats nothing.

const EVENTS = ['RECURRING_TASKS_CREATED', 'RECURRING_TASKS_ADJUSTED'] as const
type Event = (typeof EVENTS)[number]
// Between clients of the same office: hundreds of WhatsApp messages at once get the number blocked
const GAP_MS = 5_000
// Older than this, whoever created the tasks stopped before telling the client
const ABANDONED_MS = 10 * 60_000

// Nobody is told at dawn about what was created on its own: 8 a.m. in Brasília, on the day given by its label
export const officeHoursStart = (today: Date): Date => new Date(brtMidnightInstant(new Date(today.getTime() + 12 * 3_600_000)).getTime() + 8 * 3_600_000)

// First moment from `from` on with no other notice of the office less than the gap away. The last one given
// also counts, because a notice already sent is no longer among the waiting ones
function freeSlot(from: number, taken: Date[]): Date {
  let at = from
  for (const t of taken.map((d) => d.getTime()).sort((a, b) => a - b)) if (Math.abs(t - at) < GAP_MS) at = t + GAP_MS
  return new Date(at)
}

// Called when all the tasks of the client in this run exist
export const noticeClient = (organizationId: string, clientId: string, notBefore: Date = new Date()): Promise<boolean> =>
  sendTogether('RECURRING_TASKS_CREATED', organizationId, clientId, notBefore, async (tx) => (await tx.recurringGenerationLog.updateManyAndReturn({
    where: { clientId, noticeDueAt: { not: null }, template: { organizationId } }, data: { noticeDueAt: null }, select: { taskId: true },
  })).map((d) => d.taskId))

// The same for the tasks adjusted to a template that changed, when who asked chose to tell the clients
export const noticeAdjusted = (organizationId: string, clientId: string, notBefore: Date = new Date()): Promise<boolean> =>
  sendTogether('RECURRING_TASKS_ADJUSTED', organizationId, clientId, notBefore, async (tx) => (await tx.recurringBatchItem.updateManyAndReturn({
    where: { clientId, noticeDueAt: { not: null }, batch: { organizationId } }, data: { noticeDueAt: null }, select: { taskId: true },
  })).map((d) => d.taskId))

async function sendTogether(
  event: Event, organizationId: string, clientId: string, notBefore: Date, takeDue: (tx: Prisma.TransactionClient) => Promise<(string | null)[]>,
): Promise<boolean> {
  const saved = await prisma.$transaction(async (tx) => {
    // One client at a time per office, so each takes its place after the previous one
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'recurring-notices:' + organizationId}::text))`
    const taskIds = [...new Set((await takeDue(tx)).filter((id) => id !== null))]
    if (taskIds.length === 0) return null
    const from = Math.max(notBefore.getTime(), Date.now())
    const waiting = await tx.pendingNotice.findMany({
      where: { organizationId, nextAttemptAt: { gt: new Date(from - GAP_MS) }, OR: EVENTS.map((e) => ({ payload: { path: ['event'], equals: e } })) }, select: { nextAttemptAt: true },
    })
    const { lastRecurringNoticeAt: last } = await tx.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { lastRecurringNoticeAt: true } })
    const sendAt = freeSlot(from, [...waiting.map((w) => w.nextAttemptAt), ...(last ? [last] : [])])
    await tx.organization.update({ where: { id: organizationId }, data: { lastRecurringNoticeAt: sendAt } })
    const ids = await saveRecurringNotice(tx, { event, organizationId, clientId, taskIds }, sendAt)
    return { ids, delay: sendAt.getTime() - Date.now() }
  }, AUDITED_TX)
  if (!saved) return false
  // With its own delay: left to the worker's search (every minute), the ones of that minute would go out together
  for (const id of saved.ids) {
    await queueNotice(id, saved.delay).catch((err: unknown) => {
      logger.warn({ noticeId: id, event, organizationId, error: err instanceof Error ? err.name : 'unknown' }, 'notification not queued now; the worker will find it')
    })
  }
  return true
}

// Tasks whose run stopped before the notice (deploy, crash). A client a batch is still working on waits
export async function noticeAbandoned(now: Date = new Date()): Promise<number> {
  const rows = await prisma.recurringGenerationLog.findMany({
    where: { noticeDueAt: { lt: new Date(now.getTime() - ABANDONED_MS) } },
    distinct: ['clientId'], select: { clientId: true, template: { select: { organizationId: true } } },
  })
  const adjusted = await prisma.recurringBatchItem.findMany({
    where: { noticeDueAt: { lt: new Date(now.getTime() - ABANDONED_MS) } },
    distinct: ['clientId'], select: { clientId: true, batch: { select: { organizationId: true } } },
  })
  const due = [
    ...rows.map((r) => ({ clientId: r.clientId, organizationId: r.template.organizationId, send: noticeClient })),
    ...adjusted.map((r) => ({ clientId: r.clientId, organizationId: r.batch.organizationId, send: noticeAdjusted })),
  ]
  const busy = new Set((await prisma.recurringBatchItem.findMany({
    where: { clientId: { in: due.map((r) => r.clientId) }, status: 'PENDING', batch: { status: 'RUNNING' } }, distinct: ['clientId'], select: { clientId: true },
  })).map((i) => i.clientId))
  let sent = 0
  for (const { clientId, organizationId, send } of due) {
    if (busy.has(clientId)) continue
    // One client that errors does not hold up the others, of this office or of another
    try {
      if (await subscriptionStopped(organizationId)) continue
      if (await send(organizationId, clientId, officeHoursStart(startOfTodayInBRT(now)))) sent++
    } catch (err) {
      logger.error({ organizationId, clientId, error: err instanceof Error ? err.name : 'unknown' }, 'abandoned notice of recurring tasks not saved; next try in a minute')
    }
  }
  return sent
}
