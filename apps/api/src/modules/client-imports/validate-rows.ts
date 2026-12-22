import { z } from 'zod'
import { AppError } from '@/errors/AppError'
import { soDigitos } from '@/lib/documento'
import { UFS } from '@/lib/uf'
import { companyFieldsSchema } from '@/modules/clients/clients.schema'
import { normalizeName } from '@/modules/municipalities/municipalities.service'
import type { ImportClientData, PreviewRow, RawRow, RawSheet, RowProblem, ValidationContext } from './client-imports.types'
import { BASE_COLUMNS, CONTACT_COLUMNS, TEMPLATE_VERSION, emailFromResponsibleLabel } from './template'
import { cellLimit } from './read-sheet-core'

const COL = {
  codigo: 'Código', name: 'Nome / Razão social', type: 'Tipo (PF/PJ)', document: 'CNPJ / CPF', ie: 'Inscrição estadual',
  cei: 'CEI', caepf: 'CAEPF', cep: 'CEP', logradouro: 'Logradouro', numero: 'Número', complemento: 'Complemento',
  bairro: 'Bairro', city: 'Cidade', uf: 'UF', phone: 'Telefone', whatsapp: 'WhatsApp', notes: 'Observações',
  contactName: 'Contato do portal: nome', contactEmail: 'Contato do portal: e-mail', contactPhone: 'Contato do portal: telefone',
} as const

const REQUIRED = [COL.codigo, COL.name, COL.type, COL.document, COL.city, COL.uf, COL.contactName, COL.contactEmail]

// Field of the client form → column of the sheet (to put each validation message on its column)
const FIELD_COLUMN: Record<string, string> = {
  codigo: COL.codigo, name: COL.name, clientType: COL.type, cnpj: COL.document, cpf: COL.document,
  inscricaoEstadual: COL.ie, cei: COL.cei, caepf: COL.caepf, cep: COL.cep, endereco: COL.cep, logradouro: COL.logradouro,
  numero: COL.numero, complemento: COL.complemento, bairro: COL.bairro, estado: COL.uf, ibgeCityCode: COL.city,
  phone: COL.phone, whatsapp: COL.whatsapp, notes: COL.notes,
}

const NOT_THIS_OFFICE = 'Esta planilha não é o modelo deste escritório. Baixe o modelo de novo em "Baixar modelo".'
const emailSchema = z.string().email()
const MAX_SUGGESTIONS = 3
const MAX_DISTANCE = 3

export function assertHeaders(sheet: RawSheet, organizationId: string): void {
  if (!sheet.meta || sheet.meta.organizationId !== organizationId) throw new AppError(422, NOT_THIS_OFFICE)
  if (sheet.meta.version !== TEMPLATE_VERSION) throw new AppError(422, 'Modelo desatualizado. Baixe o modelo de novo.')
  const present = new Set(sheet.headers)
  const departmentHeaders = sheet.meta.departmentColumns.map((c) => c.header)
  const missing = [...BASE_COLUMNS, ...departmentHeaders, ...CONTACT_COLUMNS].find((c) => !present.has(c))
  if (missing) throw new AppError(422, `A planilha não segue o modelo: falta a coluna "${missing}".`)
}

function levenshtein(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    let diagonal = prev[0]
    prev[0] = i
    for (let j = 1; j <= b.length; j++) {
      const above = prev[j]
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1))
      diagonal = above
    }
  }
  return prev[b.length]
}

class RowProblems {
  readonly list: RowProblem[] = []
  private readonly columns = new Set<string>()

  error(column: string | null, message: string) {
    this.list.push({ column, message, level: 'error' })
    if (column) this.columns.add(column)
  }

  warning(column: string | null, message: string) {
    this.list.push({ column, message, level: 'warning' })
  }

  // One error per column is enough: "Preencha CNPJ" already says what "Informe o CNPJ" would
  errorOnce(column: string, message: string) {
    if (!this.columns.has(column)) this.error(column, message)
  }

  has(column: string): boolean {
    return this.columns.has(column)
  }

  get failed(): boolean {
    return this.list.some((p) => p.level === 'error')
  }
}

