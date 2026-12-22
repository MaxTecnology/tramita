import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'
import { AppError } from '@/errors/AppError'
import { clientBodySchema, type ClientBody, type ClientUserLink } from '@/modules/clients/clients.schema'
import { clientDuplicateMessage, createClientInTx, resolveClientCity } from '@/modules/clients/clients.service'
import { PlanLimitError } from '@/modules/clients/client-coverage'
import type { RowProblem } from './client-imports.types'

export interface ClientImportJob { importId: string; organizationId: string }

const RECOUNT_EVERY = 25
const PLAN_FULL = 'Limite do plano atingido: este cliente não foi importado.'
const CONTACT_INACTIVE = 'Este contato do portal está desativado. Reative-o antes de importar.'
const INTERRUPTED = 'Importação interrompida: esta linha não foi importada.'
const UNEXPECTED = 'Não foi possível importar esta linha. Envie-a de novo mais tarde.'
const SUBSCRIPTION_STOPPED = 'Assinatura suspensa ou cancelada: este cliente não foi importado.'

export interface RunOptions {
  // The queue will not try again: a row that keeps failing is reported instead of blocking the rest
  lastAttempt?: boolean
}

// What the preview stored for a READY row (ImportClientData); read back defensively, it is JSON
const storedRowSchema = z.object({
  company: z.record(z.unknown()),
  departments: z.array(z.object({ departmentId: z.string(), responsibleUserId: z.string() })),
  contact: z.object({ name: z.string(), email: z.string(), phone: z.string().nullable() }),
})

function errorProblem(message: string): Prisma.InputJsonValue {
  const problem: RowProblem = { column: null, message, level: 'error' }
  return [{ column: problem.column, message: problem.message, level: problem.level }]
}

// Every row write is conditioned on READY: once the import was given up (FAILED), an old job that is
// still running cannot overwrite what the office was told
async function markRowError(rowId: string, message: string): Promise<void> {
  await prisma.clientImportRow.updateMany({ where: { id: rowId, status: 'READY' }, data: { status: 'ERROR', problems: errorProblem(message) } })
}

// The row left READY under the job (the import was marked FAILED): the client must not be created
class ImportStoppedError extends Error {
  constructor() {
    super('client import stopped under the job')
    this.name = 'ImportStoppedError'
  }
}

async function recount(
  importId: string,
  extra: Prisma.ClientImportUpdateManyMutationInput = {},
  onlyWhile?: Prisma.ClientImportWhereInput,
  db: Prisma.TransactionClient = prisma,
) {
  const groups = await db.clientImportRow.groupBy({ by: ['status'], where: { importId }, _count: { _all: true } })
  const count = (status: string) => groups.find((g) => g.status === status)?._count._all ?? 0
  await db.clientImport.updateMany({
    where: { id: importId, ...onlyWhile },
    data: { createdCount: count('CREATED'), errorRows: count('ERROR'), ...extra },
  })
}

// A row that became a client (or was skipped because the client exists) has nothing left to fix: the
// cells typed in the sheet (CNPJ/CPF, e-mail, phone) already live in the client, so they are dropped.
// Only ERROR rows keep them, for "Baixar linhas com erro". The daily purge runs this too, as a net.
export const DONE_ROW_STATUSES: Prisma.EnumClientImportRowStatusFilter = { in: ['CREATED', 'SKIPPED'] }

export async function clearDoneRows(where: Prisma.ClientImportRowWhereInput, db: Prisma.TransactionClient = prisma): Promise<number> {
  const { count } = await db.clientImportRow.updateMany({
    where: { ...where, status: DONE_ROW_STATUSES, OR: [{ data: { not: Prisma.DbNull } }, { NOT: { original: { equals: {} } } }] },
    data: { original: {}, data: Prisma.DbNull },
  })
  return count
}

// The registration body for one row, or the reason it cannot be imported now
async function bodyFor(organizationId: string, data: Prisma.JsonValue): Promise<ClientBody | string> {
  const stored = storedRowSchema.safeParse(data)
  if (!stored.success) return 'Linha inválida: envie a planilha de novo.'
  const { company, departments, contact } = stored.data
  const departmentIds = departments.map((d) => d.departmentId)

  const existing = await prisma.clientUser.findFirst({
    where: { organizationId, email: { equals: contact.email, mode: 'insensitive' } },
    select: { id: true, isActive: true },
  })
  if (existing && !existing.isActive) return CONTACT_INACTIVE
  const link: ClientUserLink = existing
    ? { existingId: existing.id, departmentIds }
    : { name: contact.name, email: contact.email, phone: contact.phone ?? undefined, departmentIds }

  const body = clientBodySchema.safeParse({ ...company, departments, clientUsers: [link] })
  if (!body.success) return body.error.issues[0]?.message ?? 'Linha inválida: envie a planilha de novo.'
  return body.data
}

// Same rule as checkSubscription: suspended, cancelled or a grace period that ran out stop the writes.
// Checked when the job starts and at every progress recount.
async function subscriptionStopped(organizationId: string): Promise<boolean> {
  const org = await prisma.organization.findUnique({ where: { id: organizationId }, select: { subscriptionStatus: true, gracePeriodEndsAt: true } })
  if (!org) return true
  if (org.subscriptionStatus === 'SUSPENDED' || org.subscriptionStatus === 'CANCELLED') return true
  return org.subscriptionStatus === 'GRACE_PERIOD' && !!org.gracePeriodEndsAt && org.gracePeriodEndsAt < new Date()
}

