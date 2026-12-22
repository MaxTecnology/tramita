import type { ClientImportStatus, Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { toJson } from '@/lib/json'
import { AppError } from '@/errors/AppError'
import { normalizeName } from '@/modules/municipalities/municipalities.service'
import { buildTemplate, departmentHeader, type TemplateDepartment } from './template'
import { readImportSheet } from './read-sheet'
import { assertHeaders, validateRows } from './validate-rows'
import { enqueueClientImport } from './client-import.queue'
import { buildErrorsWorkbook } from './errors-file'
import { logger } from '@/lib/logger'
import type { RowProblem, ValidationContext } from './client-imports.types'

const STAFF_IN_DEPARTMENT = ['ORG_MANAGER', 'ORG_MEMBER'] as const

// Who may answer for each department: active admins (anywhere) and active members of that department
// (same rule as the client form). Departments nobody can answer for are left out of the template.
export async function loadTemplateDepartments(organizationId: string): Promise<TemplateDepartment[]> {
  const [departments, admins] = await Promise.all([
    prisma.department.findMany({
      where: { organizationId },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        members: {
          where: { user: { organizationId, isActive: true, role: { in: [...STAFF_IN_DEPARTMENT] } } },
          select: { user: { select: { id: true, name: true, email: true } } },
        },
      },
    }),
    prisma.user.findMany({
      where: { organizationId, isActive: true, role: 'ORG_ADMIN' },
      select: { id: true, name: true, email: true },
    }),
  ])

  return departments
    .map((d) => {
      const byId = new Map([...admins, ...d.members.map((m) => m.user)].map((u) => [u.id, u]))
      const responsibles = [...byId.values()]
        .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
        .map((u) => ({ name: u.name, email: u.email }))
      return { id: d.id, name: d.name, responsibles }
    })
    .filter((d) => d.responsibles.length > 0)
}

export async function getTemplate(organizationId: string): Promise<Buffer> {
  const departments = await loadTemplateDepartments(organizationId)
  if (departments.length === 0) {
    throw new AppError(409, 'Cadastre ao menos um departamento com alguém da equipe antes de baixar o modelo (Configurações › Departamentos e Usuários).')
  }
  return buildTemplate(organizationId, departments)
}

// Everything validateRows needs about the office, read once per upload. Every department is listed
// (a column of a deleted department must be told apart from an unknown responsible).
export async function buildValidationContext(organizationId: string, ufs: string[]): Promise<ValidationContext> {
  const [departments, admins, cities, clients, portalUsers, staff] = await Promise.all([
    prisma.department.findMany({
      where: { organizationId },
      select: {
        id: true,
        name: true,
        members: {
          where: { user: { organizationId, isActive: true, role: { in: [...STAFF_IN_DEPARTMENT] } } },
          select: { user: { select: { id: true, email: true } } },
        },
      },
    }),
    prisma.user.findMany({ where: { organizationId, isActive: true, role: 'ORG_ADMIN' }, select: { id: true, email: true } }),
    prisma.municipality.findMany({ where: { uf: { in: ufs } }, select: { ibgeCode: true, name: true, uf: true } }),
    prisma.client.findMany({ where: { organizationId, isActive: true }, select: { codigo: true, cnpj: true, cpf: true } }),
    prisma.clientUser.findMany({ where: { organizationId }, select: { id: true, name: true, email: true, isActive: true } }),
    prisma.user.findMany({ where: { organizationId }, select: { email: true } }),
  ])

  const municipalities = new Map<string, { ibgeCode: number; name: string; key: string }[]>()
  for (const c of cities) {
    municipalities.set(c.uf, [...(municipalities.get(c.uf) ?? []), { ibgeCode: c.ibgeCode, name: c.name, key: normalizeName(c.name) }])
  }

  return {
    organizationId,
    departments: departments.map((d) => ({
      id: d.id,
      name: d.name,
      responsibles: new Map([...admins, ...d.members.map((m) => m.user)].map((u) => [u.email.toLowerCase(), u.id])),
    })),
    municipalities,
    activeClientKeys: {
      codigos: new Set(clients.map((c) => c.codigo.trim())),
      cnpjs: new Set(clients.flatMap((c) => (c.cnpj ? [c.cnpj] : []))),
      cpfs: new Set(clients.flatMap((c) => (c.cpf ? [c.cpf] : []))),
    },
    portalUsers: new Map(portalUsers.map((u) => [u.email.toLowerCase(), { id: u.id, name: u.name, isActive: u.isActive }])),
    staffEmails: new Set(staff.map((u) => u.email.toLowerCase())),
  }
}

export interface ImportTotals { total: number; ready: number; skipped: number; error: number; created: number }

