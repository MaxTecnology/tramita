import type { BusinessDayRoll, Priority } from '@prisma/client'
import { AppError } from '@/errors/AppError'
import { isUf, type UF } from '@/lib/uf'
import { normalizeName } from '@/modules/municipalities/municipalities.service'
import type { NewTemplate } from '@/modules/recurring-templates/recurring-templates.service'
import type { CreateOSModelBody } from '@/modules/os-models/os-models.schema'
import type { RawRow } from '@/modules/client-imports/client-imports.types'
import {
  COLUMNS_BY_SHEET, COMPETENCE_OFFSETS, DATA_SHEETS, DC, DOCUMENT_KINDS, EXTRA_LEADS, LC, LEGACY_GENERATION_OFFSETS, LEGACY_RC, LEGACY_TEMPLATE_VERSION, MAX_CELL_LENGTH, MONTHS, NO, OC,
  PERIODICITIES, PRIORITIES, QUARTER_GROUPS, RC, ROLLS, SHEETS, TEMPLATE_VERSION, WEEKDAYS, YES, type DocumentKind, type Periodicity,
  type SheetName,
} from './catalog-columns'
import type {
  CatalogContext, CatalogOSItem, CatalogRecurringItem, CatalogRowView, CatalogValidation, RawCatalog, RowOutcome, SheetProblem,
} from './template-imports.types'

// Pure: the workbook as read + what the database says → what will be created, and every problem with
// sheet, row and column. The service runs the same Zod schemas and service assertions afterwards.


// Key of a robot type label ("DAS – Nome"): typed with a plain hyphen, another dash or other spacing
// around it, it is the same label
export function robotLabelKey(label: string): string {
  return normalizeName(label.replace(/[\u2010-\u2015\u2212]/g, '-')).replace(/\s*-\s*/g, '-')
}

const NOT_THIS_OFFICE = 'Esta planilha é de outro escritório. Baixe o modelo de novo.'
const MAX_DUE_RULES = 5600

const MSG = {
  required: 'Preencha esta coluna.',
  formula: 'Digite o valor (fórmulas não são aceitas).',
  tooLong: `Texto acima de ${MAX_CELL_LENGTH} caracteres.`,
  yesNo: 'Use Sim ou Não.',
  department: 'Departamento não encontrado.',
  periodicity: 'Escolha Semanal, Mensal, Trimestral ou Anual.',
  day: 'Use um número de 1 a 31.',
  weekday: 'Use Segunda a Domingo (ou 1 a 7).',
  roll: 'Escolha Manter, Antecipar ou Adiar.',
  competence: 'Escolha Mesmo mês, Mês anterior, 2 meses antes ou 3 meses antes.',
  generation: 'Escolha mesmo mês do vencimento, mês anterior ao vencimento, 2 ou 3 meses antes do vencimento.',
  extraLead: 'Escolha Não ou de 1 mês a 6 meses.',
  legacyDay: 'Esta planilha é do modelo anterior: o dia de criar a tarefa foi ignorado. Agora ele é um só para o escritório, em Tarefas recorrentes.',
  priority: 'Escolha Baixa, Média, Alta ou Urgente.',
  targetDays: 'Use um número inteiro de dias (negativo = antes do vencimento).',
  quarterMissing: 'Escolha os meses (obrigatório no trimestral).',
  quarter: 'Escolha um grupo de meses da lista.',
  monthMissing: 'Escolha o mês (obrigatório no anual).',
  month: 'Escolha um mês da lista.',
  deadline: 'Use um número de dias úteis de 1 a 365.',
  osNameTooLong: 'Nome com mais de 120 caracteres.',
  placeOneOf: 'Preencha a UF ou a Cidade (só uma das duas).',
  uf: 'Use a sigla do estado, como SP.',
  cityFormat: 'Use Nome/UF, como Campinas/SP.',
  repeatedPlace: 'Local repetido para a mesma tarefa.',
  mixedScope: 'Use só estados ou só cidades para a mesma tarefa.',
  tooManyPlaces: 'Mais de 5.600 locais para a mesma tarefa.',
  localOnlyRecurring: 'Vencimento local vale só para tarefas recorrentes.',
  noRecurring: 'Não há tarefa recorrente com esse nome na planilha.',
  noOwner: 'Não há tarefa nem OS com esse nome na planilha.',
  kind: 'Escolha Pedido ao cliente ou Entregue.',
  robot: 'Tipo do robô não encontrado.',
  optionalMissing: 'A coluna não está na aba: vale o valor entre parênteses para todas as linhas.',
  unknownColumn: 'Esta coluna não faz parte do modelo e foi ignorada.',
  requestExtras: 'Pedido ao cliente não tem guia de pagamento nem tipo do robô.',
} as const

