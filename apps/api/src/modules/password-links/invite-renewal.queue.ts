import { Queue, Worker } from 'bullmq'
import { bullmqRedis, queueRedis } from '@/lib/redis'
import { observeWorker } from '@/lib/queue-hygiene'
import { hashToken, invitedByLink, renewInvite, type LinkSubject } from './password-links.service'
import { PASSWORD_RESET_JOB_OPTIONS } from './password-reset.queue'

// "Receive a new link" on the page of an expired invite. Answered at once and handled by the worker, so
// neither the answer nor its timing says whether the token ever existed. Its own queue: the worker of
// the previous version, still up during a deploy, would read this job as a password reset for everyone.
interface InviteRenewalJob { tokenHash: string; subject?: LinkSubject }
export const inviteRenewalQueue = new Queue<InviteRenewalJob>('invite-renewal-queue', { connection: queueRedis })

// Only the hash travels: whoever reads Redis cannot use the link
export async function enqueueInviteRenewal(token: string): Promise<void> {
  await inviteRenewalQueue.add('renew', { tokenHash: hashToken(token) }, PASSWORD_RESET_JOB_OPTIONS)
}

// The person's turn (one a minute) is taken on the first attempt: the retries go by the remembered subject
export async function processInviteRenewal(job: { data: InviteRenewalJob; updateData: (data: InviteRenewalJob) => Promise<void> }): Promise<void> {
  let { subject } = job.data
  if (!subject) {
    const found = await invitedByLink(job.data.tokenHash)
    if (!found) return
    subject = found
    await job.updateData({ ...job.data, subject })
  }
  if (!(await renewInvite(subject, job.data.tokenHash))) throw new Error('invite renewal e-mail failed')
}

export function startInviteRenewalWorker() {
  return observeWorker(new Worker<InviteRenewalJob>('invite-renewal-queue', (job) => processInviteRenewal(job), { connection: bullmqRedis }), 'invite-renewal-queue')
}
