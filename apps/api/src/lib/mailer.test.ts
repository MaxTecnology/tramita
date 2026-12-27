import { vi, describe, it, expect, afterEach } from 'vitest'
import { Resend } from 'resend'
import { sendEmail } from '@/lib/mailer'

describe('sendEmail', () => {
  afterEach(() => vi.restoreAllMocks())

  it('sends email via Resend without error', async () => {
    vi.spyOn(Resend.prototype, 'post').mockResolvedValue({ data: { id: 'test-id' }, error: null, headers: null })

    await expect(sendEmail('cliente@exemplo.com', 'Assunto', 'Corpo')).resolves.not.toThrow()
  })

  it('an empty EMAIL_FROM (what compose passes when it is not set) falls back to the Tramita address', async () => {
    vi.stubEnv('EMAIL_FROM', '')
    const post = vi.spyOn(Resend.prototype, 'post').mockResolvedValue({ data: { id: 'x' }, error: null, headers: null })
    await sendEmail('cliente@exemplo.com', 'Assunto', 'Corpo')
    vi.unstubAllEnvs()
    expect(JSON.stringify(post.mock.calls[0][1])).toContain('notificacoes@autohubs.com.br')
  })

  it('throws when Resend returns an error', async () => {
    vi.spyOn(Resend.prototype, 'post').mockResolvedValue({
      data: null,
      error: { message: 'API error', name: 'application_error', statusCode: 500 },
      headers: null,
    })

    await expect(sendEmail('to@test.com', 'subject', 'body')).rejects.toThrow('API error')
  })

  it('missing RESEND_API_KEY never breaks importing the mailer, only the e-mail send', async () => {
    const saved = process.env.RESEND_API_KEY
    delete process.env.RESEND_API_KEY
    vi.resetModules()
    try {
      const fresh = await import('@/lib/mailer') // the worker imports this at boot
      await expect(fresh.sendEmail('to@test.com', 's', 'b')).rejects.toThrow('RESEND_API_KEY não configurada')
    } finally {
      process.env.RESEND_API_KEY = saved
    }
  })

  it('a send that never answers fails after 15 s instead of holding the notification worker', async () => {
    vi.useFakeTimers()
    try {
      vi.spyOn(Resend.prototype, 'post').mockReturnValue(new Promise(() => {}))
      const sending = sendEmail('to@test.com', 'subject', 'body')
      const outcome = expect(sending).rejects.toThrow('E-mail: o provedor não respondeu em 15 s')
      await vi.advanceTimersByTimeAsync(15_000)
      await outcome
    } finally {
      vi.useRealTimers()
    }
  })
})
