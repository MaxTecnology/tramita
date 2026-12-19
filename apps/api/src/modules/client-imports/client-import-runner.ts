import { z } from 'zod'
import type { Prisma } from '@prisma/client'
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

async function markRowError(rowId: string, message: string): Promise<void> {
  await prisma.clientImportRow.update({ where: { id: rowId }, data: { status: 'ERROR', problems: errorProblem(message) } })
}

async function recount(importId: string, extra: Prisma.ClientImportUpdateManyMutationInput = {}, onlyWhile?: Prisma.ClientImportWhereInput) {
  const groups = await prisma.clientImportRow.groupBy({ by: ['status'], where: { importId }, _count: { _all: true } })
  const count = (status: string) => groups.find((g) => g.status === status)?._count._all ?? 0
  await prisma.clientImport.updateMany({
    where: { id: importId, ...onlyWhile },
    data: { createdCount: count('CREATED'), errorRows: count('ERROR'), ...extra },
  })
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

type RowOutcome = 'DONE' | 'PLAN_FULL'

async function importRow(organizationId: string, row: { id: string; data: Prisma.JsonValue }): Promise<RowOutcome> {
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
      await tx.clientImportRow.update({ where: { id: row.id }, data: { status: 'CREATED', clientId } })
    })
    return 'DONE'
  } catch (err) {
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
    // Unexpected (database down, bug): BullMQ tries the job again; rows already CREATED are skipped
    throw err
  }
}

// Turns the READY rows of a confirmed import into clients, one transaction per row. Safe to run again:
// only rows still READY are touched.
export async function runClientImport({ importId, organizationId }: ClientImportJob): Promise<void> {
  const found = await prisma.clientImport.findFirst({ where: { id: importId, organizationId }, select: { status: true, startedAt: true } })
  if (!found) {
    logger.warn({ importId, organizationId }, 'client import job without a matching import')
    return
  }
  if (found.status !== 'QUEUED' && found.status !== 'RUNNING') return
  await prisma.clientImport.update({ where: { id: importId }, data: { status: 'RUNNING', startedAt: found.startedAt ?? new Date() } })

  const rows = await prisma.clientImportRow.findMany({
    where: { importId, status: 'READY' },
    orderBy: { rowNumber: 'asc' },
    select: { id: true, data: true },
  })
  for (const [index, row] of rows.entries()) {
    if (await importRow(organizationId, row) === 'PLAN_FULL') {
      await prisma.clientImportRow.updateMany({ where: { importId, status: 'READY' }, data: { status: 'ERROR', problems: errorProblem(PLAN_FULL) } })
      break
    }
    if ((index + 1) % RECOUNT_EVERY === 0) await recount(importId)
  }
  await recount(importId, { status: 'DONE', finishedAt: new Date() })
}

// Last attempt failed: what was created stays, the rest is reported as not imported
export async function failClientImport(importId: string): Promise<void> {
  await recount(importId, { status: 'FAILED', finishedAt: new Date() }, { status: { in: ['QUEUED', 'RUNNING'] } })
}
