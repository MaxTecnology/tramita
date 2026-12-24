import ExcelJS from 'exceljs'
import { UFS } from '@/lib/uf'
import { safeCellText } from '@/modules/client-imports/cell-escape'
import { hasDataValidations, listValidation } from '@/modules/client-imports/template'
import {
  COLUMNS_BY_SHEET, COMPETENCE_OFFSETS, DATA_SHEETS, DC, DOCUMENT_KINDS, EXTRA_LEADS, LC, MONTHS, OC, PERIODICITIES,
  PRIORITIES, QUARTER_GROUPS, RC, ROLLS, SHEETS, SHEET_ROW_LIMITS, TEMPLATE_VERSION, YES_NO, type SheetName,
} from './catalog-columns'

export interface CatalogObligationOption { id: string; label: string }

// Robot type as the person sees it in the list. An office type may reuse a global code: then it says so,
// and the two labels differ.
export function obligationLabel(t: { code: string; name: string; organizationId: string | null }, globalCodes: Set<string>): string {
  const label = `${t.code} – ${t.name}`
  return t.organizationId !== null && globalCodes.has(t.code) ? `${label} (do escritório)` : label
}

const INSTRUCTIONS: [string, string, string][] = [
  ['Recorrentes', '', 'Uma tarefa recorrente por linha. Ficam ativas e sem clientes: vincule os clientes depois, na tela da tarefa.'],
  ['', RC.dueDay, '1 a 31. Semanal: Segunda, Terça, Quarta, Quinta, Sexta, Sábado ou Domingo (ou 1 a 7).'],
  ['', 'Nos meses', 'Trimestral: escolha o grupo de meses. Anual: escolha o mês. Mensal e semanal: deixe em branco.'],
  ['', RC.extraLead, 'As tarefas são criadas no mês anterior ao vencimento, no dia de geração do escritório. Escolha de 1 a 6 meses só para as que precisam nascer antes disso.'],
  ['', 'Colunas com valor entre parênteses', 'Em branco = o valor entre parênteses, o mesmo da tela de cadastro.'],
  ['OS', '', 'Um modelo de OS por linha. Marque Sim em "Pode abrir avulsa" ou em "Usada em processos".'],
  ['Vencimento local', '', 'Opcional. Dia de vencimento diferente por estado (coluna UF) ou por cidade (coluna Cidade, como "Campinas/SP"). Use só estados ou só cidades para a mesma tarefa.'],
  ['Documentos', '', 'Opcional. Documentos pedidos ao cliente e entregues a ele, de tarefas e de OS, na ordem em que devem aparecer.'],
  ['', DC.robot, 'Só para documentos entregues. Uma OS com tipo do robô precisa de "Pede competência" = Sim.'],
  ['Nomes', '', 'O nome identifica a linha nas abas Vencimento local e Documentos e não pode repetir entre Recorrentes e OS. Nome que já existe no escritório é pulado (nunca alterado).'],
]

function writeList(lists: ExcelJS.Worksheet, col: number, title: string, values: string[]): string | null {
  lists.getCell(1, col).value = title
  values.forEach((v, i) => { lists.getCell(i + 2, col).value = safeCellText(v) })
  if (values.length === 0) return null
  const letter = lists.getColumn(col).letter
  return `Listas!$${letter}$2:$${letter}$${values.length + 1}`
}

