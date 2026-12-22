import { Queue, Worker } from 'bullmq'
import { bullmqRedis } from '@/lib/redis'
import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'
import { JOB_RETENTION, observeWorker } from '@/lib/queue-hygiene'
import { purgeTemplateImports } from '@/modules/template-imports/template-imports.service'
import { clearDoneRows, failClientImport } from '@/modules/client-imports/client-import-runner'

const DAY_MS = 24 * 60 * 60 * 1000
// A preview not confirmed in a week was given up (it expires in 24 h anyway). Of a finished import only
// the ERROR rows still hold what was typed in the sheet (the rest is cleared when it ends): kept 90 days
// for "Baixar linhas com erro" and support; the import itself stays with its totals as history.
const PREVIEW_RETENTION_DAYS = 7
const ROWS_RETENTION_DAYS = 90

export async function purgeClientImports(now: Date = new Date()): Promise<{ previews: number; rows: number; cleared: number }> {
  const previews = await prisma.clientImport.deleteMany({
    where: { status: 'PREVIEW', createdAt: { lt: new Date(now.getTime() - PREVIEW_RETENTION_DAYS * DAY_MS) } },
  })
  const rows = await prisma.clientImportRow.deleteMany({
    where: {
      import: {
        status: { in: ['DONE', 'FAILED'] },
        finishedAt: { lt: new Date(now.getTime() - ROWS_RETENTION_DAYS * DAY_MS) },
      },
    },
  })
  // Rows finished before the import started clearing them itself (or whose clearing failed)
  const cleared = await clearDoneRows({ import: { status: { in: ['DONE', 'FAILED'] } } })
  return { previews: previews.count, rows: rows.count, cleared }
}

// An import writes on every confirm, progress recount (every 25 rows) and end, and BullMQ retries in
// seconds: hours of silence mean the job is gone (lost in Redis before it started, or FAILED could not
// be written). It is given up like a last failed attempt: what was created stays, the rest goes to
// the errors file. A job that still comes back finds it FAILED and stops.
const STUCK_AFTER_HOURS = 6

export async function failStuckClientImports(now: Date = new Date()): Promise<number> {
  const stuck = await prisma.clientImport.findMany({
    where: { status: { in: ['QUEUED', 'RUNNING'] }, updatedAt: { lt: new Date(now.getTime() - STUCK_AFTER_HOURS * 60 * 60 * 1000) } },
    select: { id: true },
  })
  for (const { id } of stuck) {
    await failClientImport(id)
    logger.warn({ importId: id }, 'client import with no activity for hours marked as failed')
  }
  return stuck.length
}

export interface PurgeStep { name: string; run: () => Promise<unknown> }

// Every step runs even if an earlier one fails (each cleans different data); the job fails at the end
// so BullMQ keeps the failure visible
export async function runPurgeSteps(steps: PurgeStep[]): Promise<Record<string, unknown>> {
  const results: Record<string, unknown> = {}
  const failed: string[] = []
  for (const step of steps) {
    try {
      results[step.name] = await step.run()
      logger.info({ step: step.name, result: results[step.name] }, 'Limpeza das importações: passo concluído')
    } catch (err) {
      failed.push(step.name)
      logger.error({ step: step.name, error: err instanceof Error ? err.name : 'unknown' }, 'Limpeza das importações: passo falhou')
    }
  }
  if (failed.length > 0) throw new Error(`${failed.length} passo(s) da limpeza falharam: ${failed.join(', ')}`)
  return results
}

export async function startClientImportsPurgeCronWorker() {
  const cronQueue = new Queue('client-imports-purge-cron', { connection: bullmqRedis })
  await cronQueue.add('purge', {}, {
    repeat: { pattern: '15 4 * * *', tz: 'America/Sao_Paulo' }, // 4h15 BRT, after the other purges
    ...JOB_RETENTION,
    jobId: 'client-imports-purge',
  })
  return observeWorker(new Worker('client-imports-purge-cron', async () => {
    await runPurgeSteps([
      { name: 'importação de clientes parada', run: () => failStuckClientImports() },
      { name: 'importação de clientes', run: () => purgeClientImports() },
      { name: 'importação de tarefas e OS', run: () => purgeTemplateImports() },
    ])
  }, { connection: bullmqRedis }), 'client-imports-purge-cron')
}
