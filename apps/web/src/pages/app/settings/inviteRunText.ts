import type { InviteRunAnswer, InviteRunView } from '@/types'

// The sending window is Brasília's, wherever the browser is
const TIME_ZONE = 'America/Sao_Paulo'
const DAY_MS = 24 * 60 * 60 * 1000

export const number = (n: number) => n.toLocaleString('pt-BR')
export const contacts = (n: number) => (n === 1 ? '1 contato' : `${number(n)} contatos`)

const dayKey = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: TIME_ZONE })

// "hoje", "amanhã" or "qui, 07/01"
export function dayLabel(iso: string, now = new Date()): string {
  const date = new Date(iso)
  const days = Math.round((Date.parse(dayKey(date)) - Date.parse(dayKey(now))) / DAY_MS)
  if (days === 0) return 'hoje'
  if (days === 1) return 'amanhã'
  const weekday = date.toLocaleDateString('pt-BR', { weekday: 'short', timeZone: TIME_ZONE }).replace('.', '')
  return `${weekday}, ${date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: TIME_ZONE })}`
}

// "amanhã às 9h", "hoje às 14h30"
export function momentLabel(iso: string, now = new Date()): string {
  const [hour, minute] = new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: TIME_ZONE }).split(':')
  return `${dayLabel(iso, now)} às ${Number(hour)}h${minute === '00' ? '' : minute}`
}

// "termina hoje", "termina amanhã", "termina por volta de qui, 07/01"; startIso: when it begins, if still to come
export function endLabel(iso: string, now = new Date(), startIso?: string): string {
  const day = dayLabel(iso, now)
  if (day === 'hoje') return 'termina hoje'
  if (startIso && dayLabel(startIso, now) === day) return 'termina no mesmo dia'
  return day === 'amanhã' ? 'termina amanhã' : `termina por volta de ${day}`
}

export const isRunOpen = (run: InviteRunView | null | undefined) => run?.status === 'RUNNING' || run?.status === 'PAUSED'

// What the click did: a new run, or people added to the one already open
export function runAnswerText({ created, added, run }: InviteRunAnswer): string {
  if (added === 0) return 'Nenhum contato novo para convidar'
  if (created) return added === 1 ? '1 convite será enviado' : `${number(added)} convites serão enviados`
  const entered = added === 1 ? '1 contato entrou' : `${number(added)} contatos entraram`
  return run?.status === 'PAUSED' ? `${entered} no envio, que está pausado` : `${entered} no envio em andamento`
}