const key = (value: string) => normalizeName(value)
const compactKey = (value: string) => normalizeName(value).replace(/\s/g, '')

function lookup<T>(options: Record<string, T>, value: string, toKey: (v: string) => string = key): T | undefined {
  const wanted = toKey(value)
  const hit = Object.entries(options).find(([label]) => toKey(label) === wanted)
  return hit?.[1]
}

const YES_NO_OPTIONS: Record<string, boolean> = { [YES]: true, [NO]: false }
const WEEKDAY_OPTIONS: Record<string, number> = Object.fromEntries(WEEKDAYS.map((d, i) => [d, i + 1]))
const MONTH_OPTIONS: Record<string, number> = Object.fromEntries(MONTHS.map((m, i) => [m, i + 1]))
const QUARTER_OPTIONS: Record<string, number> = Object.fromEntries(QUARTER_GROUPS.map((g, i) => [g, i + 1]))

function integer(value: string): number | null {
  return /^-?\d+$/.test(value) ? Number(value) : null
}

// One row of one sheet: reads cells as text and collects that row's problems
class RowReader {
  readonly problems: SheetProblem[] = []
  private readonly flagged = new Set<string>()

  constructor(readonly sheet: SheetName, private readonly row: RawRow) {}

  get rowNumber(): number {
    return this.row.rowNumber
  }

  get failed(): boolean {
    return this.problems.some((p) => p.level === 'error')
  }

  error(column: string | null, message: string): void {
    if (column) this.flagged.add(column)
    this.problems.push({ sheet: this.sheet, rowNumber: this.row.rowNumber, column, message, level: 'error' })
  }

  text(column: string): string | undefined {
    if (this.flagged.has(column)) return undefined
    if (this.row.invalidColumns.includes(column)) {
      this.error(column, MSG.formula)
      return undefined
    }
    const value = this.row.cells[column]?.trim()
    if (!value) return undefined
    if (value.length > MAX_CELL_LENGTH) {
      this.error(column, MSG.tooLong)
      return undefined
    }
    return value
  }

  required(column: string): string | undefined {
    const value = this.text(column)
    if (value === undefined && !this.flagged.has(column)) this.error(column, MSG.required)
    return value
  }

  choice<T>(column: string, options: Record<string, T>, fallback: T, message: string, toKey?: (v: string) => string): T {
    const value = this.text(column)
    if (value === undefined) return fallback
    const found = lookup(options, value, toKey)
    if (found === undefined) {
      this.error(column, message)
      return fallback
    }
    return found
  }

  requiredChoice<T>(column: string, options: Record<string, T>, message: string): T | undefined {
    const value = this.required(column)
    if (value === undefined) return undefined
    const found = lookup(options, value)
    if (found === undefined) this.error(column, message)
    return found
  }

  yesNo(column: string, fallback: boolean): boolean {
    return this.choice(column, YES_NO_OPTIONS, fallback, MSG.yesNo)
  }

  int(column: string, fallback: number, range: [number, number], message: string): number {
    const value = this.text(column)
    if (value === undefined) return fallback
    const n = integer(value)
    if (n === null || n < range[0] || n > range[1]) {
      this.error(column, message)
      return fallback
    }
    return n
  }

  // Due day: 1–31, or for weekly Segunda…Domingo / 1–7
  dueDay(column: string, periodicity: Periodicity | undefined): number | undefined {
    const value = this.required(column)
    if (value === undefined) return undefined
    if (periodicity === 'WEEKLY') {
      const n = lookup(WEEKDAY_OPTIONS, value) ?? integer(value)
      if (n === null || n < 1 || n > 7) {
        this.error(column, MSG.weekday)
        return undefined
      }
      return n
    }
    const n = integer(value)
    if (n === null || n < 1 || n > 31) {
      this.error(column, MSG.day)
      return undefined
    }
    return n
  }
}

