import ExcelJS from 'exceljs'
import { UFS } from '@/lib/uf'
import { safeCellText } from './cell-escape'

// The office's own import template: its departments and who can answer for each come as dropdowns,
// and a hidden sheet tells the import which office and which department each column belongs to
export const TEMPLATE_VERSION = '1'
export const DATA_ROWS = 2000

export const BASE_COLUMNS = [
  'Código', 'Nome / Razão social', 'Tipo (PF/PJ)', 'CNPJ / CPF', 'Inscrição estadual', 'CEI', 'CAEPF', 'CEP', 'Logradouro',
  'Número', 'Complemento', 'Bairro', 'Cidade', 'UF', 'Telefone', 'WhatsApp', 'Observações',
] as const

export const CONTACT_COLUMNS = ['Contato do portal: nome', 'Contato do portal: e-mail', 'Contato do portal: telefone'] as const

// Typed loosely by exceljs: kept as text so Excel never drops leading zeros or turns them into 1E+13
const TEXT_COLUMNS = new Set<string>(['Código', 'CNPJ / CPF', 'CEP', 'Telefone', 'WhatsApp', 'Contato do portal: telefone'])

export interface TemplateDepartment {
  id: string
  name: string
  responsibles: { name: string; email: string }[]
}

export function departmentHeader(name: string): string {
  return `${name}: responsável`
}

export function responsibleLabel(name: string, email: string): string {
  return `${name} (${email})`
}

// The e-mail inside the last parentheses tells namesakes apart (a name may carry parentheses too)
export function emailFromResponsibleLabel(label: string): string | null {
  const match = /\(([^()]*)\)\s*$/.exec(label)
  const email = match?.[1].trim().toLowerCase()
  return email ? email : null
}

const INSTRUCTIONS: [string, string, string][] = [
  ['Código', 'Sim', 'Código do cliente no escritório (único).'],
  ['Nome / Razão social', 'Sim', 'Nome da pessoa ou razão social da empresa.'],
  ['Tipo (PF/PJ)', 'Sim', 'PF para pessoa física, PJ para empresa.'],
  ['CNPJ / CPF', 'Sim', 'CNPJ (PJ) ou CPF (PF), com ou sem pontuação.'],
  ['Inscrição estadual', 'Não', ''],
  ['CEI', 'Não', ''],
  ['CAEPF', 'Não', ''],
  ['CEP', 'PJ', 'Obrigatório para PJ.'],
  ['Logradouro', 'PJ', 'Obrigatório para PJ.'],
  ['Número', 'PJ', 'Obrigatório para PJ.'],
  ['Complemento', 'Não', ''],
  ['Bairro', 'PJ', 'Obrigatório para PJ.'],
  ['Cidade', 'Sim', 'Nome da cidade, como está no IBGE (acento e maiúsculas não importam).'],
  ['UF', 'Sim', 'Sigla do estado.'],
  ['Telefone', 'Não', ''],
  ['WhatsApp', 'Não', ''],
  ['Observações', 'Não', ''],
  ['<Departamento>: responsável', 'Ao menos um', 'Quem atende o cliente naquele departamento. Em branco: o departamento não atende o cliente.'],
  ['Contato do portal: nome', 'Sim', 'Quem do cliente vai acessar o portal.'],
  ['Contato do portal: e-mail', 'Sim', 'E-mail de acesso ao portal. O mesmo e-mail em várias linhas é a mesma pessoa.'],
  ['Contato do portal: telefone', 'Não', 'WhatsApp do contato, para os avisos.'],
]

export interface WithDataValidations {
  dataValidations: { add(address: string, validation: ExcelJS.DataValidation): void }
}

// exceljs keeps range validations (one <dataValidation sqref="C2:C2001">) but does not type them
export function hasDataValidations(ws: ExcelJS.Worksheet): ws is ExcelJS.Worksheet & WithDataValidations {
  const candidate: unknown = Reflect.get(ws, 'dataValidations')
  return typeof candidate === 'object' && candidate !== null && typeof Reflect.get(candidate, 'add') === 'function'
}

export function listValidation(formula: string, error: string): ExcelJS.DataValidation {
  return { type: 'list', allowBlank: true, formulae: [formula], showErrorMessage: true, errorStyle: 'error', error }
}

export interface MetaColumn { header: string; departmentId: string }

// Who the file belongs to, which version, and which column is which department: read back on upload
export function writeMeta(sheet: ExcelJS.Worksheet, organizationId: string, columns: MetaColumn[]): void {
  sheet.addRow(['organizationId', organizationId])
  sheet.addRow(['version', TEMPLATE_VERSION])
  for (const column of columns) sheet.addRow(['dept', safeCellText(column.header), column.departmentId])
}

export async function buildTemplate(organizationId: string, departments: TemplateDepartment[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Clientes', { views: [{ state: 'frozen', ySplit: 1 }] })
  const instructions = wb.addWorksheet('Instruções')
  const lists = wb.addWorksheet('Listas')
  lists.state = 'hidden'
  const meta = wb.addWorksheet('Meta')
  meta.state = 'veryHidden'
  if (!hasDataValidations(ws)) throw new Error('exceljs without range data validations')

  const headers = [...BASE_COLUMNS, ...departments.map((d) => departmentHeader(d.name)), ...CONTACT_COLUMNS]
  // Department and people names come from the office: written so Excel never reads one as a formula
  const header = ws.addRow(headers.map(safeCellText))
  header.font = { bold: true }
  headers.forEach((name, i) => {
    const column = ws.getColumn(i + 1)
    column.width = Math.max(14, name.length + 2)
    if (TEXT_COLUMNS.has(name)) column.numFmt = '@'
  })

  const range = (col: number) => {
    const letter = ws.getColumn(col).letter
    return `${letter}2:${letter}${DATA_ROWS + 1}`
  }
  ws.dataValidations.add(range(BASE_COLUMNS.indexOf('Tipo (PF/PJ)') + 1), listValidation('"PF,PJ"', 'Escolha PF ou PJ.'))
  ws.dataValidations.add(range(BASE_COLUMNS.indexOf('UF') + 1), listValidation(`"${UFS.join(',')}"`, 'Escolha a sigla do estado.'))

  writeMeta(meta, organizationId, departments.map((d) => ({ header: departmentHeader(d.name), departmentId: d.id })))
  departments.forEach((department, i) => {
    const listColumn = lists.getColumn(i + 1)
    lists.getCell(1, i + 1).value = safeCellText(department.name)
    department.responsibles.forEach((r, j) => { lists.getCell(j + 2, i + 1).value = safeCellText(responsibleLabel(r.name, r.email)) })
    const last = department.responsibles.length + 1
    ws.dataValidations.add(
      range(BASE_COLUMNS.length + i + 1),
      listValidation(`Listas!$${listColumn.letter}$2:$${listColumn.letter}$${last}`, `Escolha alguém da lista de ${department.name}.`),
    )
  })

  instructions.addRow(['Coluna', 'Obrigatória', 'O que pôr']).font = { bold: true }
  for (const row of INSTRUCTIONS) instructions.addRow(row)
  instructions.addRow([])
  instructions.addRow(['Endereço (CEP, logradouro, número, bairro) é obrigatório para PJ.'])
  instructions.addRow(['O convite do portal não é enviado na importação: você dispara depois, em Usuários do portal.'])
  instructions.addRow(['Preencha a aba "Clientes" a partir da linha 2, uma empresa por linha, até 2.000 linhas.'])
  instructions.getColumn(1).width = 32
  instructions.getColumn(3).width = 80

  return Buffer.from(await wb.xlsx.writeBuffer())
}
