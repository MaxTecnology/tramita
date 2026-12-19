import type { Prisma, TaskStatus } from '@prisma/client'
import { AppError } from '@/errors/AppError'
import { REASON_MIN } from './tasks.schema'

export const ADMIN_ONLY_RECONSIDER = 'Só o administrador pode reconsiderar uma tarefa desconsiderada'
export const RECONSIDER_REASON_MESSAGE = 'Informe o motivo para reconsiderar a tarefa'
export const NOT_DISREGARDED = 'Essa tarefa não está desconsiderada'

// A disregarded task stays where it is for everyone but the admin: taking it out of there (by status or
// by column) is reconsidering it. Fails closed: an unknown role is refused.
export function assertCanTouchDisregarded(actor: { role?: string }): void {
  if (actor.role !== 'ORG_ADMIN') throw new AppError(403, ADMIN_ONLY_RECONSIDER)
}

export function assertReconsiderReason(reason: string | undefined): string {
  const trimmed = reason?.trim() ?? ''
  if (trimmed.length < REASON_MIN) throw new AppError(422, RECONSIDER_REASON_MESSAGE)
  return trimmed
}

type Place = { column: { id: string; title: string; statusEffect: string }; status: TaskStatus }

// Where the task was before it was disregarded, read from its history:
// - status: fromValue of the last status_changed into DISREGARDED (old data without it: OPEN);
// - column: if it sits in a DISREGARDED column, the column it was moved from into this one; otherwise it
//   was disregarded where it was and stays there. A column that no longer exists falls back to the
//   board's first OPEN column, else its first column.
// A column with its own status (not NONE) decides the status, as a move to it would.
export async function previousPlace(
  tx: Prisma.TransactionClient,
  taskId: string,
  current: { id: string; title: string; boardId: string; statusEffect: string },
): Promise<Place> {
  const lastDisregard = await tx.taskHistory.findFirst({
    where: { taskId, action: 'status_changed', toValue: 'DISREGARDED' },
    orderBy: { createdAt: 'desc' },
    select: { fromValue: true },
  })
  const previousStatus = (lastDisregard?.fromValue ?? 'OPEN') as TaskStatus

  const columns = await tx.column.findMany({
    where: { boardId: current.boardId },
    orderBy: { position: 'asc' },
    select: { id: true, title: true, statusEffect: true },
  })
  let column = columns.find((c) => c.id === current.id) ?? null
  if (current.statusEffect === 'DISREGARDED') {
    const movedIn = await tx.taskHistory.findFirst({
      where: { taskId, action: 'moved_to', toColumnId: current.id },
      orderBy: { createdAt: 'desc' },
      select: { fromColumnId: true },
    })
    column = columns.find((c) => c.id === movedIn?.fromColumnId && c.statusEffect !== 'DISREGARDED')
      ?? columns.find((c) => c.statusEffect === 'OPEN')
      ?? columns.find((c) => c.statusEffect !== 'DISREGARDED')
      ?? columns[0]
      ?? null
  }
  if (!column) throw new AppError(409, 'O processo dessa tarefa não tem colunas')

  const effect = column.statusEffect
  const status = effect !== 'NONE' && effect !== 'DISREGARDED' ? (effect as TaskStatus) : previousStatus
  return { column, status }
}