const isLegacy = (raw: RawCatalog) => raw.meta?.version === LEGACY_TEMPLATE_VERSION

function assertShape(raw: RawCatalog, organizationId: string): void {
  if (!raw.meta || raw.meta.organizationId !== organizationId) throw new AppError(422, NOT_THIS_OFFICE)
  if (raw.meta.version !== TEMPLATE_VERSION && !isLegacy(raw)) throw new AppError(422, 'Modelo desatualizado. Baixe o modelo de novo.')
  for (const name of DATA_SHEETS) {
    const sheet = raw.sheets[name]
    if (!sheet) throw new AppError(422, `A planilha não segue o modelo: falta a aba "${name}".`)
    const present = new Set(sheet.headers)
    const missing = COLUMNS_BY_SHEET[name].find((c) => c.endsWith('*') && !present.has(c))
    if (missing) throw new AppError(422, `A aba "${name}" não tem a coluna "${missing}".`)
  }
}

// A missing optional column means its default for every row, and a column the template does not have
// is never read: both are warned, so a renamed column does not silently fall back to the default
function columnWarnings(raw: RawCatalog): SheetProblem[] {
  return DATA_SHEETS.flatMap((name) => {
    const headers = (raw.sheets[name]?.headers ?? []).map((h) => h.trim()).filter((h) => h !== '')
    const present = new Set(headers)
    const legacy: string[] = isLegacy(raw) && name === SHEETS.recurring ? Object.values(LEGACY_RC) : []
    const known = new Set([...COLUMNS_BY_SHEET[name], ...legacy])
    const warn = (column: string, message: string): SheetProblem => ({ sheet: name, rowNumber: null, column, level: 'warning', message })
    return [
      ...(present.has(LEGACY_RC.generationDay) && legacy.length > 0 ? [warn(LEGACY_RC.generationDay, MSG.legacyDay)] : []),
      ...COLUMNS_BY_SHEET[name].filter((c) => !c.endsWith('*') && !present.has(c) && !(legacy.length > 0 && c === RC.extraLead)).map((c) => warn(c, MSG.optionalMissing)),
      ...headers.filter((h) => !known.has(h)).map((h) => warn(h, MSG.unknownColumn)),
    ]
  })
}

type Place = { kind: 'uf'; uf: UF } | { kind: 'city'; ibgeCityCode: number }

interface Parent {
  sheet: 'Recorrentes' | 'OS'
  reader: RowReader
  name: string
  key: string | null
  outcome: RowOutcome
  periodicity?: Periodicity
  rules: { place: Place; dueDayOfPeriod: number; dueBusinessDayRoll: BusinessDayRoll }[]
  // Vencimento local rows that point to it (counted even when a row has a problem) and the places seen
  localRows: number
  places: Set<string>
  requests: { name: string }[]
  deliveries: { name: string; requiresPayment: boolean; obligationTypeId: string | null }[]
  build: () => NewTemplate | CreateOSModelBody | null
}

