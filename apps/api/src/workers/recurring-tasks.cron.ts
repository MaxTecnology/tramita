import { Queue, Worker } from 'bullmq'
import { bullmqRedis } from '@/lib/redis'
import { runDailyCheck } from '@/modules/recurring-templates/daily-check'
import { JOB_RETENTION, observeWorker } from '@/lib/queue-hygiene'

export async function startRecurringTasksCronWorker() {
  const cronQueue = new Queue('recurring-tasks-cron', { connection: bullmqRedis })

  // Fixed time and zone, never `every`: that one drifts with the restarts. 6 a.m., before the 8 a.m. digest
  await cronQueue.add('generate', {}, {
    repeat: { pattern: '0 6 * * *', tz: 'America/Sao_Paulo' },
    ...JOB_RETENTION,
    jobId: 'recurring-tasks-generate',
  })

  return observeWorker(new Worker('recurring-tasks-cron', async () => {
    await runDailyCheck()
  }, { connection: bullmqRedis }), 'recurring-tasks-cron')
}
