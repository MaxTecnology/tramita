import { createHash } from 'node:crypto'
import { Prisma, type TemplateImport } from '@prisma/client'
import type { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { toJson } from '@/lib/json'
import { logger } from '@/lib/logger'
import { AppError } from '@/errors/AppError'
import { CATALOG_TX, lockOrgCatalog, type AssertCache } from '@/lib/catalog-lock'
import { normalizeName } from '@/modules/municipalities/municipalities.service'
import { loadHolidaySet } from '@/modules/holidays/holidays.service'
import type { HolidaySet } from '@/lib/business-days'
import { assertDepartmentBelongsToOrg } from '@/modules/departments/departments.service'
import {
  assertDayOfPeriodValid, assertDeliveryObligations, assertDueRulesValid, insertTemplate,
} from '@/modules/recurring-templates/recurring-templates.service'
import { createTemplateSchema } from '@/modules/recurring-templates/recurring-templates.schema'
import { assertModelRules, insertOSModel } from '@/modules/os-models/os-models.service'
import { resolveActorName, type Actor } from '@/modules/tasks/tasks.service'
import { recordAudit, toAuditActor } from '@/modules/audit/audit.service'
import { createOSModelSchema } from '@/modules/os-models/os-models.schema'
import { RC, SHEETS, type SheetName } from './catalog-columns'
import { buildCatalogTemplate, obligationLabel, type CatalogObligationOption } from './catalog-template'
import { readCatalogWorkbook } from './read-catalog'
import { cityKeysOf, robotLabelKey, validateCatalog } from './validate-catalog'
import { nextOccurrences, type NextOccurrence } from './catalog-dates'
import { catalogPayloadSchema, catalogPreviewSchema, importResultSchema } from './template-imports.schema'
import type {
  CatalogContext, CatalogOSItem, CatalogPayload, CatalogPreview, CatalogRecurringItem, CatalogRowView, CatalogValidation, ImportCounts,
  ImportResult, SheetProblem, TemplateImportSummary, TemplateImportView,
} from './template-imports.types'

export type { CatalogPreview, TemplateImportSummary, TemplateImportView } from './template-imports.types'

export const PREVIEW_TTL_DAYS = 7
const PREVIEW_TTL_MS = PREVIEW_TTL_DAYS * 24 * 60 * 60 * 1000
const MAX_FILE_NAME = 200
const HISTORY_SIZE = 50
const NOT_FOUND = 'Importação não encontrada'
const INVALID_JSON = 'Importação com dados inválidos.'
const STALE_PAYLOAD = 'Esta prévia foi feita numa versão anterior do sistema. Envie a planilha de novo.'
const BUSY = 'O sistema está ocupado agora e nada foi gravado. Tente de novo em instantes.'
const NOT_DONE = 'Não foi possível concluir a importação e nada foi gravado. Tente de novo.'
const TOO_SLOW = 'A importação demorou mais que o permitido e nada foi gravado. Divida a planilha em arquivos menores e envie de novo.'
const BORN_LATE = 'A tarefa seria criada depois do próprio vencimento.'
const ALREADY_CONFIRMED = 'Esta importação já foi confirmada.'
const PREVIEW_EXPIRED = 'A prévia expirou. Envie a planilha de novo.'
const CHANGED = 'Algo mudou desde a prévia. Confira a prévia atualizada antes de importar.'
const NOT_READY = 'Esta prévia tem erros ou nada a importar. Corrija a planilha e envie de novo.'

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
    obligationsByLabel: new Map(obligations.map((o) => [robotLabelKey(o.label), o.id])),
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

// The first rule of the screen (schema and service checks) the recurring task breaks, null when none
async function recurringRuleError(
  db: Prisma.TransactionClient, organizationId: string, input: CatalogRecurringItem['input'], cache: AssertCache,
): Promise<string | null> {
  return ruleError(async () => {
    const parsed = createTemplateSchema.safeParse(input)
    if (!parsed.success) return firstIssue(parsed.error)
    const t = parsed.data
    assertDayOfPeriodValid(t.periodicity, t.dueDayOfPeriod, t.generationDayOfPeriod)
    await assertDueRulesValid(t.dueScope, t.onlyListedLocations, t.dueRules, t.periodicity, db)
    await assertDepartmentBelongsToOrg(t.departmentId, organizationId, db, cache)
    await assertDeliveryObligations(t.documentDeliveries, organizationId, db, cache)
    return null
  })
}

async function osRuleError(
  db: Prisma.TransactionClient, organizationId: string, input: CatalogOSItem['input'], cache: AssertCache,
): Promise<string | null> {
  return ruleError(async () => {
    const parsed = createOSModelSchema.safeParse(input)
    if (!parsed.success) return firstIssue(parsed.error)
    assertModelRules(parsed.data)
    await assertDepartmentBelongsToOrg(parsed.data.departmentId, organizationId, db, cache)
    await assertDeliveryObligations(parsed.data.documentDeliveries, organizationId, db, cache)
    return null
  })
}

const newCache = (): AssertCache => ({ departments: new Set(), obligations: new Set() })
// Screen messages that have a spreadsheet wording (and column): the person reads the sheet's terms
const RULE_IN_SHEET = new Map<string, { message: string; column: string | null }>([
  ['Departamento não encontrado', { message: 'Departamento não encontrado.', column: RC.department }],
  ['Obrigação não encontrada', { message: 'Tipo do robô não encontrado (aba Documentos): ele foi desativado ou excluído.', column: null }],
])

function ruleProblem(sheet: SheetName, rowNumber: number, message: string): SheetProblem {
  const inSheet = RULE_IN_SHEET.get(message)
  return { sheet, rowNumber, column: inSheet?.column ?? null, message: inSheet?.message ?? message, level: 'error' }
}

// The rules of the screen on each item the sheet would create: what the screen refuses, the preview
// shows as an error on that row, and the item leaves the payload
export async function checkServiceRules(
  db: Prisma.TransactionClient, organizationId: string, v: CatalogValidation,
): Promise<CatalogValidation> {
  const cache = newCache()
  const problems: SheetProblem[] = [...v.problems]
  const failed = new Set<string>()
  const fail = (sheet: SheetName, rowNumber: number, message: string) => {
    problems.push(ruleProblem(sheet, rowNumber, message))
    failed.add(`${sheet}:${rowNumber}`)
  }

  const recurring: CatalogRecurringItem[] = []
  for (const item of v.payload.recurring) {
    const message = await recurringRuleError(db, organizationId, item.input, cache)
    if (message === null) recurring.push(item)
    else fail(SHEETS.recurring, item.rowNumber, message)
  }
  const os: CatalogOSItem[] = []
  for (const item of v.payload.os) {
    const message = await osRuleError(db, organizationId, item.input, cache)
    if (message === null) os.push(item)
    else fail(SHEETS.os, item.rowNumber, message)
  }

  return {
    payload: { recurring, os },
    rows: v.rows.map((r) => (failed.has(`${r.sheet}:${r.rowNumber}`) ? { ...r, outcome: 'error' } : r)),
    problems,
  }
}

function countsOf(payload: CatalogPayload, rows: CatalogRowView[]): ImportCounts {
  return {
    recurringToCreate: payload.recurring.length,
    osToCreate: payload.os.length,
    skipped: rows.filter((r) => r.outcome === 'skip').length,
    errors: rows.filter((r) => r.outcome === 'error').length,
  }
}

const payloadJson = (payload: CatalogPayload) =>
  (payload.recurring.length + payload.os.length > 0 ? toJson(payload) : Prisma.DbNull)

// Read before any transaction: the confirmation must not hold a second pool connection for them
async function previewHolidays(organizationId: string): Promise<HolidaySet> {
  const year = new Date().getUTCFullYear()
  return loadHolidaySet(organizationId, [year, year + 1])
}

// Next dates of each recurring task, as "Gerar agora" would create them today
function nextDates(items: CatalogRecurringItem[], cityNames: Map<number, string>, holidays: HolidaySet) {
  const today = new Date()
  const next: Record<number, NextOccurrence[]> = {}
  const warnings: SheetProblem[] = []
  for (const item of items) {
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
  const { next, warnings } = nextDates(v.payload.recurring, cityNames, await previewHolidays(organizationId))
  const counts = countsOf(v.payload, v.rows)
  const preview: CatalogPreview = { rows: v.rows, problems: [...v.problems, ...warnings], next }

  const created = await prisma.templateImport.create({
    data: {
      organizationId,
      createdById: userId,
      fileName: fileName.slice(0, MAX_FILE_NAME),
      fileSha256: createHash('sha256').update(buffer).digest('hex'),
      payload: payloadJson(v.payload),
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

// What the screen shows for a preview stored by an older version (its Json no longer fits the schemas)
const STALE_PREVIEW: CatalogPreview = {
  rows: [], next: {}, problems: [{ sheet: null, rowNumber: null, column: null, message: STALE_PAYLOAD, level: 'error' }],
}

export async function getImport(id: string, organizationId: string): Promise<TemplateImportView> {
  const found = await prisma.templateImport.findFirst({ where: { id, organizationId }, include: PEOPLE })
  if (!found) throw new AppError(404, NOT_FOUND)
  const summary = summaryOf(found)
  const preview = catalogPreviewSchema.safeParse(found.preview)
  // Only a preview still to be confirmed carries a payload (purged after 7 days, cleared on import)
  const payloadOk = found.payload === null || catalogPayloadSchema.safeParse(found.payload).success
  const stale = !preview.success || !payloadOk
  if (stale) logger.warn({ importId: found.id }, 'template_import.stale_preview')
  return {
    ...summary,
    canConfirm: summary.status === 'PREVIEW' && !stale && found.errors === 0 && found.recurringToCreate + found.osToCreate > 0,
    preview: !preview.success ? STALE_PREVIEW
      : payloadOk ? preview.data
      : { ...preview.data, problems: [...STALE_PREVIEW.problems, ...preview.data.problems] },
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

// The stored "create" items checked again against the database of now: a name taken meanwhile is
// skipped (its places and documents go with it), a rule the screen now refuses is an error on the row
export async function revalidatePayload(
  db: Prisma.TransactionClient, organizationId: string, payload: CatalogPayload,
): Promise<{ payload: CatalogPayload; rows: CatalogRowView[]; problems: SheetProblem[] }> {
  const [templates, models] = await Promise.all([
    db.recurringTaskTemplate.findMany({ where: { organizationId }, select: { title: true } }),
    db.oSModel.findMany({ where: { organizationId }, select: { name: true } }),
  ])
  const taken = new Set([...templates.map((t) => t.title), ...models.map((m) => m.name)].map(normalizeName))
  const cache = newCache()
  const rows: CatalogRowView[] = []
  const problems: SheetProblem[] = []
  const kept: CatalogPayload = { recurring: [], os: [] }

  const check = async (sheet: SheetName, item: { rowNumber: number; name: string }, error: () => Promise<string | null>): Promise<boolean> => {
    if (taken.has(normalizeName(item.name))) {
      rows.push({ sheet, rowNumber: item.rowNumber, name: item.name, outcome: 'skip' })
      return false
    }
    const message = await error()
    if (message !== null) problems.push(ruleProblem(sheet, item.rowNumber, message))
    rows.push({ sheet, rowNumber: item.rowNumber, name: item.name, outcome: message === null ? 'create' : 'error' })
    return message === null
  }
  for (const item of payload.recurring) {
    if (await check(SHEETS.recurring, item, () => recurringRuleError(db, organizationId, item.input, cache))) kept.recurring.push(item)
  }
  for (const item of payload.os) {
    if (await check(SHEETS.os, item, () => osRuleError(db, organizationId, item.input, cache))) kept.os.push(item)
  }
  return { payload: kept, rows, problems }
}

const isParentSheet = (sheet: SheetName | null) => sheet === SHEETS.recurring || sheet === SHEETS.os
const rowKey = (r: { sheet: SheetName | null; rowNumber: number | null }) => `${r.sheet}:${r.rowNumber}`

// Changed = a task/OS that was to be created no longer is, or a new error. Dates and warnings change
// with the day and never block.
function previewChanged(stored: CatalogPreview, checked: { rows: CatalogRowView[]; problems: SheetProblem[] }): boolean {
  const before = stored.rows.filter((r) => isParentSheet(r.sheet) && r.outcome === 'create').map((r) => `${rowKey(r)}:create`).sort()
  const after = checked.rows.map((r) => `${rowKey(r)}:${r.outcome}`).sort()
  return before.join('|') !== after.join('|') || checked.problems.some((p) => p.level === 'error')
}

// The stored preview with the result of the revalidation: outcomes of the tasks/OS, places and
// documents of a skipped name ignored, the new errors added, next dates recomputed
async function updatedPreview(
  db: Prisma.TransactionClient, stored: CatalogPreview,
  checked: { payload: CatalogPayload; rows: CatalogRowView[]; problems: SheetProblem[] }, holidays: HolidaySet,
): Promise<CatalogPreview> {
  const outcomeOf = new Map(checked.rows.map((r) => [rowKey(r), r.outcome]))
  const skippedNames = new Set(checked.rows.filter((r) => r.outcome === 'skip').map((r) => normalizeName(r.name)))
  const rows = stored.rows.map((r): CatalogRowView => {
    if (isParentSheet(r.sheet)) return { ...r, outcome: outcomeOf.get(rowKey(r)) ?? r.outcome }
    return skippedNames.has(normalizeName(r.name)) ? { ...r, outcome: 'ignored' } : r
  })
  const ignored = new Set(rows.filter((r) => r.outcome === 'ignored' || r.outcome === 'skip').map(rowKey))
  const codes = [...new Set(checked.payload.recurring.flatMap((i) => (i.input.dueRules ?? []).flatMap((r) => (r.ibgeCityCode ? [r.ibgeCityCode] : []))))]
  const cities = codes.length > 0
    ? await db.municipality.findMany({ where: { ibgeCode: { in: codes } }, select: { ibgeCode: true, name: true, uf: true } })
    : []
  const { next, warnings } = nextDates(checked.payload.recurring, new Map(cities.map((c) => [c.ibgeCode, `${c.name}/${c.uf}`])), holidays)
  const kept = stored.problems.filter((p) => !(p.level === 'warning' && p.message === BORN_LATE) && !ignored.has(rowKey(p)))
  return { rows, problems: [...kept, ...checked.problems, ...warnings], next }
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

// A payload the current schemas reject was stored by an older version (the schemas changed since):
// the person sends the sheet again, nothing is half-read
function storedPayload(value: Prisma.JsonValue, importId: string): CatalogPayload {
  const parsed = catalogPayloadSchema.safeParse(value)
  if (parsed.success) return parsed.data
  logger.warn({ importId }, 'template_import.stale_payload')
  throw new AppError(409, STALE_PAYLOAD)
}

function storedPreview(value: Prisma.JsonValue, importId: string): CatalogPreview {
  const parsed = catalogPreviewSchema.safeParse(value)
  if (parsed.success) return parsed.data
  logger.warn({ importId }, 'template_import.stale_preview')
  throw new AppError(409, STALE_PAYLOAD)
}

// Prisma's P2028 covers a transaction that ran out of time (CATALOG_TX: "expired transaction"), one
// that could not start because the pool gave no connection in time ("Unable to start") and rarer
// engine failures. Only the first is about the size of the sheet. The texts are the engine's (Prisma
// 6.19): transaction-failure.test.ts runs both real cases, so an upgrade that changes them fails there.
export function transactionFailure(err: unknown): AppError | null {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2028') return null
  if (err.message.includes('Unable to start')) return new AppError(503, BUSY)
  if (err.message.includes('expired transaction')) return new AppError(422, TOO_SLOW)
  return new AppError(503, NOT_DONE)
}

// All or nothing, in one transaction that holds the import row and the office catalog lock: nothing
// else creates or renames a task/OS of the office between the revalidation and the writes. When the
// revalidation finds a change, the new preview is committed and the person is told to look again.
export async function confirmImport(id: string, organizationId: string, actor: Actor): Promise<TemplateImportView> {
  const actorName = await resolveActorName(actor.id, actor.type)
  const holidays = await previewHolidays(organizationId)
  const outcome = await prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM template_imports WHERE id = ${id} AND "organizationId" = ${organizationId} FOR UPDATE`
    if (locked.length === 0) throw new AppError(404, NOT_FOUND)
    const row = await tx.templateImport.findUniqueOrThrow({ where: { id } })
    if (row.status !== 'PREVIEW') throw new AppError(409, ALREADY_CONFIRMED)
    if (isExpired(row)) throw new AppError(409, PREVIEW_EXPIRED)
    if (row.errors > 0 || row.recurringToCreate + row.osToCreate === 0) throw new AppError(422, NOT_READY)
    await lockOrgCatalog(tx, organizationId)

    const payload = storedPayload(row.payload, id)
    const stored = storedPreview(row.preview, id)
    const checked = await revalidatePayload(tx, organizationId, payload)
    if (previewChanged(stored, checked)) {
      const preview = await updatedPreview(tx, stored, checked, holidays)
      await tx.templateImport.update({
        where: { id },
        data: { preview: toJson(preview), payload: payloadJson(checked.payload), ...countsOf(checked.payload, preview.rows) },
      })
      return { changed: true }
    }

    const cache = newCache()
    const result: ImportResult = { recurring: [], os: [] }
    for (const item of checked.payload.recurring) {
      const created = await insertTemplate(tx, organizationId, item.input, cache)
      result.recurring.push({ id: created.id, name: created.title })
    }
    for (const item of checked.payload.os) {
      const created = await insertOSModel(tx, organizationId, item.input, cache)
      result.os.push({ id: created.id, name: created.name })
    }
    await tx.templateImport.update({
      where: { id },
      data: { status: 'IMPORTED', confirmedById: actor.id, confirmedAt: new Date(), result: toJson(result), payload: Prisma.DbNull },
    })
    await recordAudit(tx, toAuditActor(actor, actorName), {
      action: 'template_import.confirmed',
      entityType: 'template_import',
      entityId: id,
      organizationId,
      clientId: null,
      summary: `Importou ${plural(result.recurring.length, 'tarefa recorrente', 'tarefas recorrentes')} e ${plural(result.os.length, 'modelo de OS', 'modelos de OS')}`,
      snapshot: { fileName: row.fileName, fileSha256: row.fileSha256, recurring: result.recurring.map((r) => r.name), os: result.os.map((o) => o.name) },
    })
    return { changed: false }
  }, CATALOG_TX).catch((err: unknown) => {
    const failure = transactionFailure(err)
    if (!failure) throw err
    logger.warn({ importId: id, organizationId, statusCode: failure.statusCode }, 'template_import.confirm_transaction_failed')
    throw failure
  })

  if (outcome.changed) throw new AppError(409, CHANGED)
  return getImport(id, organizationId)
}

// A preview not confirmed in time can no longer be: what it would create is dropped, the preview
// itself stays (it is what the history shows)
export async function purgeTemplateImports(now: Date = new Date()): Promise<{ payloads: number }> {
  const { count } = await prisma.templateImport.updateMany({
    where: { status: 'PREVIEW', createdAt: { lt: new Date(now.getTime() - PREVIEW_TTL_MS) }, payload: { not: Prisma.DbNull } },
    data: { payload: Prisma.DbNull },
  })
  return { payloads: count }
}