type RowOutcome = 'DONE' | 'PLAN_FULL' | 'STOPPED'

async function importRow(organizationId: string, row: { id: string; data: Prisma.JsonValue }, options: RunOptions): Promise<RowOutcome> {
  try {
    const body = await bodyFor(organizationId, row.data)
    if (typeof body === 'string') {
      await markRowError(row.id, body)
      return 'DONE'
    }
    const cidade = await resolveClientCity(body.estado, body.ibgeCityCode)
    // The import never invites: the office sends the invites in batch later ("Enviar convites pendentes")
    await prisma.$transaction(async (tx) => {
      const clientId = await createClientInTx(tx, organizationId, body, cidade, [])
      const marked = await tx.clientImportRow.updateMany({ where: { id: row.id, status: 'READY' }, data: { status: 'CREATED', clientId } })
      if (marked.count === 0) throw new ImportStoppedError() // rolls the client back
    })
    return 'DONE'
  } catch (err) {
    if (err instanceof ImportStoppedError) return 'STOPPED'
    if (err instanceof PlanLimitError) return 'PLAN_FULL'
    const duplicate = clientDuplicateMessage(err)
    if (duplicate) {
      await markRowError(row.id, duplicate)
      return 'DONE'
    }
    if (err instanceof AppError) {
      await markRowError(row.id, err.message)
      return 'DONE'
    }
    // Unexpected (database down, bug): BullMQ tries the job again; rows already CREATED are skipped.
    // On the last attempt the row is reported, so one bad row does not hold back the ones after it.
    if (!options.lastAttempt) throw err
    logger.error({ rowId: row.id, error: err instanceof Error ? err.name : 'unknown' }, 'client import row failed unexpectedly')
    await markRowError(row.id, UNEXPECTED)
    return 'DONE'
  }
}

// Turns the READY rows of a confirmed import into clients, one transaction per row. Safe to run again:
// only rows still READY are touched.
export async function runClientImport({ importId, organizationId }: ClientImportJob, options: RunOptions = {}): Promise<void> {
  const found = await prisma.clientImport.findFirst({ where: { id: importId, organizationId }, select: { status: true, startedAt: true } })
  if (!found) {
    logger.warn({ importId, organizationId }, 'client import job without a matching import')
    return
  }
  if (found.status !== 'QUEUED' && found.status !== 'RUNNING') return
  // Conditioned: an import marked FAILED since the read above is not brought back
  const started = await prisma.clientImport.updateMany({
    where: { id: importId, status: { in: ['QUEUED', 'RUNNING'] } },
    data: { status: 'RUNNING', startedAt: found.startedAt ?? new Date() },
  })
  if (started.count === 0) return

  const rows = await prisma.clientImportRow.findMany({
    where: { importId, status: 'READY' },
    orderBy: { rowNumber: 'asc' },
    select: { id: true, data: true },
  })
  for (const [index, row] of rows.entries()) {
    if (index % RECOUNT_EVERY === 0 && await subscriptionStopped(organizationId)) {
      logger.warn({ importId }, 'client import stopped: subscription suspended or cancelled')
      await prisma.clientImportRow.updateMany({ where: { importId, status: 'READY' }, data: { status: 'ERROR', problems: errorProblem(SUBSCRIPTION_STOPPED) } })
      break
    }
    const outcome = await importRow(organizationId, row, options)
    if (outcome === 'STOPPED') {
      // The row is no longer READY: the import was given up (FAILED), or another job of the same
      // import (a stalled one delivered again) already handled it — then this one goes on
      const current = await prisma.clientImport.findUnique({ where: { id: importId }, select: { status: true } })
      if (current?.status !== 'RUNNING') {
        logger.warn({ importId }, 'client import was given up while this job still ran; stopping')
        return
      }
      continue
    }
    if (outcome === 'PLAN_FULL') {
      await prisma.clientImportRow.updateMany({ where: { importId, status: 'READY' }, data: { status: 'ERROR', problems: errorProblem(PLAN_FULL) } })
      break
    }
    if ((index + 1) % RECOUNT_EVERY === 0) await recount(importId)
  }
  await recount(importId, { status: 'DONE', finishedAt: new Date() }, { status: 'RUNNING' })
  await clearDoneRows({ importId })
}

// Last attempt failed: what was created stays, the rest is reported as not imported (and goes to the
// errors file). Only an import still queued or running is touched.
// One transaction: FAILED never stays with rows left READY and stale totals.
export async function failClientImport(importId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const moved = await tx.clientImport.updateMany({
      where: { id: importId, status: { in: ['QUEUED', 'RUNNING'] } },
      data: { status: 'FAILED', finishedAt: new Date() },
    })
    if (moved.count === 0) return
    await tx.clientImportRow.updateMany({ where: { importId, status: 'READY' }, data: { status: 'ERROR', problems: errorProblem(INTERRUPTED) } })
    await recount(importId, {}, undefined, tx)
    await clearDoneRows({ importId }, tx)
  })
}
