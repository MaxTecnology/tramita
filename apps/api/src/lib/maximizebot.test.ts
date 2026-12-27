// apps/api/src/lib/maximizebot.test.ts
import { vi, describe, it, expect, afterEach } from 'vitest'
import axios from 'axios'
import { sendWhatsApp } from '@/lib/maximizebot'
import { sealSecret } from '@/lib/encryption'

describe('sendWhatsApp', () => {
  afterEach(() => vi.restoreAllMocks())

  it('calls MaximizeBot API with correct URL, payload and Authorization header', async () => {
    vi.spyOn(axios, 'post').mockResolvedValue({ data: {} })

    await sendWhatsApp('Bearer test-token', {
      number: '5582999990001',
      body: 'Olá, João!',
      saveOnTicket: true,
      startChatbot: false,
      linkPreview: true,
    })

    expect(axios.post).toHaveBeenCalledWith(
      'https://app.maximizebot.com.br/backend/api/messages/send',
      {
        number: '5582999990001',
        body: 'Olá, João!',
        saveOnTicket: true,
        startChatbot: false,
        linkPreview: true,
      },
      { headers: { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' }, timeout: 15_000 },
    )
  })

  it('opens the encrypted token only for the provider', async () => {
    vi.spyOn(axios, 'post').mockResolvedValue({ data: {} })
    await sendWhatsApp(sealSecret('Bearer secreto'), { number: '5582999990001', body: 'x' })
    expect(vi.mocked(axios.post).mock.calls[0][2]?.headers).toMatchObject({ Authorization: 'Bearer secreto' })
  })

  it('throws when axios rejects', async () => {
    vi.spyOn(axios, 'post').mockRejectedValue(new Error('Network error'))
    await expect(
      sendWhatsApp('Bearer token', { number: '55829', body: 'test' }),
    ).rejects.toThrow('Network error')
  })
})
