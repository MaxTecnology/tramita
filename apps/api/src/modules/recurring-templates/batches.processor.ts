import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'
import { AppError } from '@/errors/AppError'
import { subscriptionStopped } from '@/lib/subscription'
import { recordAudit } from '@/modules/audit/audit.service'
import { AUDITED_TX } from '@/modules/tasks/tasks.service'
import { generateOccurrence, UNEXPECTED_FAILURE } from './generate-occurrence'
import { occurrenceOfPeriod } from './occurrences'
import { rulesForClient } from './recurrence-location'
import { noticeClient } from './recurring-notices'

// Short on purpose: offices take turns, and a deploy does not wait for a whole batch
export const BATCH_SLICE_MS = 50_000
const STOPPED = 'A assinatura do escritório foi interrompida antes desta tarefa ser gerada.'
const CHANGED = 'A recorrência mudou e não vence mais nesse período.'

// Creates the tasks of a batch, client by client, for up to budgetMs. What is left is in the database, so
// stopping anywhere and going on later neither repeats nor loses a task. Returns true while there is more.
export async function processBatchSlice(batchId: string, { budgetMs = BATCH_SLICE_MS, signal }: { budgetMs?: number; signal?: AbortSignal } = {}): Promise<boolean> {
  const startedAt = Date.now()
  const outOfTime = () => signal?.aborted || Date.now() - startedAt >= budgetMs
  for (;;) {
    const batch = await prisma.recurringBatch.findUnique({ where: { id: batchId }, select: { status: true, organizationId: true } })
    if (!batch || batch.status === 'DONE') return false
    const { organizationId } = batch
    const next = await prisma.recurringBatchItem.findFirst({ where: { batchId, status: 'PENDING' }, orderBy: { clientId: 'asc' }, select: { clientId: true } })
    if (!next) {
      await finish(batchId, organizationId)
      return false
    }
    if (outOfTime()) return true
    if (await subscriptionStopped(organizationId)) {
      await prisma.recurringBatchItem.updateMany({ where: { batchId, status: 'PENDING' }, data: { status: 'FAILED', errorMessage: STOPPED } })
      continue
    }

    const { clientId } = next
    const items = await prisma.recurringBatchItem.findMany({
      where: { batchId, clientId, status: 'PENDING' }, orderBy: [{ duePeriod: 'asc' }, { templateId: 'asc' }],
      select: { id: true, templateId: true, duePeriod: true, template: { include: { dueRules: true } }, client: { select: { name: true, estado: true, ibgeCityCode: true } } },
    })
    for (const item of items) {
      if (outOfTime()) return true
      await createItem(organizationId, clientId, item)
    }
    // All the tasks of the client exist: one notice. If it stops right here, noticeAbandoned sends it
    await noticeClient(organizationId, clientId)
  }
}

type Item = {
  id: string; templateId: string; duePeriod: string
  template: Parameters<typeof rulesForClient>[0] & Parameters<typeof occurrenceOfPeriod>[1]
  client: Parameters<typeof rulesForClient>[1]
}

async function createItem(organizationId: string, clientId: string, item: Item): Promise<void> {
  // The first answer stays: another worker on the same batch may have written it
  const answer = (data: { status: 'EXISTS' } | { status: 'FAILED'; errorMessage: string }) =>
    prisma.recurringBatchItem.updateMany({ where: { id: item.id, status: 'PENDING' }, data })
  const occurrence = occurrenceOfPeriod(item.duePeriod, { ...item.template, ...rulesForClient(item.template, item.client) })
  if (!occurrence) {
    await answer({ status: 'FAILED', errorMessage: CHANGED })
    return
  }
  try {
    // Created: the item is marked in the transaction of the task
    const outcome = await generateOccurrence({ organizationId, templateId: item.templateId, clientId, occurrence, allowSkipped: true, batchItemId: item.id })
    if (outcome.status === 'FAILED') await answer({ status: 'FAILED', errorMessage: outcome.errorMessage })
    else if (outcome.status !== 'SUCCESS') await answer({ status: 'EXISTS' })
  } catch (err) {
    if (!(err instanceof AppError)) logger.error({ organizationId, itemId: item.id, error: err instanceof Error ? err.name : 'unknown' }, 'recurring batch item failed')
    await answer({ status: 'FAILED', errorMessage: err instanceof AppError ? err.message : UNEXPECTED_FAILURE })
  }
}

async function finish(batchId: string, organizationId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const done = await tx.recurringBatch.updateMany({ where: { id: batchId, status: 'RUNNING' }, data: { status: 'DONE', finishedAt: new Date() } })
    if (done.count === 0) return
    const groups = await tx.recurringBatchItem.groupBy({ by: ['status'], where: { batchId }, _count: true })
    const count = (status: string) => groups.find((g) => g.status === status)?._count ?? 0
    const result = { created: count('CREATED'), exists: count('EXISTS'), failed: count('FAILED') }
    await recordAudit(tx, { type: 'system', id: 'system', name: 'Sistema (recorrência)', role: null, ip: null, userAgent: null }, {
      organizationId, action: 'recurring.batch_finished', entityType: 'recurring_batch', entityId: batchId, clientId: null,
      summary: `Lote de tarefas recorrentes concluído: ${result.created} criada(s), ${result.exists} já existia(m), ${result.failed} com falha`,
      snapshot: result,
    })
  }, AUDITED_TX)
}