function cityOf(uf: string, name: string, ctx: ValidationContext): { ibgeCode?: number; error?: string } {
  const cities = ctx.municipalities.get(uf) ?? []
  const key = normalizeName(name)
  const found = cities.find((c) => c.key === key)
  if (found) return { ibgeCode: found.ibgeCode }
  const similar = cities
    .map((c) => ({ name: c.name, distance: levenshtein(key, c.key) }))
    .filter((c) => c.distance <= MAX_DISTANCE)
    .sort((a, b) => a.distance - b.distance || a.name.localeCompare(b.name, 'pt-BR'))
    .slice(0, MAX_SUGGESTIONS)
  const hint = similar.length ? `. Parecidas: ${similar.map((c) => c.name).join(', ')}` : ''
  return { error: `Cidade não encontrada em ${uf}${hint}` }
}

function responsibleName(label: string): string {
  return label.replace(/\s*\([^()]*\)\s*$/, '').trim() || label
}

interface Keys { codigo: string; cnpj: string | null; cpf: string | null }

function keysOf(row: RawRow): Keys {
  const type = (row.cells[COL.type] ?? '').trim().toUpperCase()
  const doc = soDigitos(row.cells[COL.document] ?? '')
  return {
    codigo: (row.cells[COL.codigo] ?? '').trim(),
    cnpj: type === 'PJ' && doc ? doc : null,
    cpf: type === 'PF' && doc ? doc : null,
  }
}

function existingClientWarning(keys: Keys, ctx: ValidationContext): string | null {
  if (keys.codigo && ctx.activeClientKeys.codigos.has(keys.codigo)) return 'Já existe um cliente com este código; linha ignorada'
  if (keys.cnpj && ctx.activeClientKeys.cnpjs.has(keys.cnpj)) return 'Já existe um cliente com este CNPJ; linha ignorada'
  if (keys.cpf && ctx.activeClientKeys.cpfs.has(keys.cpf)) return 'Já existe um cliente com este CPF; linha ignorada'
  return null
}

// Rows of the sheet that share a value, keyed by that value
function repeated(rows: { row: RawRow; keys: Keys }[], pick: (k: Keys) => string | null): Map<number, number[]> {
  const byValue = new Map<string, number[]>()
  for (const { row, keys } of rows) {
    const value = pick(keys)
    if (value) byValue.set(value, [...(byValue.get(value) ?? []), row.rowNumber])
  }
  const result = new Map<number, number[]>()
  for (const numbers of byValue.values()) {
    if (numbers.length > 1) for (const n of numbers) result.set(n, numbers)
  }
  return result
}

function departmentsOf(row: RawRow, sheet: RawSheet, ctx: ValidationContext, problems: RowProblems): ImportClientData['departments'] {
  const departments: ImportClientData['departments'] = []
  for (const column of sheet.meta?.departmentColumns ?? []) {
    const label = row.cells[column.header]
    if (!label) continue
    const department = ctx.departments.find((d) => d.id === column.departmentId)
    if (!department) {
      problems.error(column.header, `O departamento ${column.header} não existe mais. Baixe o modelo de novo.`)
      continue
    }
    const email = emailFromResponsibleLabel(label)
    const userId = email ? department.responsibles.get(email) : undefined
    if (!userId) {
      problems.error(column.header, `${responsibleName(label)} não pode ser responsável por ${department.name}`)
      continue
    }
    departments.push({ departmentId: department.id, responsibleUserId: userId })
  }
  if (departments.length === 0 && !problems.list.some((p) => p.column && sheet.meta?.departmentColumns.some((c) => c.header === p.column))) {
    problems.error(null, 'Informe o responsável de ao menos um departamento')
  }
  return departments
}