export async function buildCatalogTemplate(
  organizationId: string,
  ctx: { departments: { id: string; name: string }[]; obligations: CatalogObligationOption[] },
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  const instructions = wb.addWorksheet(SHEETS.instructions)
  const sheets = Object.fromEntries(DATA_SHEETS.map((name) => [name, wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] })]))
  const lists = wb.addWorksheet(SHEETS.lists)
  lists.state = 'hidden'
  const meta = wb.addWorksheet(SHEETS.meta)
  meta.state = 'veryHidden'

  const ranges = {
    departments: writeList(lists, 1, 'Departamentos', ctx.departments.map((d) => d.name)),
    obligations: writeList(lists, 2, 'Tipos do robô', ctx.obligations.map((o) => o.label)),
    yesNo: writeList(lists, 3, 'Sim/Não', YES_NO),
    periodicities: writeList(lists, 4, 'Periodicidade', Object.keys(PERIODICITIES)),
    months: writeList(lists, 5, 'Nos meses', [...QUARTER_GROUPS, ...MONTHS]),
    rolls: writeList(lists, 6, 'Fim de semana', Object.keys(ROLLS)),
    competence: writeList(lists, 7, 'Refere-se a', Object.keys(COMPETENCE_OFFSETS)),
    extraLead: writeList(lists, 8, 'Antecedência', Object.keys(EXTRA_LEADS)),
    priorities: writeList(lists, 9, 'Prioridade', Object.keys(PRIORITIES)),
    ufs: writeList(lists, 10, 'UF', [...UFS]),
    kinds: writeList(lists, 11, 'Tipo', Object.keys(DOCUMENT_KINDS)),
  }

  const listsBySheet: Record<SheetName, [string, string | null, string][]> = {
    Recorrentes: [
      [RC.department, ranges.departments, 'Escolha um departamento da lista.'],
      [RC.periodicity, ranges.periodicities, 'Escolha a periodicidade da lista.'],
      [RC.months, ranges.months, 'Escolha os meses da lista.'],
      [RC.dueRoll, ranges.rolls, 'Escolha Manter, Antecipar ou Adiar.'],
      [RC.competence, ranges.competence, 'Escolha da lista.'],
      [RC.extraLead, ranges.extraLead, 'Escolha Não ou de 1 mês a 6 meses.'],
      [RC.targetRoll, ranges.rolls, 'Escolha Manter, Antecipar ou Adiar.'],
      [RC.priority, ranges.priorities, 'Escolha a prioridade da lista.'],
      [RC.visibleToClient, ranges.yesNo, 'Use Sim ou Não.'],
      [RC.autoComplete, ranges.yesNo, 'Use Sim ou Não.'],
      [RC.whatsapp, ranges.yesNo, 'Use Sim ou Não.'],
      [RC.email, ranges.yesNo, 'Use Sim ou Não.'],
      [RC.onlyListed, ranges.yesNo, 'Use Sim ou Não.'],
    ],
    OS: [
      [OC.department, ranges.departments, 'Escolha um departamento da lista.'],
      [OC.priority, ranges.priorities, 'Escolha a prioridade da lista.'],
      [OC.requiresCompetence, ranges.yesNo, 'Use Sim ou Não.'],
      [OC.standalone, ranges.yesNo, 'Use Sim ou Não.'],
      [OC.inProcess, ranges.yesNo, 'Use Sim ou Não.'],
      [OC.visibleToClient, ranges.yesNo, 'Use Sim ou Não.'],
      [OC.autoComplete, ranges.yesNo, 'Use Sim ou Não.'],
    ],
    'Vencimento local': [
      [LC.uf, ranges.ufs, 'Escolha a sigla do estado.'],
      [LC.dueRoll, ranges.rolls, 'Escolha Manter, Antecipar ou Adiar.'],
    ],
    Documentos: [
      [DC.kind, ranges.kinds, 'Escolha Pedido ao cliente ou Entregue.'],
      [DC.payment, ranges.yesNo, 'Use Sim ou Não.'],
      [DC.robot, ranges.obligations, 'Escolha um tipo do robô da lista.'],
    ],
  }

  for (const name of DATA_SHEETS) {
    const ws = sheets[name]
    if (!ws || !hasDataValidations(ws)) throw new Error('exceljs without range data validations')
    const headers = COLUMNS_BY_SHEET[name]
    ws.addRow(headers).font = { bold: true }
    headers.forEach((header, i) => { ws.getColumn(i + 1).width = Math.max(14, Math.min(header.length + 2, 40)) })
    const lastRow = SHEET_ROW_LIMITS[name] + 1
    for (const [header, range, error] of listsBySheet[name]) {
      if (!range) continue
      const letter = ws.getColumn(headers.indexOf(header) + 1).letter
      ws.dataValidations.add(`${letter}2:${letter}${lastRow}`, listValidation(range, error))
    }
  }

  meta.addRow(['organizationId', organizationId])
  meta.addRow(['version', TEMPLATE_VERSION])

  instructions.addRow(['Aba', 'Coluna', 'O que pôr']).font = { bold: true }
  for (const row of INSTRUCTIONS) instructions.addRow(row)
  instructions.addRow([])
  instructions.addRow(['Colunas com * são obrigatórias. Nada é avisado ao cliente na importação.'])
  instructions.getColumn(1).width = 18
  instructions.getColumn(2).width = 34
  instructions.getColumn(3).width = 90

  return Buffer.from(await wb.xlsx.writeBuffer())
}
