import { Queue, Worker } from 'bullmq'
import { bullmqRedis } from '@/lib/redis'
import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'
import { JOB_RETENTION, observeWorker } from '@/lib/queue-hygiene'
import { purgeTemplateImports } from '@/modules/template-imports/template-imports.service'

const DAY_MS = 24 * 60 * 60 * 1000
// A preview not confirmed in a week was given up (it expires in 24 h anyway). The rows of a finished
// import hold client data as typed in the sheet: kept 90 days for "Baixar linhas com erro" and
// support; the import itself stays with its totals as history.
const PREVIEW_RETENTION_DAYS = 7
const ROWS_RETENTION_DAYS = 90

export async function purgeClientImports(now: Date = new Date()): Promise<{ previews: number; rows: number }> {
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
  return { previews: previews.count, rows: rows.count }
}

export async function startClientImportsPurgeCronWorker() {
  const cronQueue = new Queue('client-imports-purge-cron', { connection: bullmqRedis })
  await cronQueue.add('purge', {}, {
    repeat: { pattern: '15 4 * * *', tz: 'America/Sao_Paulo' }, // 4h15 BRT, after the other purges
    ...JOB_RETENTION,
    jobId: 'client-imports-purge',
  })
  return observeWorker(new Worker('client-imports-purge-cron', async () => {
    const result = await purgeClientImports()
    logger.info(result, 'Prévias e linhas antigas de importação de clientes removidas')
    const templates = await purgeTemplateImports()
    logger.info(templates, 'Conteúdo das prévias vencidas de importação de tarefas e OS removido')
  }, { connection: bullmqRedis }), 'client-imports-purge-cron')
}