export interface ImportView {
  id: string
  fileName: string
  status: ClientImportStatus
  createdAt: string
  startedAt: string | null
  finishedAt: string | null
  totals: ImportTotals
  freeSlots: number
  canConfirm: boolean
  blockReason: string | null
  problems: (RowProblem & { rowNumber: number })[]
}

export interface ImportSummary {
  id: string
  fileName: string
  status: ClientImportStatus
  createdAt: string
  createdByName: string | null
  totals: ImportTotals
}

export const PREVIEW_TTL_MS = 24 * 60 * 60 * 1000
const PREVIEW_EXPIRED = 'Prévia vencida: envie a planilha de novo.'
const NOT_CONFIRMABLE = 'Esta importação já foi confirmada ou a prévia venceu.'
const MAX_FILE_NAME = 200
const HISTORY_SIZE = 50

type ImportCounts = { totalRows: number; readyRows: number; skippedRows: number; errorRows: number; createdCount: number }

function totalsOf(i: ImportCounts): ImportTotals {
  return { total: i.totalRows, ready: i.readyRows, skipped: i.skippedRows, error: i.errorRows, created: i.createdCount }
}

export async function freeClientSlots(organizationId: string): Promise<number> {
  const org = await prisma.organization.findUniqueOrThrow({
    where: { id: organizationId },
    select: { plan: { select: { maxClients: true } }, _count: { select: { clients: { where: { isActive: true } } } } },
  })
  return Math.max(0, org.plan.maxClients - org._count.clients)
}

// Why the preview cannot be confirmed now (null when it can, or when it is no longer a preview)
export function confirmBlockReason(
  i: { status: ClientImportStatus; createdAt: Date; readyRows: number },
  freeSlots: number,
  now = new Date(),
): string | null {
  if (i.status !== 'PREVIEW') return null
  if (now.getTime() - i.createdAt.getTime() >= PREVIEW_TTL_MS) return PREVIEW_EXPIRED
  if (i.readyRows === 0) return 'Nenhuma linha pronta para importar.'
  if (i.readyRows > freeSlots) {
    return `O plano permite mais ${freeSlots} clientes; a planilha tem ${i.readyRows} prontos. Nada será importado.`
  }
  return null
}

function isRowProblem(value: unknown): value is RowProblem {
  if (typeof value !== 'object' || value === null) return false
  const message: unknown = Reflect.get(value, 'message')
  const level: unknown = Reflect.get(value, 'level')
  const column: unknown = Reflect.get(value, 'column')
  return typeof message === 'string' && (level === 'error' || level === 'warning') && (column === null || typeof column === 'string')
}

export function storedProblems(value: Prisma.JsonValue): RowProblem[] {
  return Array.isArray(value) ? value.flatMap((p) => (isRowProblem(p) ? [p] : [])) : []
}

export async function getImport(id: string, organizationId: string): Promise<ImportView> {
  const found = await prisma.clientImport.findFirst({ where: { id, organizationId } })
  if (!found) throw new AppError(404, 'Importação não encontrada')
  // The screen polls every 2 s while the import runs and shows only the totals then: the rows (up to
  // 2,000, with their problems) are read for the preview and the result only
  const running = found.status === 'QUEUED' || found.status === 'RUNNING'
  const rows = running ? [] : await prisma.clientImportRow.findMany({
    where: { importId: found.id },
    select: { rowNumber: true, problems: true },
    orderBy: { rowNumber: 'asc' },
  })
  const freeSlots = await freeClientSlots(organizationId)
  const blockReason = confirmBlockReason(found, freeSlots)
  return {
    id: found.id,
    fileName: found.fileName,
    status: found.status,
    createdAt: found.createdAt.toISOString(),
    startedAt: found.startedAt?.toISOString() ?? null,
    finishedAt: found.finishedAt?.toISOString() ?? null,
    totals: totalsOf(found),
    freeSlots,
    canConfirm: found.status === 'PREVIEW' && blockReason === null,
    blockReason,
    problems: rows.flatMap((r) => storedProblems(r.problems).map((p) => ({ rowNumber: r.rowNumber, ...p }))),
  }
}

