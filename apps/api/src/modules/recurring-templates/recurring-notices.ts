import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'
import { brtMidnightInstant, startOfTodayInBRT } from '@/lib/date-only'
import { queueNotice, saveNotice } from '@/lib/queue'
import { AUDITED_TX } from '@/modules/tasks/tasks.service'

// The notice of new recurring tasks: one per client, however many tasks. The tasks say they still have to be
// told (RecurringGenerationLog.noticeDueAt, written with them); here they become one pending notice, in one
// transaction. Whoever stops in between loses nothing and repeats nothing.

const EVENT = 'RECURRING_TASKS_CREATED'
// Between clients of the same office: hundreds of WhatsApp messages at once get the number blocked
const GAP_MS = 5_000
// Older than this, whoever created the tasks stopped before telling the client
const ABANDONED_MS = 10 * 60_000

// Nobody is told at dawn about what was created on its own: 8 a.m. in Brasília, on the day given by its label
export const officeHoursStart = (today: Date): Date => new Date(brtMidnightInstant(new Date(today.getTime() + 12 * 3_600_000)).getTime() + 8 * 3_600_000)

// Called when all the tasks of the client in this run exist
export async function noticeClient(organizationId: string, clientId: string, notBefore: Date = new Date()): Promise<boolean> {
  const saved = await prisma.$transaction(async (tx) => {
    // One client at a time per office, so each takes its place after the previous one
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'recurring-notices:' + organizationId}::text))`
    const due = await tx.recurringGenerationLog.updateManyAndReturn({
      where: { clientId, noticeDueAt: { not: null }, template: { organizationId } },
      data: { noticeDueAt: null },
      select: { taskId: true },
    })
    const taskIds = due.flatMap((d) => (d.taskId ? [d.taskId] : []))
    if (taskIds.length === 0) return null
    const last = await tx.pendingNotice.findFirst({
      where: { organizationId, payload: { path: ['event'], equals: EVENT } }, orderBy: { nextAttemptAt: 'desc' }, select: { nextAttemptAt: true },
    })
    const sendAt = new Date(Math.max(notBefore.getTime(), Date.now(), last ? last.nextAttemptAt.getTime() + GAP_MS : 0))
    const id = await saveNotice(tx, { event: EVENT, organizationId, clientId, taskIds, metadata: {} }, sendAt)
    return { id, delay: sendAt.getTime() - Date.now() }
  }, AUDITED_TX)
  if (!saved) return false
  // With its own delay: left to the worker's search (every minute), the ones of that minute would go out together
  await queueNotice(saved.id, saved.delay).catch((err: unknown) => {
    logger.warn({ noticeId: saved.id, event: EVENT, organizationId, error: err instanceof Error ? err.name : 'unknown' }, 'notification not queued now; the worker will find it')
  })
  return true
}

// Tasks whose run stopped before the notice (deploy, crash). A client a batch is still working on waits
export async function noticeAbandoned(now: Date = new Date()): Promise<number> {
  const rows = await prisma.recurringGenerationLog.findMany({
    where: { noticeDueAt: { lt: new Date(now.getTime() - ABANDONED_MS) } },
    distinct: ['clientId'], select: { clientId: true, template: { select: { organizationId: true } } },
  })
  const busy = new Set((await prisma.recurringBatchItem.findMany({
    where: { clientId: { in: rows.map((r) => r.clientId) }, status: 'PENDING', batch: { status: 'RUNNING' } }, distinct: ['clientId'], select: { clientId: true },
  })).map((i) => i.clientId))
  let sent = 0
  for (const { clientId, template } of rows) {
    if (!busy.has(clientId) && await noticeClient(template.organizationId, clientId, officeHoursStart(startOfTodayInBRT(now)))) sent++
  }
  return sent
}
