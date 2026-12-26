import { afterEach, describe, expect, it, vi } from 'vitest'
import Fastify from 'fastify'
import corsPlugin from '@/plugins/cors'
import { appUrl } from './app-url'

afterEach(() => { vi.unstubAllEnvs() })

describe('endereço do app', () => {
  it('comes from APP_URL (no trailing slash), with the product address as the default', () => {
    vi.stubEnv('APP_URL', 'https://app.exemplo.com.br/')
    expect(appUrl()).toBe('https://app.exemplo.com.br')
    vi.stubEnv('APP_URL', '')
    expect(appUrl()).toBe('https://tramita.autohubs.com.br')
  })

  it('in production the API answers the browser only from the app: APP_URL, its address and the old one, still open in some tabs', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('APP_URL', 'https://homolog.exemplo.com.br')
    const app = Fastify()
    await app.register(corsPlugin)
    app.get('/x', async () => ({ ok: true }))
    const allowed = async (origin: string) =>
      (await app.inject({ method: 'OPTIONS', url: '/x', headers: { origin, 'access-control-request-method': 'GET' } })).headers['access-control-allow-origin']
    for (const origin of ['https://homolog.exemplo.com.br', 'https://tramita.autohubs.com.br', 'https://app.tramita.autohubs.com.br']) {
      expect(await allowed(origin)).toBe(origin)
    }
    for (const origin of ['https://evil.example', 'https://autohubs.com.br', 'https://docs.tramita.autohubs.com.br', 'http://tramita.autohubs.com.br', 'https://tramita.autohubs.com.br.evil.example']) {
      expect(await allowed(origin)).toBeUndefined()
    }
    await app.close()
  })
})
