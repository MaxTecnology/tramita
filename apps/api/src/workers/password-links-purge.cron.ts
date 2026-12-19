import { Queue, Worker } from 'bullmq'
import { bullmqRedis } from '@/lib/redis'
import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'
import { JOB_RETENTION, observeWorker } from '@/lib/queue-hygiene'

const DAY_MS = 24 * 60 * 60 * 1000
// A used link is kept a while as a record (who set the password, when); an expired reset link that nobody
// used is worth nothing after a week. An unused INVITE is never removed, expired or not: it is what marks
// "never created a password" (Convite pendente, resend, invite on reactivation or e-mail change).
const USED_RETENTION_DAYS = 30
const EXPIRED_RETENTION_DAYS = 7

export async function purgeOldPasswordLinks(now: Date = new Date()): Promise<number> {
  const { count } = await prisma.passwordLink.deleteMany({
    where: {
      OR: [
        { usedAt: { lt: new Date(now.getTime() - USED_RETENTION_DAYS * DAY_MS) } },
        { kind: 'RESET', usedAt: null, expiresAt: { lt: new Date(now.getTime() - EXPIRED_RETENTION_DAYS * DAY_MS) } },
      ],
    },
  })
  return count
}

export async function startPasswordLinksPurgeCronWorker() {
  const cronQueue = new Queue('password-links-purge-cron', { connection: bullmqRedis })
  await cronQueue.add('purge', {}, {
    repeat: { pattern: '45 3 * * *', tz: 'America/Sao_Paulo' }, // 3h45 BRT, after the other purges
    ...JOB_RETENTION,
    jobId: 'password-links-purge',
  })
  return observeWorker(new Worker('password-links-purge-cron', async () => {
    const count = await purgeOldPasswordLinks()
    logger.info({ count }, 'Links de senha usados ou vencidos removidos')
  }, { connection: bullmqRedis }), 'password-links-purge-cron')
}
