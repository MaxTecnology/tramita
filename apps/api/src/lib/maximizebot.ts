// apps/api/src/lib/maximizebot.ts
import axios from 'axios'
import { openSecret } from '@/lib/encryption'

export interface SendWhatsAppPayload {
  number: string
  body: string
  saveOnTicket?: boolean
  startChatbot?: boolean
  linkPreview?: boolean
}

// `token` as saved (encrypted): opened only here, on its way to the provider
export async function sendWhatsApp(token: string, payload: SendWhatsAppPayload): Promise<void> {
  await axios.post(
    'https://app.maximizebot.com.br/backend/api/messages/send',
    payload,
    // A slow MaximizeBot must not hold the notification worker (5 at a time); the job tries again
    { headers: { Authorization: openSecret(token), 'Content-Type': 'application/json' }, timeout: 15_000 },
  )
}
