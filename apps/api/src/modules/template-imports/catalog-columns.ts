import type { BusinessDayRoll, Priority } from '@prisma/client'

// One source for the sheet and column names and the allowed values: the template, the reader and the
// validation all use these. Labels follow the screen (RecurringTemplateForm / OSModelForm).

export const SHEETS = {
  recurring: 'Recorrentes',
  os: 'OS',
  local: 'Vencimento local',
  documents: 'Documentos',
  instructions: 'Instruções',
  lists: 'Listas',
  meta: 'Meta',
} as const

export type SheetName = 'Recorrentes' | 'OS' | 'Vencimento local' | 'Documentos'
export const DATA_SHEETS: SheetName[] = [SHEETS.recurring, SHEETS.os, SHEETS.local, SHEETS.documents]

// "*" marks a required column; the default of an optional one is in parentheses
export const RC = {
  name: 'Nome*',
  department: 'Departamento*',
  periodicity: 'Periodicidade*',
  dueDay: 'Dia do vencimento*',
  months: 'Nos meses',
  dueRoll: 'Se cair no fim de semana (Manter)',
  competence: 'Refere-se a (Mês anterior)',
  extraLead: 'Gerar com mais antecedência (Não)',
  targetDays: 'Meta interna em dias (0)',
  targetRoll: 'Se a meta cair no fim de semana (Manter)',
  priority: 'Prioridade (Média)',
  description: 'Instruções para a equipe',
  visibleToClient: 'Cliente vê (Sim)',
  autoComplete: 'Concluir automaticamente (Não)',
  whatsapp: 'Avisar por WhatsApp (Sim)',
  email: 'Avisar por e-mail (Não)',
  onlyListed: 'Só para os locais listados (Não)',
} as const

// Columns of the first version of the template, before the office had one generation day. Its files are still read
export const LEGACY_RC = {
  generationDay: 'Criar a tarefa no dia (20)',
  generationOffset: 'Do (mês anterior ao vencimento)',
} as const

export const OC = {
  name: 'Nome*',
  department: 'Departamento*',
  priority: 'Prioridade (Média)',
  deadline: 'Prazo em dias úteis',
  requiresCompetence: 'Pede competência (Não)',
  standalone: 'Pode abrir avulsa (Sim)',
  inProcess: 'Usada em processos (Não)',
  visibleToClient: 'Cliente vê (Sim)',
  autoComplete: 'Concluir automaticamente quando tudo for entregue (Não)',
  description: 'Descrição',
} as const

export const LC = {
  task: 'Tarefa*',
  uf: 'UF',
  city: 'Cidade',
  dueDay: 'Dia do vencimento*',
  dueRoll: 'Se cair no fim de semana (Manter)',
} as const

export const DC = {
  owner: 'Tarefa ou OS*',
  kind: 'Tipo*',
  document: 'Documento*',
  payment: 'É guia de pagamento (Não)',
  robot: 'Tipo do robô',
} as const

export const RECURRING_COLUMNS: string[] = Object.values(RC)
export const OS_COLUMNS: string[] = Object.values(OC)
export const LOCAL_COLUMNS: string[] = Object.values(LC)
export const DOCUMENT_COLUMNS: string[] = Object.values(DC)

export const COLUMNS_BY_SHEET: Record<SheetName, string[]> = {
  Recorrentes: RECURRING_COLUMNS,
  OS: OS_COLUMNS,
  'Vencimento local': LOCAL_COLUMNS,
  Documentos: DOCUMENT_COLUMNS,
}

export const SHEET_ROW_LIMITS: Record<SheetName, number> = {
  Recorrentes: 500,
  OS: 500,
  'Vencimento local': 6000,
  Documentos: 5000,
}
export const MAX_CATALOG_COLUMNS = 30
export const MAX_CELL_LENGTH = 500
export const TEMPLATE_VERSION = '2'
export const LEGACY_TEMPLATE_VERSION = '1'

export const YES = 'Sim'
export const NO = 'Não'
export const YES_NO = [YES, NO]

export const PERIODICITIES = { Semanal: 'WEEKLY', Mensal: 'MONTHLY', Trimestral: 'QUARTERLY', Anual: 'ANNUAL' } as const
export type Periodicity = (typeof PERIODICITIES)[keyof typeof PERIODICITIES]

// Weekly due day: 1 = Monday … 7 = Sunday (same as the screen)
export const WEEKDAYS = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo']
export const QUARTER_GROUPS = ['Jan, Abr, Jul, Out', 'Fev, Mai, Ago, Nov', 'Mar, Jun, Set, Dez']
export const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro']

export const ROLLS: Record<string, BusinessDayRoll> = { Manter: 'NONE', Antecipar: 'BACKWARD', Adiar: 'FORWARD' }
export const COMPETENCE_OFFSETS: Record<string, number> = { 'Mesmo mês': 0, 'Mês anterior': 1, '2 meses antes': 2, '3 meses antes': 3 }
export const EXTRA_LEADS: Record<string, number> = {
  'Não': 0, '1 mês': 1, '2 meses': 2, '3 meses': 3, '4 meses': 4, '5 meses': 5, '6 meses': 6,
}
export const LEGACY_GENERATION_OFFSETS: Record<string, number> = {
  'mesmo mês do vencimento': 0,
  'mês anterior ao vencimento': 1,
  '2 meses antes do vencimento': 2,
  '3 meses antes do vencimento': 3,
}
export const PRIORITIES: Record<string, Priority> = { Baixa: 'LOW', 'Média': 'MEDIUM', Alta: 'HIGH', Urgente: 'URGENT' }
export const DOCUMENT_KINDS = { 'Pedido ao cliente': 'request', Entregue: 'delivery' } as const
export type DocumentKind = (typeof DOCUMENT_KINDS)[keyof typeof DOCUMENT_KINDS]