export function validateRows(sheet: RawSheet, ctx: ValidationContext): PreviewRow[] {
  const keyed = sheet.rows.map((row) => ({ row, keys: keysOf(row) }))
  const skipped = new Map(keyed.flatMap(({ row, keys }) => {
    const warning = existingClientWarning(keys, ctx)
    return warning ? [[row.rowNumber, warning] as const] : []
  }))
  const candidates = keyed.filter(({ row }) => !skipped.has(row.rowNumber))
  const repeatedCode = repeated(candidates, (k) => k.codigo || null)
  const repeatedCnpj = repeated(candidates, (k) => k.cnpj)
  const repeatedCpf = repeated(candidates, (k) => k.cpf)
  const firstByEmail = new Map<string, { rowNumber: number; name: string }>()

  return keyed.map(({ row }) => {
    const original = { ...row.cells }
    const skipWarning = skipped.get(row.rowNumber)
    if (skipWarning) {
      return { rowNumber: row.rowNumber, status: 'SKIPPED', data: null, original, problems: [{ column: null, message: skipWarning, level: 'warning' }] }
    }

    const problems = new RowProblems()
    const cell = (column: string) => (row.cells[column] ?? '').trim()

    for (const column of row.invalidColumns) problems.error(column, `${column}: fórmulas não são aceitas; digite o valor`)
    for (const column of row.tooLongColumns ?? []) problems.error(column, `${column}: texto acima de ${cellLimit(column)} caracteres`)
    for (const column of REQUIRED) if (!cell(column) && !problems.has(column)) problems.error(column, `Preencha ${column}`)

    const typeText = cell(COL.type).toUpperCase()
    const clientType = typeText === 'PF' || typeText === 'PJ' ? typeText : null
    if (typeText && !clientType) problems.errorOnce(COL.type, 'Tipo deve ser PF ou PJ')

    const uf = cell(COL.uf).toUpperCase()
    const validUf = (UFS as readonly string[]).includes(uf)
    if (uf && !validUf) problems.errorOnce(COL.uf, 'UF inválida')
    let ibgeCityCode: number | undefined
    if (validUf && cell(COL.city)) {
      const city = cityOf(uf, cell(COL.city), ctx)
      if (city.error) problems.errorOnce(COL.city, city.error)
      ibgeCityCode = city.ibgeCode
    }

    const document = cell(COL.document)
    const parsed = companyFieldsSchema.safeParse({
      codigo: cell(COL.codigo), name: cell(COL.name), clientType: clientType ?? 'PJ',
      cnpj: clientType === 'PJ' ? document : null, cpf: clientType === 'PF' ? document : null,
      inscricaoEstadual: cell(COL.ie), cei: cell(COL.cei), caepf: cell(COL.caepf), cep: cell(COL.cep),
      logradouro: cell(COL.logradouro), numero: cell(COL.numero), complemento: cell(COL.complemento), bairro: cell(COL.bairro),
      estado: validUf ? uf : 'SE', ibgeCityCode: ibgeCityCode ?? 1,
      phone: cell(COL.phone), whatsapp: cell(COL.whatsapp), notes: cell(COL.notes),
    })
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const field = String(issue.path[0] ?? '')
        // type, state and city were checked above with clearer messages; a document is only
        // checked once the type says which one it is
        if (['clientType', 'estado', 'ibgeCityCode'].includes(field)) continue
        if (!clientType && ['cnpj', 'cpf', 'endereco'].includes(field)) continue
        const column = FIELD_COLUMN[field] ?? null
        if (column) problems.errorOnce(column, issue.message)
        else problems.error(null, issue.message)
      }
    }

    const reps: [Map<number, number[]>, string][] = [[repeatedCode, 'Código'], [repeatedCnpj, 'CNPJ'], [repeatedCpf, 'CPF']]
    for (const [map, label] of reps) {
      const lines = map.get(row.rowNumber)
      if (lines) problems.error(label === 'Código' ? COL.codigo : COL.document, `${label} repetido nas linhas ${lines.join(', ')}`)
    }

    const departments = departmentsOf(row, sheet, ctx, problems)

    const email = cell(COL.contactEmail).toLowerCase()
    let contactName = cell(COL.contactName)
    if (email) {
      if (!emailSchema.safeParse(email).success) problems.errorOnce(COL.contactEmail, 'E-mail inválido')
      else if (ctx.staffEmails.has(email)) problems.errorOnce(COL.contactEmail, 'Este e-mail é de alguém da equipe; o portal é para o cliente')
      else {
        const existing = ctx.portalUsers.get(email)
        if (existing && !existing.isActive) problems.errorOnce(COL.contactEmail, 'Este contato do portal está desativado. Reative-o antes de importar.')
        else if (existing) problems.warning(COL.contactEmail, 'Contato já existe no portal: vai ganhar acesso a este cliente')
        const first = firstByEmail.get(email)
        if (!first) firstByEmail.set(email, { rowNumber: row.rowNumber, name: contactName })
        else {
          if (contactName && normalizeName(contactName) !== normalizeName(first.name)) {
            problems.warning(COL.contactName, `Mesmo e-mail com outro nome na linha ${first.rowNumber}; vale o nome da linha ${first.rowNumber}`)
          }
          contactName = first.name
        }
      }
    }

    if (problems.failed || !parsed.success || !ibgeCityCode) {
      return { rowNumber: row.rowNumber, status: 'ERROR', data: null, original, problems: problems.list }
    }
    return {
      rowNumber: row.rowNumber,
      status: 'READY',
      data: {
        company: parsed.data,
        departments,
        contact: { name: contactName, email, phone: cell(COL.contactPhone) || null },
      },
      original,
      problems: problems.list,
    }
  })
}