function parseRecurring(row: RawRow, ctx: CatalogContext, legacy: boolean): Parent {
  const r = new RowReader(SHEETS.recurring, row)
  const name = r.required(RC.name)
  const departmentName = r.required(RC.department)
  const departmentId = departmentName === undefined ? undefined : ctx.departmentsByName.get(key(departmentName))
  if (departmentName !== undefined && !departmentId) r.error(RC.department, MSG.department)
  const periodicity = r.requiredChoice(RC.periodicity, PERIODICITIES, MSG.periodicity)
  const dueDayOfPeriod = r.dueDay(RC.dueDay, periodicity)

  let dueMonthAnchor = 1
  if (periodicity === 'QUARTERLY' || periodicity === 'ANNUAL') {
    const value = r.text(RC.months)
    const quarterly = periodicity === 'QUARTERLY'
    if (value === undefined) {
      if (!r.problems.some((p) => p.column === RC.months)) r.error(RC.months, quarterly ? MSG.quarterMissing : MSG.monthMissing)
    } else {
      const found = quarterly ? lookup(QUARTER_OPTIONS, value, compactKey) : lookup(MONTH_OPTIONS, value)
      if (found === undefined) r.error(RC.months, quarterly ? MSG.quarter : MSG.month)
      else dueMonthAnchor = found
    }
  }
  const dueBusinessDayRoll = r.choice(RC.dueRoll, ROLLS, 'NONE', MSG.roll)
  const competenceMonthOffset = r.choice(RC.competence, COMPETENCE_OFFSETS, 1, MSG.competence)
  // First template: "2 meses antes do vencimento" is one month more than the office rule. It ignored it for weekly
  const legacyOffset = legacy && periodicity !== 'WEEKLY' ? r.choice(LEGACY_RC.generationOffset, LEGACY_GENERATION_OFFSETS, 1, MSG.generation) : 1
  const extraLeadMonths = legacy ? Math.max(legacyOffset - 1, 0) : r.choice(RC.extraLead, EXTRA_LEADS, 0, MSG.extraLead)
  const targetOffsetDays = r.int(RC.targetDays, 0, [-366, 366], MSG.targetDays)
  const targetBusinessDayRoll = r.choice(RC.targetRoll, ROLLS, 'NONE', MSG.roll)
  const priority: Priority = r.choice(RC.priority, PRIORITIES, 'MEDIUM', MSG.priority)
  const description = r.text(RC.description)
  const visibleToClient = r.yesNo(RC.visibleToClient, true)
  const autoCompleteOnAllActivitiesDone = r.yesNo(RC.autoComplete, false)
  const notifyViaWhatsapp = r.yesNo(RC.whatsapp, true)
  const notifyViaEmail = r.yesNo(RC.email, false)
  const onlyListedLocations = r.yesNo(RC.onlyListed, false)

  const parent: Parent = {
    sheet: SHEETS.recurring, reader: r, name: name ?? '', key: name ? key(name) : null, outcome: 'create', periodicity,
    rules: [], localRows: 0, places: new Set(), requests: [], deliveries: [],
    build: () => {
      if (!name || !departmentId || !periodicity || dueDayOfPeriod === undefined) return null
      const scope = parent.rules[0]?.place.kind
      return {
        departmentId, title: name, description, periodicity, priority, dueDayOfPeriod, dueBusinessDayRoll, dueMonthAnchor,
        competenceMonthOffset, targetOffsetDays, targetBusinessDayRoll, extraLeadMonths,
        autoCompleteOnAllActivitiesDone, notifyViaWhatsapp, notifyViaEmail, visibleToClient, isActive: true,
        documentRequests: parent.requests, documentDeliveries: parent.deliveries,
        dueScope: scope === 'uf' ? 'STATE' : scope === 'city' ? 'CITY' : 'FEDERAL',
        onlyListedLocations,
        dueRules: parent.rules.map((rule) => ({
          ...(rule.place.kind === 'uf' ? { uf: rule.place.uf } : { ibgeCityCode: rule.place.ibgeCityCode }),
          dueDayOfPeriod: rule.dueDayOfPeriod, dueBusinessDayRoll: rule.dueBusinessDayRoll,
        })),
      } satisfies NewTemplate
    },
  }
  return parent
}

function parseOS(row: RawRow, ctx: CatalogContext): Parent {
  const r = new RowReader(SHEETS.os, row)
  const name = r.required(OC.name)
  if (name !== undefined && name.length > 120) r.error(OC.name, MSG.osNameTooLong)
  const departmentName = r.required(OC.department)
  const departmentId = departmentName === undefined ? undefined : ctx.departmentsByName.get(key(departmentName))
  if (departmentName !== undefined && !departmentId) r.error(OC.department, MSG.department)
  const priority: Priority = r.choice(OC.priority, PRIORITIES, 'MEDIUM', MSG.priority)
  const deadlineText = r.text(OC.deadline)
  let deadlineBusinessDays: number | null = null
  if (deadlineText !== undefined) {
    const n = integer(deadlineText)
    if (n === null || n < 1 || n > 365) r.error(OC.deadline, MSG.deadline)
    else deadlineBusinessDays = n
  }
  const requiresCompetence = r.yesNo(OC.requiresCompetence, false)
  const usableStandalone = r.yesNo(OC.standalone, true)
  const usableInProcess = r.yesNo(OC.inProcess, false)
  const visibleToClient = r.yesNo(OC.visibleToClient, true)
  const autoCompleteOnAllDelivered = r.yesNo(OC.autoComplete, false)
  const description = r.text(OC.description) ?? null

  const parent: Parent = {
    sheet: SHEETS.os, reader: r, name: name ?? '', key: name ? key(name) : null, outcome: 'create',
    rules: [], localRows: 0, places: new Set(), requests: [], deliveries: [],
    build: () => {
      if (!name || !departmentId) return null
      return {
        name, description, departmentId, priority, visibleToClient, requiresCompetence, deadlineBusinessDays,
        autoCompleteOnAllDelivered, usableStandalone, usableInProcess, isActive: true,
        documentRequests: parent.requests, documentDeliveries: parent.deliveries,
      } satisfies CreateOSModelBody
    },
  }
  return parent
}

