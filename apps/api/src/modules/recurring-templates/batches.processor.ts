import type { Prisma, RecurringBatchAction } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'
import { AppError } from '@/errors/AppError'
import { subscriptionStopped } from '@/lib/subscription'
import { recordAudit } from '@/modules/audit/audit.service'
import { AUDITED_TX } from '@/modules/tasks/tasks.service'
import { generateOccurrence, UNEXPECTED_FAILURE } from './generate-occurrence'
import { occurrenceOfPeriod } from './occurrences'
import { rulesForClient } from './recurrence-location'
import { applyTaskUpdate } from './task-updates.apply'
import { updateOptionsSchema } from './task-updates.schema'
import { noticeAdjusted, noticeClient } from './recurring-notices'

// Short on purpose: offices take turns, and a deploy does not wait for a whole batch
export const BATCH_SLICE_MS = 50_000
const STOPPED = 'A assinatura do escritório foi interrompida antes desta tarefa ser gerada.'
const LEFT_OUT = 'Foi dispensada ou excluída depois do pedido, por isso não foi gerada.'
const MOVED = 'Teve movimentação depois da prévia, por isso ficou como estava.'
const CHANGED = 'A recorrência mudou e não vence mais nesse período.'

// One batch at a time per office, the oldest first: who asks for many does not hold up the other offices.
// Returns true while the office has work.
export async function processOfficeSlice(organizationId: string, options: SliceOptions = {}): Promise<boolean> {
  const oldest = await prisma.recurringBatch.findFirst({ where: { organizationId, status: 'RUNNING' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true } })
  if (!oldest) return false
  if (await processBatchSlice(oldest.id, options)) return true
  return (await prisma.recurringBatch.count({ where: { organizationId, status: 'RUNNING' } })) > 0
}

interface SliceOptions { budgetMs?: number; signal?: AbortSignal }

// Creates the tasks of a batch, client by client, for up to budgetMs. What is left is in the database, so
// stopping anywhere and going on later neither repeats nor loses a task. Returns true while there is more.
export async function processBatchSlice(batchId: string, { budgetMs = BATCH_SLICE_MS, signal }: SliceOptions = {}): Promise<boolean> {
  const startedAt = Date.now()
  const outOfTime = () => signal?.aborted || Date.now() - startedAt >= budgetMs
  for (;;) {
    const batch = await prisma.recurringBatch.findUnique({ where: { id: batchId }, select: { status: true, kind: true, options: true, organizationId: true, includeSkipped: true } })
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
      select: { id: true, templateId: true, duePeriod: true, action: true, sourceTaskId: true, template: { include: { dueRules: true } }, client: { select: { name: true, estado: true, ibgeCityCode: true } } },
    })
    for (const item of items) {
      if (outOfTime()) return true
      if (batch.kind === 'UPDATE') await updateItem(organizationId, item, batch.options)
      else await createItem(organizationId, clientId, item, batch.includeSkipped)
    }
    // All the tasks of the client exist: one notice. If it stops right here, noticeAbandoned sends it
    await noticeClient(organizationId, clientId)
    if (batch.kind === 'UPDATE') await noticeAdjusted(organizationId, clientId)
  }
}

// CREATED and UPDATED are marked in the transaction of the task
async function updateItem(organizationId: string, item: { id: string; action: RecurringBatchAction | null; sourceTaskId: string | null }, raw: Prisma.JsonValue): Promise<void> {
  const answer = (data: { status: 'EXISTS' } | { status: 'MOVED' | 'FAILED'; errorMessage: string }) =>
    prisma.recurringBatchItem.updateMany({ where: { id: item.id, status: 'PENDING' }, data })
  const options = updateOptionsSchema.safeParse(raw)
  if (!options.success || !item.action || !item.sourceTaskId) {
    await answer({ status: 'FAILED', errorMessage: UNEXPECTED_FAILURE })
    return
  }
  const { actor, reason, overwriteText, notifyClients, templateHash } = options.data
  const outcome = await applyTaskUpdate({
    organizationId, taskId: item.sourceTaskId, action: item.action, actor, reason, overwriteText, expectedTemplate: templateHash, batchItemId: item.id, notifyClient: notifyClients,
  })
  if (outcome.status === 'FAILED') await answer({ status: 'FAILED', errorMessage: outcome.errorMessage })
  else if (outcome.status === 'MOVED') await answer({ status: 'MOVED', errorMessage: MOVED })
  else if (outcome.status === 'EQUAL') await answer({ status: 'EXISTS' })
}

type Item = {
  id: string; templateId: string; duePeriod: string
  template: Parameters<typeof rulesForClient>[0] & Parameters<typeof occurrenceOfPeriod>[1]
  client: Parameters<typeof rulesForClient>[1]
}

async function createItem(organizationId: string, clientId: string, item: Item, allowSkipped: boolean): Promise<void> {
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
    const outcome = await generateOccurrence({ organizationId, templateId: item.templateId, clientId, occurrence, allowSkipped, batchItemId: item.id })
    if (outcome.status === 'FAILED') await answer({ status: 'FAILED', errorMessage: outcome.errorMessage })
    // Skipped or deleted since the batch was asked: that later choice wins
    else if (outcome.status === 'SKIPPED') await answer({ status: 'FAILED', errorMessage: LEFT_OUT })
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
    const updating = (await tx.recurringBatch.findUniqueOrThrow({ where: { id: batchId }, select: { kind: true } })).kind === 'UPDATE'
    await recordAudit(tx, { type: 'system', id: 'system', name: 'Sistema (recorrência)', role: null, ip: null, userAgent: null }, {
      organizationId, action: 'recurring.batch_finished', entityType: 'recurring_batch', entityId: batchId, clientId: null,
      summary: updating
        ? `Atualização de tarefas geradas concluída: ${count('UPDATED')} ajustada(s), ${result.created} criada(s) no lugar, ${result.exists} já igual(is), ${count('MOVED')} com movimentação nova, ${result.failed} com falha`
        : `Lote de tarefas recorrentes concluído: ${result.created} criada(s), ${result.exists} já existia(m), ${result.failed} com falha`,
      snapshot: updating ? { ...result, updated: count('UPDATED'), moved: count('MOVED') } : result,
    })
  }, AUDITED_TX)
}
