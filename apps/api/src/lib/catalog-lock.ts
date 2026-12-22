import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { AppError } from '@/errors/AppError'
import { isLockTimeout } from '@/modules/audit/audit.service'

// Recurring task and OS model names are not unique in the database: every write that creates or
// renames one (screen and spreadsheet import) takes this per-office lock first, so the name check and
// the write see the same catalog.

// An import at the sheet limits (1,000 tasks/OS, 11,000 places and documents, places by city) took
// ~10 s locally on 2026-12-22; past this the import confirmation answers 422 and nothing is written
export const CATALOG_TX = { timeout: 30_000 } as const

// Ids already checked in this transaction (department of the office, robot type accessible to it)
export type AssertCache = { departments: Set<string>; obligations: Set<string> }

export async function lockOrgCatalog(tx: Prisma.TransactionClient, organizationId: string, lockTimeout = '15s'): Promise<void> {
  try {
    // The limit is for this wait only: the rest of the transaction keeps the lock_timeout it had
    const [previous] = await tx.$queryRaw<{ value: string }[]>`SELECT current_setting('lock_timeout') AS value`
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${lockTimeout}::text, true)`
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'catalog:' + organizationId}::text))`
    await tx.$executeRaw`SELECT set_config('lock_timeout', ${previous?.value ?? '0'}::text, true)`
  } catch (err) {
    if (isLockTimeout(err)) {
      throw new AppError(409, 'Outra gravação de tarefas ou OS deste escritório está em andamento. Tente de novo em instantes.')
    }
    throw err
  }
}

export async function withCatalogLock<T>(organizationId: string, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await lockOrgCatalog(tx, organizationId)
    return fn(tx)
  }, CATALOG_TX)
}
