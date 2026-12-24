import { Resend } from 'resend'
import { withTimeout } from '@/lib/timeout'
import { ProviderError } from '@/lib/delivery-error'

// The Resend SDK has no timeout of its own
const SEND_TIMEOUT_MS = 15_000

// Created on first send, never at import: a missing key fails the e-mail only, not the boot of the
// worker that imports this module (WhatsApp, document reader and crons keep running).
let client: Resend | null = null
function getResend(): Resend {
  if (!client) {
    const key = process.env.RESEND_API_KEY
    if (!key) throw new Error('RESEND_API_KEY não configurada — e-mail não enviado')
    client = new Resend(key)
  }
  return client
}

export async function sendEmail(
  to: string,
  subject: string,
  body: string,
  html?: string,
  fromOverride?: string,
  // Same key within 24 h: the provider answers with the first send instead of sending again
  idempotencyKey?: string,
): Promise<void> {
  const { error } = await withTimeout(getResend().emails.send({
    from: fromOverride ?? process.env.EMAIL_FROM ?? 'Tramita <notificacoes@autohubs.com.br>',
    to,
    subject,
    text: body,
    ...(html ? { html } : {}),
  }, idempotencyKey ? { idempotencyKey } : undefined), SEND_TIMEOUT_MS, 'E-mail: o provedor não respondeu em 15 s')
  if (error) throw new ProviderError(error.message, error.name, error.statusCode)
}