function parseCity(value: string): { name: string; uf: string } | null {
  const at = value.lastIndexOf('/')
  if (at < 0) return null
  const name = value.slice(0, at).trim()
  const uf = value.slice(at + 1).trim().toUpperCase()
  return name && isUf(uf) ? { name, uf } : null
}

// Every "Nome/UF" typed in Vencimento local, once each, for the service to look up in one query
export function cityKeysOf(raw: RawCatalog): { name: string; uf: string }[] {
  const seen = new Map<string, { name: string; uf: string }>()
  for (const row of raw.sheets['Vencimento local']?.rows ?? []) {
    const city = parseCity(row.cells[LC.city] ?? '')
    if (city && !seen.has(`${key(city.name)}/${city.uf}`)) seen.set(`${key(city.name)}/${city.uf}`, city)
  }
  return [...seen.values()]
}

interface Dependent { reader: RowReader; name: string; outcome: RowOutcome }

export function validateCatalog(raw: RawCatalog, ctx: CatalogContext): CatalogValidation {
  assertShape(raw, ctx.organizationId)
  const recurring = (raw.sheets.Recorrentes?.rows ?? []).map((row) => parseRecurring(row, ctx, isLegacy(raw)))
  const osModels = (raw.sheets.OS?.rows ?? []).map((row) => parseOS(row, ctx))
  const parents = [...recurring, ...osModels]

  // Names: unique across Recorrentes and OS together; a name already in the office is skipped
  const byKey = new Map<string, Parent[]>()
  for (const p of parents) if (p.key) byKey.set(p.key, [...(byKey.get(p.key) ?? []), p])
  for (const p of parents) {
    const same = p.key ? (byKey.get(p.key) ?? []) : []
    if (same.length > 1) {
      const where = same.filter((o) => o !== p).map((o) => (o.sheet === p.sheet ? `na linha ${o.reader.rowNumber}` : `na aba ${o.sheet}`))
      p.reader.error(p.sheet === SHEETS.recurring ? RC.name : OC.name, `Nome repetido na planilha (também ${where.join(', ')}).`)
      p.outcome = 'error'
    } else if (p.key && ctx.existingNames.has(p.key)) {
      p.outcome = 'skip'
    }
  }
  // Rows of a skipped or ambiguous name are not looked at: nothing of theirs is created
  const resolved = (owner: string): { parent: Parent | null; ambiguous: boolean } => {
    const same = byKey.get(key(owner)) ?? []
    return { parent: same.length === 1 ? (same[0] ?? null) : null, ambiguous: same.length > 1 }
  }

  const locals: Dependent[] = (raw.sheets['Vencimento local']?.rows ?? []).map((row) => {
    const r = new RowReader(SHEETS.local, row)
    const owner = r.required(LC.task)
    const dependent: Dependent = { reader: r, name: owner ?? '', outcome: 'create' }
    if (owner === undefined) return dependent
    const { parent, ambiguous } = resolved(owner)
    if (ambiguous || parent?.outcome === 'skip') return { ...dependent, outcome: 'ignored' }
    if (!parent) {
      r.error(LC.task, MSG.noRecurring)
      return dependent
    }
    if (parent.sheet === SHEETS.os) {
      r.error(LC.task, MSG.localOnlyRecurring)
      return dependent
    }
    parent.localRows++
    const uf = r.text(LC.uf)
    const city = r.text(LC.city)
    const dueDayOfPeriod = r.dueDay(LC.dueDay, parent.periodicity)
    const dueBusinessDayRoll = r.choice(LC.dueRoll, ROLLS, 'NONE', MSG.roll)
    let place: Place | null = null
    if ((uf === undefined) === (city === undefined)) {
      r.error(uf === undefined ? LC.uf : LC.city, MSG.placeOneOf)
    } else if (uf !== undefined) {
      const sigla = uf.toUpperCase()
      if (isUf(sigla)) place = { kind: 'uf', uf: sigla }
      else r.error(LC.uf, MSG.uf)
    } else if (city !== undefined) {
      const parsed = parseCity(city)
      const code = parsed ? ctx.cities.get(`${key(parsed.name)}/${parsed.uf}`) : undefined
      if (!parsed) r.error(LC.city, MSG.cityFormat)
      else if (code === undefined) r.error(LC.city, `Cidade não encontrada em ${parsed.uf}.`)
      else place = { kind: 'city', ibgeCityCode: code }
    }
    if (place && dueDayOfPeriod !== undefined && !r.failed) {
      const placeKey = place.kind === 'uf' ? `uf:${place.uf}` : `city:${place.ibgeCityCode}`
      if (parent.places.has(placeKey)) r.error(null, MSG.repeatedPlace)
      else {
        parent.places.add(placeKey)
        parent.rules.push({ place, dueDayOfPeriod, dueBusinessDayRoll })
      }
    }
    return dependent
  })

  for (const p of recurring) {
    if (new Set(p.rules.map((rule) => rule.place.kind)).size > 1) p.reader.error(null, MSG.mixedScope)
    if (p.localRows > MAX_DUE_RULES) p.reader.error(null, MSG.tooManyPlaces)
  }

  const documents: Dependent[] = (raw.sheets.Documentos?.rows ?? []).map((row) => {
    const r = new RowReader(SHEETS.documents, row)
    const owner = r.required(DC.owner)
    const dependent: Dependent = { reader: r, name: owner ?? '', outcome: 'create' }
    if (owner === undefined) return dependent
    const { parent, ambiguous } = resolved(owner)
    if (ambiguous || parent?.outcome === 'skip') return { ...dependent, outcome: 'ignored' }
    if (!parent) {
      r.error(DC.owner, MSG.noOwner)
      return dependent
    }
    const kind: DocumentKind | undefined = r.requiredChoice(DC.kind, DOCUMENT_KINDS, MSG.kind)
    const document = r.required(DC.document)
    const requiresPayment = r.yesNo(DC.payment, false)
    const robot = r.text(DC.robot)
    const obligationTypeId = robot === undefined ? null : (ctx.obligationsByLabel.get(robotLabelKey(robot)) ?? null)
    if (robot !== undefined && obligationTypeId === null) r.error(DC.robot, MSG.robot)
    if (kind === 'request' && (requiresPayment || robot !== undefined)) r.error(requiresPayment ? DC.payment : DC.robot, MSG.requestExtras)
    if (!r.failed && document !== undefined) {
      if (kind === 'request') parent.requests.push({ name: document })
      else if (kind === 'delivery') parent.deliveries.push({ name: document, requiresPayment, obligationTypeId })
    }
    return dependent
  })

  const recurringItems: CatalogRecurringItem[] = []
  const osItems: CatalogOSItem[] = []
  for (const p of parents) {
    if (p.outcome === 'skip') continue
    if (p.reader.failed) p.outcome = 'error'
    if (p.outcome !== 'create') continue
    const input = p.build()
    if (!input) continue
    if (p.sheet === SHEETS.recurring && 'title' in input) recurringItems.push({ rowNumber: p.reader.rowNumber, name: p.name, input })
    else if ('name' in input) osItems.push({ rowNumber: p.reader.rowNumber, name: p.name, input })
  }
  for (const d of [...locals, ...documents]) if (d.reader.failed) d.outcome = 'error'

  const rows: CatalogRowView[] = [
    ...parents.map((p) => ({ sheet: p.sheet, rowNumber: p.reader.rowNumber, name: p.name, outcome: p.outcome })),
    ...[...locals, ...documents].map((d) => ({ sheet: d.reader.sheet, rowNumber: d.reader.rowNumber, name: d.name, outcome: d.outcome })),
  ]
  // A skipped or ignored row is never written: its own problems do not count
  const problems = [...parents, ...locals, ...documents]
    .filter((x) => x.outcome !== 'skip' && x.outcome !== 'ignored')
    .flatMap((x) => x.reader.problems)
  return { payload: { recurring: recurringItems, os: osItems }, rows, problems: [...columnWarnings(raw), ...problems] }
}
