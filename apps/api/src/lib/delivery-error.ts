import { isAxiosError } from 'axios'
import { UnreadableSecretError } from '@/lib/encryption'
import type { MessageChannel } from '@prisma/client'

// The provider answered with an error (the e-mail SDK returns it instead of throwing)
export class ProviderError extends Error {
  constructor(message: string, readonly code: string, readonly statusCode: number | null) {
    super(message)
    this.name = 'ProviderError'
  }
}

// How the history starts when it may have been delivered; also read back from it (task-pristine.ts)
export const UNCONFIRMED = 'Sem confirmação do provedor: a mensagem pode ter sido entregue'

// retry: it certainly did not go out (or repeating is harmless) and may work later
// unconfirmed: it may have gone out, and repeating could deliver it twice
// final: refused, trying again gives the same answer
export type DeliveryFailure = 'retry' | 'unconfirmed' | 'final'

// The connection was never made: nothing reached the provider
const NEVER_CONNECTED = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH'])

export function classifyDeliveryFailure(err: unknown, channel: MessageChannel): DeliveryFailure {
  if (channel === 'PUSH') return classifyPush(err)
  return channel === 'EMAIL' ? classifyEmail(err) : classifyWhatsApp(err)
}

// Sent twice, the second replaces the first on the screen: only a clear refusal is final
function classifyPush(err: unknown): DeliveryFailure {
  if (err instanceof ProviderError) return err.code === 'MessageRateExceeded' || err.statusCode === null ? 'retry' : 'final'
  const status = isAxiosError(err) ? err.response?.status : undefined
  return status === undefined || status === 429 || status >= 500 ? 'retry' : 'final'
}

// Every attempt carries the same idempotency key, so the provider drops a repetition: anything it did not
// clearly refuse can go again
function classifyEmail(err: unknown): DeliveryFailure {
  if (!(err instanceof ProviderError)) return 'retry'
  if (err.code === 'concurrent_idempotent_requests') return 'retry'
  // The key was already accepted with another content: the first one went out
  if (err.code === 'invalid_idempotent_request') return 'unconfirmed'
  const status = err.statusCode ?? 500
  return status === 429 || status >= 500 ? 'retry' : 'final'
}

// MaximizeBot has no idempotency key: only what surely did not go out is repeated
function classifyWhatsApp(err: unknown): DeliveryFailure {
  // Nothing left the server, and fixing its key is enough
  if (err instanceof UnreadableSecretError) return 'retry'
  if (!isAxiosError(err)) return 'final'
  const status = err.response?.status
  if (status === undefined) return NEVER_CONNECTED.has(err.code ?? '') ? 'retry' : 'unconfirmed'
  if (status === 429 || status === 503) return 'retry'
  return status >= 500 ? 'unconfirmed' : 'final'
}
