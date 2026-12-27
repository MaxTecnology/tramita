// Datas "date-only" (dueDate, targetDate, competence, boardDueDate) são armazenadas como
// meia-noite UTC (ver recurring-templates/recurrence-dates.ts::computeDueDate). Formatá-las
// ou compará-las usando o fuso local do navegador faz com que, pra qualquer viewer em fuso
// negativo (todo o Brasil), o dia apareça um dia antes do real. Os helpers abaixo centralizam
// a forma correta de lidar com esse tipo de data.

/** Formata uma data "date-only" (armazenada em meia-noite UTC) sem deslocar de dia por fuso local. */
export function formatDateOnlyUTC(date: string | Date): string {
  return new Date(date).toLocaleDateString('pt-BR', { timeZone: 'UTC' })
}

/** Competence (month of reference) as MM/AAAA — stored as UTC midnight of the 1st. */
export function formatCompetence(date: string | Date): string {
  const d = new Date(date)
  return `${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`
}

function utcDayFromUTCDate(d: Date): number {
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
}

function utcDayFromLocalDate(d: Date): number {
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())
}

/**
 * Compara uma data "date-only" (meia-noite UTC) contra "agora" em granularidade de dia,
 * usando o dia UTC da data armazenada e o dia local de "now" (o dia que o viewer está vivendo).
 * Retorna true se a data já passou (dia estritamente anterior ao dia atual do viewer).
 */
export function isPastDateOnlyUTC(date: string | Date, now: Date = new Date()): boolean {
  return utcDayFromUTCDate(new Date(date)) < utcDayFromLocalDate(now)
}

/** Diferença em dias inteiros (granularidade de dia) entre uma data "date-only" (UTC) e "now" (local). */
export function diffDaysDateOnlyUTC(date: string | Date, now: Date = new Date()): number {
  const due = utcDayFromUTCDate(new Date(date))
  const today = utcDayFromLocalDate(now)
  return Math.round((due - today) / (1000 * 60 * 60 * 24))
}

const MONTHS_SHORT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']

/** Dia e mês abreviado de uma data "date-only", para a folhinha das listas do portal. */
export function dayAndMonthUTC(date: string | Date): { day: string; month: string } {
  const d = new Date(date)
  return { day: String(d.getUTCDate()).padStart(2, '0'), month: MONTHS_SHORT[d.getUTCMonth()] }
}

/** "hoje", "amanhã" ou "28/12" — perto de hoje a palavra diz mais que a data. */
export function nearDateLabel(date: string | Date, now: Date = new Date()): string {
  const days = diffDaysDateOnlyUTC(date, now)
  if (days === 0) return 'hoje'
  if (days === 1) return 'amanhã'
  return formatDateOnlyUTC(date).slice(0, 5)
}

/** Chave 'YYYY-MM-DD' estável pro dia UTC de uma data "date-only" — usada pra agrupar tarefas por
 * dia (calendário) sem deslocar pelo fuso local do navegador. */
export function utcDateKey(date: string | Date): string {
  const d = new Date(date)
  const year = d.getUTCFullYear()
  const month = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}
