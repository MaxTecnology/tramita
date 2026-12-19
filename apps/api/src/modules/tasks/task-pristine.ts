import { Prisma } from '@prisma/client'

// Takes the task's row lock until the transaction ends. Every check-then-act on a task (pristine before
// deleting, current status before changing it) runs after this, so nothing slips in between.
export async function lockTask(tx: Prisma.TransactionClient, taskId: string): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM tasks WHERE id = ${taskId} FOR UPDATE`
}

// "What has history is not erased": a task can be deleted (or regenerated) only while nothing has happened
// to it. The single definition — every deleting path asks this, inside its transaction, after lockTask.
//
// Counts: anything a person did (history other than 'created', comments and files even if removed),
// deliveries made, approvals, protocols, answered document requests, documents the robot tied to it,
// notices already sent to the client, and a link to a client request.
// Does not count: what the system did on its own (history by 'system', automatic pauses), dependencies
// between OS, and deliverables/document requests configured but not used yet.
// countSentNotices: false — cancelling an approved request. Notices block deleting and regenerating only;
// cancelling never looked at them (the approval notice of that same request would block it otherwise).
export async function isTaskPristine(
  tx: Prisma.TransactionClient,
  taskId: string,
  opts: { ignoreRequestId?: string; countSentNotices?: boolean } = {},
): Promise<boolean> {
  const task = await tx.task.findUniqueOrThrow({ where: { id: taskId }, select: { sourceRequestId: true } })
  if (task.sourceRequestId && task.sourceRequestId !== opts.ignoreRequestId) return false

  const checks: (() => Promise<unknown>)[] = [
    () => tx.taskHistory.findFirst({ where: { taskId, actorType: { in: ['user', 'client'] }, action: { not: 'created' } }, select: { id: true } }),
    () => tx.comment.findFirst({ where: { taskId }, select: { id: true } }),
    () => tx.attachment.findFirst({ where: { taskId }, select: { id: true } }),
    () => tx.taskDeliverable.findFirst({ where: { taskId, deliveredAt: { not: null } }, select: { id: true } }),
    () => tx.taskApproval.findFirst({ where: { taskId }, select: { id: true } }),
    () => tx.protocol.findFirst({ where: { taskId }, select: { id: true } }),
    () => tx.taskDocumentRequirement.findFirst({
      where: { taskId, OR: [{ status: { not: 'PENDING' } }, { attachmentId: { not: null } }] },
      select: { id: true },
    }),
    () => tx.receivedDocument.findFirst({ where: { taskId }, select: { id: true } }),
    async () => opts.countSentNotices === false
      ? null
      : tx.notificationLog.findFirst({ where: { taskId, status: 'SENT' }, select: { id: true } }),
    () => tx.request.findFirst({
      where: { taskId, ...(opts.ignoreRequestId ? { id: { not: opts.ignoreRequestId } } : {}) },
      select: { id: true },
    }),
  ]
  // One at a time: an interactive transaction runs its queries in sequence anyway, and the first hit ends it.
  for (const check of checks) {
    if (await check()) return false
  }
  return true
}
