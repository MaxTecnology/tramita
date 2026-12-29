import { Queue, Worker } from 'bullmq'
import { bullmqRedis } from '@/lib/redis'
import { runDueReminders } from '@/modules/notifications/due-reminders'
import { JOB_RETENTION, observeWorker } from '@/lib/queue-hygiene'

export async function startDueRemindersCronWorker() {
  const cronQueue = new Queue('due-reminders-cron', { connection: bullmqRedis })

  // 9 a.m., after the recurring tasks (6) and what waits for the business hours (8)
  await cronQueue.add('remind', {}, {
    repeat: { pattern: '0 9 * * *', tz: 'America/Sao_Paulo' },
    ...JOB_RETENTION,
    // Who was already told is skipped: running again is safe
    attempts: 5,
    backoff: { type: 'exponential', delay: 60_000 },
    jobId: 'due-reminders-remind',
  })

  return observeWorker(new Worker('due-reminders-cron', async () => {
    await runDueReminders()
  }, { connection: bullmqRedis }), 'due-reminders-cron')
}
