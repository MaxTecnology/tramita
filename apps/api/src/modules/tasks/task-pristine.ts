import { UNCONFIRMED } from '@/lib/delivery-error'
import { Prisma } from '@prisma/client'

// Takes the task's row lock until the transaction ends, for check-then-act on its state (current status
// before changing it): another move/edit/reconsider/delete of the same task waits. FOR NO KEY UPDATE —
// comments, files and other rows that point at the task still get in meanwhile (they don't touch its state).
export async function lockTask(tx: Prisma.TransactionClient, taskId: string): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM tasks WHERE id = ${taskId} FOR NO KEY UPDATE`
}

// For the paths that decide on isTaskPristine (delete, regenerate, cancel an approved request): FOR UPDATE
// also holds new comments, files, approvals… pointing at the task until the transaction ends, so "nothing
// happened to it" stays true until the delete — a comment slipping in would be erased with it (cascade).
export async function lockTaskForPristineCheck(tx: Prisma.TransactionClient, taskId: string): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM tasks WHERE id = ${taskId} FOR UPDATE`
}

// "What has history is not erased": a task can be deleted (or regenerated) only while nothing has happened
// to it. The single definition — every deleting path asks this, inside its transaction, after
// lockTaskForPristineCheck.
//
// Counts: anything a person did (history other than 'created', comments and files even if removed),
// deliveries made, approvals, protocols, answered document requests, documents the robot tied to it,
// notices already sent to the client, and a link to a client request.
// Does not count: what the system did on its own (history by 'system', automatic pauses), dependencies
// between OS, and deliverables/document requests configured but not used yet.
// countSentNotices: false — cancelling an approved request. Notices block deleting and regenerating only;
// cancelling never looked at them (the approval notice of that same request would block it otherwise).
export async function isTaskPristine(tx: Prisma.TransactionClient, taskId: string, opts: PristineOptions = {}): Promise<boolean> {
  await tx.task.findUniqueOrThrow({ where: { id: taskId }, select: { id: true } })
  // One at a time: an interactive transaction runs its queries in sequence anyway, and the first hit ends it.
  for (const { find } of movementChecks(tx, [taskId], opts)) {
    if ((await find()).length > 0) return false
  }
  return true
}

// What happened to each task, in the words of the screen. A task that is not in the map is pristine
export async function movementsOf(tx: Prisma.TransactionClient, taskIds: string[]): Promise<Map<string, string[]>> {
  const found = new Map<string, string[]>()
  if (taskIds.length === 0) return found
  for (const { label, find } of movementChecks(tx, taskIds, {})) {
    for (const id of new Set(await find())) {
      const labels = found.get(id) ?? []
      if (!labels.includes(label)) found.set(id, [...labels, label])
    }
  }
  return found
}

interface PristineOptions { ignoreRequestId?: string; countSentNotices?: boolean }

// Each answers with the ids, among these, of the tasks it happened to
function movementChecks(tx: Prisma.TransactionClient, ids: string[], opts: PristineOptions): { label: string; find: () => Promise<string[]> }[] {
  const taskId = { in: ids }
  const asked = new Set(ids)
  const of = (rows: { taskId: string | null }[]) => rows.flatMap((r) => (r.taskId ? [r.taskId] : []))
  const one = { select: { taskId: true }, distinct: ['taskId' as const] }
  return [
    {
      label: 'solicitação do cliente',
      find: async () => (await tx.task.findMany({
        where: { id: taskId, sourceRequestId: { not: null }, ...(opts.ignoreRequestId ? { NOT: { sourceRequestId: opts.ignoreRequestId } } : {}) }, select: { id: true },
      })).map((t) => t.id),
    },
    { label: 'conversa', find: async () => of(await tx.comment.findMany({ where: { taskId }, ...one })) },
    { label: 'arquivo', find: async () => of(await tx.attachment.findMany({ where: { taskId }, ...one })) },
    { label: 'entrega feita', find: async () => of(await tx.taskDeliverable.findMany({ where: { taskId, deliveredAt: { not: null } }, ...one })) },
    { label: 'aprovação', find: async () => of(await tx.taskApproval.findMany({ where: { taskId }, ...one })) },
    { label: 'protocolo', find: async () => of(await tx.protocol.findMany({ where: { taskId }, ...one })) },
    {
      label: 'documento respondido',
      find: async () => of(await tx.taskDocumentRequirement.findMany({ where: { taskId, OR: [{ status: { not: 'PENDING' } }, { attachmentId: { not: null } }] }, ...one })),
    },
    { label: 'documento lido pelo robô', find: async () => of(await tx.receivedDocument.findMany({ where: { taskId }, ...one })) },
    {
      label: 'aviso enviado ao cliente',
      find: async () => {
        if (opts.countSentNotices === false) return []
        const sent = await tx.notificationLog.findMany({
          where: {
            // The push is the bell on the phone, and the bell does not count: it goes even with every notice turned off
            channel: { not: 'PUSH' },
            AND: [
              { OR: [{ taskId }, { tasks: { some: { taskId } } }] },
              { OR: [{ status: 'SENT' }, { sendingSince: { not: null } }, { error: { startsWith: UNCONFIRMED } }] },
            ],
          },
          select: { taskId: true, tasks: { where: { taskId }, select: { taskId: true } } },
        })
        return [...of(sent), ...sent.flatMap((n) => of(n.tasks))].filter((id) => asked.has(id))
      },
    },
    {
      label: 'solicitação do cliente',
      find: async () => of(await tx.request.findMany({ where: { taskId, ...(opts.ignoreRequestId ? { id: { not: opts.ignoreRequestId } } : {}) }, select: { taskId: true } })),
    },
    {
      label: 'alteração feita por alguém',
      find: async () => of(await tx.taskHistory.findMany({ where: { taskId, actorType: { in: ['user', 'client'] }, action: { not: 'created' } }, ...one })),
    },
  ]
}
