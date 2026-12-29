import axios from 'axios'
import { z } from 'zod'
import { ProviderError } from '@/lib/delivery-error'

// Expo hands the message to Apple or Google. Accepted here (ticket) is not delivered: the receipt, some minutes
// later, says whether they took it
const API = 'https://exp.host/--/api/v2/push'
const TIMEOUT_MS = 15_000

export const PUSH_TOKEN = /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,100}\]$/

export interface PushMessage {
  to: string
  title: string
  body: string
  // The same notice sent again replaces the one on the screen
  id: string
  data: Record<string, string | undefined>
}

const problem = { status: z.literal('error'), details: z.object({ error: z.string().optional() }).nullish() }
const ticketSchema = z.object({ data: z.tuple([z.discriminatedUnion('status', [z.object({ status: z.literal('ok'), id: z.string() }), z.object(problem)])]) })
const receiptsSchema = z.object({ data: z.record(z.unknown()) })
const receiptSchema = z.discriminatedUnion('status', [z.object({ status: z.literal('ok') }), z.object(problem)])

export const pushEnabled = () => Boolean(process.env.EXPO_ACCESS_TOKEN)

const call = async (path: string, body: object | object[]): Promise<unknown> => (await axios.post(`${API}/${path}`, body, {
  headers: { Authorization: `Bearer ${process.env.EXPO_ACCESS_TOKEN}`, 'Content-Type': 'application/json', Accept: 'application/json' },
  timeout: TIMEOUT_MS,
})).data

// Expo's own message carries the token of the phone: only the code goes to the history
const refusal = (code = 'sem motivo informado') => `O aviso não chegou ao celular (${code})`

// The ticket, to ask for the receipt
export async function sendPush({ id, ...message }: PushMessage): Promise<string> {
  const answer = ticketSchema.safeParse(await call('send', [{ ...message, sound: 'default', collapseId: id, tag: id }]))
  if (!answer.success) throw new ProviderError('Resposta inesperada do Expo', 'unexpected_answer', null)
  const [ticket] = answer.data.data
  if (ticket.status === 'ok') return ticket.id
  throw new ProviderError(refusal(ticket.details?.error), ticket.details?.error ?? 'unknown', 400)
}

export type PushReceipt = { ok: true } | { ok: false; code: string; reason: string }

// Up to 1000 tickets. One without an answer yet, or with one that makes no sense, is not in the map
export async function getPushReceipts(ids: string[]): Promise<Map<string, PushReceipt>> {
  const { data } = receiptsSchema.parse(await call('getReceipts', { ids }))
  return new Map(Object.entries(data).flatMap(([id, value]): [string, PushReceipt][] => {
    const receipt = receiptSchema.safeParse(value)
    if (!receipt.success) return []
    if (receipt.data.status === 'ok') return [[id, { ok: true }]]
    const code = receipt.data.details?.error
    return [[id, { ok: false, code: code ?? 'unknown', reason: refusal(code) }]]
  }))
}