export async function createPreview(organizationId: string, userId: string, fileName: string, buffer: Buffer): Promise<ImportView> {
  const sheet = await readImportSheet(buffer)
  assertHeaders(sheet, organizationId)
  const ufs = [...new Set(sheet.rows.map((r) => (r.cells['UF'] ?? '').trim().toUpperCase()).filter(Boolean))]
  const rows = validateRows(sheet, await buildValidationContext(organizationId, ufs))
  const count = (status: string) => rows.filter((r) => r.status === status).length

  const created = await prisma.$transaction(async (tx) => {
    const clientImport = await tx.clientImport.create({
      data: {
        organizationId,
        createdById: userId,
        fileName: fileName.slice(0, MAX_FILE_NAME),
        totalRows: rows.length,
        readyRows: count('READY'),
        skippedRows: count('SKIPPED'),
        errorRows: count('ERROR'),
        headers: sheet.headers,
      },
    })
    await tx.clientImportRow.createMany({
      data: rows.map((r) => ({
        importId: clientImport.id,
        rowNumber: r.rowNumber,
        status: r.status,
        data: r.data === null ? undefined : toJson(r.data),
        original: r.original,
        problems: r.problems.map((p) => ({ column: p.column, message: p.message, level: p.level })),
      })),
    })
    return clientImport
  })
  return getImport(created.id, organizationId)
}

export async function listImports(organizationId: string): Promise<ImportSummary[]> {
  const imports = await prisma.clientImport.findMany({
    where: { organizationId },
    orderBy: { createdAt: 'desc' },
    take: HISTORY_SIZE,
    include: { createdBy: { select: { name: true } } },
  })
  return imports.map((i) => ({
    id: i.id,
    fileName: i.fileName,
    status: i.status,
    createdAt: i.createdAt.toISOString(),
    createdByName: i.createdBy?.name ?? null,
    totals: totalsOf(i),
  }))
}

// Puts the preview in the queue once. Slots are checked again (clients may have been registered since
// the upload); the guarded update makes a double click or two tabs confirm only once.
export async function confirmImport(id: string, organizationId: string): Promise<ImportView> {
  const found = await prisma.clientImport.findFirst({ where: { id, organizationId }, select: { status: true, createdAt: true, readyRows: true } })
  if (!found) throw new AppError(404, 'Importação não encontrada')
  if (found.status !== 'PREVIEW') throw new AppError(409, NOT_CONFIRMABLE)
  const reason = confirmBlockReason(found, await freeClientSlots(organizationId))
  if (reason === PREVIEW_EXPIRED) throw new AppError(409, NOT_CONFIRMABLE)
  if (reason) throw new AppError(422, reason)

  const { count } = await prisma.clientImport.updateMany({
    where: { id, organizationId, status: 'PREVIEW', createdAt: { gt: new Date(Date.now() - PREVIEW_TTL_MS) } },
    data: { status: 'QUEUED' },
  })
  if (count === 0) throw new AppError(409, NOT_CONFIRMABLE)

  try {
    await enqueueClientImport({ importId: id, organizationId })
  } catch (err) {
    // Without a job the import would sit QUEUED forever: give the preview back so it can be confirmed again
    await prisma.clientImport.updateMany({ where: { id, status: 'QUEUED' }, data: { status: 'PREVIEW' } })
    logger.error({ importId: id, error: err instanceof Error ? err.name : 'unknown' }, 'client import could not be queued')
    throw new AppError(503, 'Não foi possível pôr a importação na fila agora. Tente confirmar de novo em instantes.')
  }
  return getImport(id, organizationId)
}

function storedHeaders(value: Prisma.JsonValue): string[] {
  return Array.isArray(value) ? value.flatMap((h) => (typeof h === 'string' ? [h] : [])) : []
}

function storedOriginal(value: Prisma.JsonValue): Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  return Object.fromEntries(Object.entries(value).flatMap(([k, v]) => (typeof v === 'string' ? [[k, v]] : [])))
}

// The rows not imported (preview or finished import), with the sheet's own headers, to fix and send again
export async function getErrorsFile(id: string, organizationId: string): Promise<Buffer> {
  const found = await prisma.clientImport.findFirst({
    where: { id, organizationId },
    select: {
      headers: true,
      rows: { where: { status: 'ERROR' }, orderBy: { rowNumber: 'asc' }, select: { original: true, problems: true } },
    },
  })
  if (!found) throw new AppError(404, 'Importação não encontrada')
  if (found.rows.length === 0) throw new AppError(404, 'Não há linhas com erro nesta importação')
  const headers = storedHeaders(found.headers)
  // The file goes back through the upload: the department columns are matched to today's departments
  const departments = await prisma.department.findMany({ where: { organizationId }, select: { id: true, name: true } })
  const departmentColumns = departments
    .map((d) => ({ header: departmentHeader(d.name), departmentId: d.id }))
    .filter((c) => headers.includes(c.header))
  return buildErrorsWorkbook(
    headers,
    found.rows.map((r) => ({
      original: storedOriginal(r.original),
      messages: storedProblems(r.problems).filter((p) => p.level === 'error').map((p) => p.message),
    })),
    { organizationId, departmentColumns },
  )
}
