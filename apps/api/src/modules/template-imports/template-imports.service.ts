import { createHash } from 'node:crypto'
import { Prisma, type TemplateImport } from '@prisma/client'
import type { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { toJson } from '@/lib/json'
import { logger } from '@/lib/logger'
import { AppError } from '@/errors/AppError'
import type { AssertCache } from '@/lib/catalog-lock'
import { normalizeName } from '@/modules/municipalities/municipalities.service'
import { loadHolidaySet } from '@/modules/holidays/holidays.service'
import { assertDepartmentBelongsToOrg } from '@/modules/departments/departments.service'
import {
  assertDayOfPeriodValid, assertDeliveryObligations, assertDueRulesValid,
} from '@/modules/recurring-templates/recurring-templates.service'
import { createTemplateSchema } from '@/modules/recurring-templates/recurring-templates.schema'
import { assertModelRules } from '@/modules/os-models/os-models.service'
import { createOSModelSchema } from '@/modules/os-models/os-models.schema'
import { SHEETS, type SheetName } from './catalog-columns'
import { buildCatalogTemplate, obligationLabel, type CatalogObligationOption } from './catalog-template'
import { readCatalogWorkbook } from './read-catalog'
import { cityKeysOf, validateCatalog } from './validate-catalog'
import { nextOccurrences, type NextOccurrence } from './catalog-dates'
import { catalogPreviewSchema, importResultSchema } from './template-imports.schema'
import type {
  CatalogContext, CatalogPreview, CatalogValidation, ImportCounts, SheetProblem, TemplateImportSummary, TemplateImportView,
} from './template-imports.types'

export type { CatalogPreview, TemplateImportSummary, TemplateImportView } from './template-imports.types'

export const PREVIEW_TTL_DAYS = 7
const PREVIEW_TTL_MS = PREVIEW_TTL_DAYS * 24 * 60 * 60 * 1000
const MAX_FILE_NAME = 200
const HISTORY_SIZE = 50
const NOT_FOUND = 'Importação não encontrada'
const INVALID_JSON = 'Importação com dados inválidos.'
const BORN_LATE = 'A tarefa seria criada depois do próprio vencimento.'

// Active robot types the office may use (global or its own), labelled as in the template list
async function loadObligations(db: Prisma.TransactionClient, organizationId: string): Promise<CatalogObligationOption[]> {
  const types = await db.obligationType.findMany({
    where: { isActive: true, OR: [{ organizationId: null }, { organizationId }] },
    select: { id: true, code: true, name: true, organizationId: true },
    orderBy: [{ code: 'asc' }, { name: 'asc' }],
  })
  const globalCodes = new Set(types.filter((t) => t.organizationId === null).map((t) => t.code))
  return types.map((t) => ({ id: t.id, label: obligationLabel(t, globalCodes) }))
}

export async function getCatalogTemplate(organizationId: string): Promise<Buffer> {
  const [departments, obligations] = await Promise.all([
    prisma.department.findMany({ where: { organizationId }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    loadObligations(prisma, organizationId),
  ])
  if (departments.length === 0) throw new AppError(409, 'Cadastre ao menos um departamento antes de importar.')
  return buildCatalogTemplate(organizationId, { departments, obligations })
}

// The context plus the display name of each city found ("Nome/UF", as the IBGE table spells it)
async function loadCatalogData(db: Prisma.TransactionClient, organizationId: string, cityKeys: { name: string; uf: string }[]) {
  const ufs = [...new Set(cityKeys.map((c) => c.uf))]
  const [departments, obligations, templates, models, cities] = await Promise.all([
    db.department.findMany({ where: { organizationId }, select: { id: true, name: true } }),
    loadObligations(db, organizationId),
    db.recurringTaskTemplate.findMany({ where: { organizationId }, select: { title: true } }),
    db.oSModel.findMany({ where: { organizationId }, select: { name: true } }),
    // One query for every city of the sheet, whatever their number
    ufs.length > 0
      ? db.municipality.findMany({ where: { uf: { in: ufs } }, select: { ibgeCode: true, name: true, uf: true } })
      : Promise.resolve([]),
  ])
  const ctx: CatalogContext = {
    organizationId,
    departmentsByName: new Map(departments.map((d) => [normalizeName(d.name), d.id])),
    obligationsByLabel: new Map(obligations.map((o) => [normalizeName(o.label), o.id])),
    existingNames: new Set([...templates.map((t) => t.title), ...models.map((m) => m.name)].map(normalizeName)),
    cities: new Map(cities.map((c) => [`${normalizeName(c.name)}/${c.uf}`, c.ibgeCode])),
  }
  const cityNames = new Map(cities.map((c) => [c.ibgeCode, `${c.name}/${c.uf}`]))
  return { ctx, cityNames }
}

export async function buildCatalogContext(
  db: Prisma.TransactionClient, organizationId: string, cityKeys: { name: string; uf: string }[],
): Promise<CatalogContext> {
  return (await loadCatalogData(db, organizationId, cityKeys)).ctx
}

// The first rule the screen would refuse the item with, as the screen says it (null when it passes)
async function ruleError(check: () => Promise<string | null>): Promise<string | null> {
  try {
    return await check()
  } catch (err) {
    if (err instanceof AppError) return err.message
    throw err
  }
}

const firstIssue = (error: z.ZodError) => error.issues[0]?.message ?? 'Dados inválidos.'

// The rules of the screen (schemas and service checks) on each item the sheet would create: what the
// screen refuses, the preview shows as an error on that row, and the item leaves the payload
export async function checkServiceRules(
  db: Prisma.TransactionClient, organizationId: string, v: CatalogValidation,
): Promise<CatalogValidation> {
  const cache: AssertCache = { departments: new Set(), obligations: new Set() }
  const problems: SheetProblem[] = [...v.problems]
  const failed = new Set<string>()
  const fail = (sheet: SheetName, rowNumber: number, message: string) => {
    problems.push({ sheet, rowNumber, column: null, message, level: 'error' })
    failed.add(`${sheet}:${rowNumber}`)
  }

  const recurring = []
  for (const item of v.payload.recurring) {
    const message = await ruleError(async () => {
      const parsed = createTemplateSchema.safeParse(item.input)
      if (!parsed.success) return firstIssue(parsed.error)
      const t = parsed.data
      assertDayOfPeriodValid(t.periodicity, t.dueDayOfPeriod, t.generationDayOfPeriod)
      await assertDueRulesValid(t.dueScope, t.onlyListedLocations, t.dueRules, t.periodicity, db)
      await assertDepartmentBelongsToOrg(t.departmentId, organizationId, db, cache)
      await assertDeliveryObligations(t.documentDeliveries, organizationId, db, cache)
      return null
    })
    if (message === null) recurring.push(item)
    else fail(SHEETS.recurring, item.rowNumber, message)
  }

  const os = []
  for (const item of v.payload.os) {
    const message = await ruleError(async () => {
      const parsed = createOSModelSchema.safeParse(item.input)
      if (!parsed.success) return firstIssue(parsed.error)
      assertModelRules(parsed.data)
      await assertDepartmentBelongsToOrg(parsed.data.departmentId, organizationId, db, cache)
      await assertDeliveryObligations(parsed.data.documentDeliveries, organizationId, db, cache)
      return null
    })
    if (message === null) os.push(item)
    else fail(SHEETS.os, item.rowNumber, message)
  }

  return {
    payload: { recurring, os },
    rows: v.rows.map((r) => (failed.has(`${r.sheet}:${r.rowNumber}`) ? { ...r, outcome: 'error' } : r)),
    problems,
  }
}

function countsOf(v: CatalogValidation): ImportCounts {
  return {
    recurringToCreate: v.payload.recurring.length,
    osToCreate: v.payload.os.length,
    skipped: v.rows.filter((r) => r.outcome === 'skip').length,
    errors: v.rows.filter((r) => r.outcome === 'error').length,
  }
}

// Next dates of each recurring task, as "Gerar agora" would create them today
async function nextDates(organizationId: string, v: CatalogValidation, cityNames: Map<number, string>) {
  const today = new Date()
  const holidays = await loadHolidaySet(organizationId, [today.getUTCFullYear(), today.getUTCFullYear() + 1])
  const next: Record<number, NextOccurrence[]> = {}
  const warnings: SheetProblem[] = []
  for (const item of v.payload.recurring) {
    const entries = nextOccurrences(item.input, today, holidays, cityNames)
    next[item.rowNumber] = entries
    if (entries.some((e) => !e.noTask && e.bornLate)) {
      warnings.push({ sheet: SHEETS.recurring, rowNumber: item.rowNumber, column: null, message: BORN_LATE, level: 'warning' })
    }
  }
  return { next, warnings }
}

export async function createPreview(organizationId: string, userId: string, fileName: string, buffer: Buffer): Promise<TemplateImportView> {
  const raw = await readCatalogWorkbook(buffer)
  const { ctx, cityNames } = await loadCatalogData(prisma, organizationId, cityKeysOf(raw))
  const v = await checkServiceRules(prisma, organizationId, validateCatalog(raw, ctx))
  const { next, warnings } = await nextDates(organizationId, v, cityNames)
  const counts = countsOf(v)
  const preview: CatalogPreview = { rows: v.rows, problems: [...v.problems, ...warnings], next }

  const created = await prisma.templateImport.create({
    data: {
      organizationId,
      createdById: userId,
      fileName: fileName.slice(0, MAX_FILE_NAME),
      fileSha256: createHash('sha256').update(buffer).digest('hex'),
      payload: counts.recurringToCreate + counts.osToCreate > 0 ? toJson(v.payload) : Prisma.DbNull,
      preview: toJson(preview),
      ...counts,
    },
  })
  return getImport(created.id, organizationId)
}

// Json read back from the table; a stored value that no longer fits is a server fault, never shown half-read
function readJson<T extends z.ZodTypeAny>(schema: T, value: Prisma.JsonValue, importId: string): z.infer<T> {
  const parsed = schema.safeParse(value)
  if (parsed.success) return parsed.data
  logger.error({ importId }, 'template_import.invalid_json')
  throw new AppError(500, INVALID_JSON)
}

type StoredImport = TemplateImport & { createdBy: { name: string } | null; confirmedBy: { name: string } | null }
const PEOPLE = { createdBy: { select: { name: true } }, confirmedBy: { select: { name: true } } } satisfies Prisma.TemplateImportInclude

function isExpired(i: Pick<TemplateImport, 'status' | 'createdAt'>, now = new Date()): boolean {
  return i.status === 'PREVIEW' && now.getTime() - i.createdAt.getTime() >= PREVIEW_TTL_MS
}

function summaryOf(i: StoredImport): TemplateImportSummary {
  return {
    id: i.id,
    fileName: i.fileName,
    status: isExpired(i) ? 'EXPIRED' : i.status,
    createdAt: i.createdAt.toISOString(),
    confirmedAt: i.confirmedAt?.toISOString() ?? null,
    createdBy: i.createdBy?.name ?? null,
    confirmedBy: i.confirmedBy?.name ?? null,
    counts: { recurringToCreate: i.recurringToCreate, osToCreate: i.osToCreate, skipped: i.skipped, errors: i.errors },
  }
}

export async function getImport(id: string, organizationId: string): Promise<TemplateImportView> {
  const found = await prisma.templateImport.findFirst({ where: { id, organizationId }, include: PEOPLE })
  if (!found) throw new AppError(404, NOT_FOUND)
  const summary = summaryOf(found)
  return {
    ...summary,
    canConfirm: summary.status === 'PREVIEW' && found.errors === 0 && found.recurringToCreate + found.osToCreate > 0,
    preview: readJson(catalogPreviewSchema, found.preview, found.id),
    result: found.result === null ? null : readJson(importResultSchema, found.result, found.id),
  }
}

export async function listImports(organizationId: string): Promise<TemplateImportSummary[]> {
  const imports = await prisma.templateImport.findMany({
    where: { organizationId },
    orderBy: { createdAt: 'desc' },
    take: HISTORY_SIZE,
    include: PEOPLE,
  })
  return imports.map(summaryOf)
}
