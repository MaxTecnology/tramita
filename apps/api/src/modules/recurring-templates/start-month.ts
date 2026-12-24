import type { Prisma } from '@prisma/client'
import { startOfTodayInBRT } from '@/lib/date-only'
import { monthStart } from './occurrences'

// The control of a link never goes back: a start already in the future stays
export async function moveStartMonth(tx: Prisma.TransactionClient, where: Prisma.RecurringTaskAssignmentWhereInput, month: Date): Promise<void> {
  await tx.recurringTaskAssignment.updateMany({ where: { AND: [where, { startMonth: { lt: month } }] }, data: { startMonth: month } })
}

// Turned back on (client, link or template): starts again in the current month, without the time it was off
export const resetStartMonth = (tx: Prisma.TransactionClient, where: Prisma.RecurringTaskAssignmentWhereInput, today: Date = startOfTodayInBRT(new Date())) =>
  moveStartMonth(tx, where, monthStart(today))
