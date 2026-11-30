import { afterEach, describe, expect, it, vi } from 'vitest'
import Fastify from 'fastify'
import corsPlugin from '@/plugins/cors'
import { appUrl } from './app-url'

afterEach(() => { vi.unstubAllEnvs() })

describe('endereço do app', () => {
  it('comes from APP_URL (no trailing slash), with the app subdomain as the default', () => {
    vi.stubEnv('APP_URL', 'https://app.exemplo.com.br/')
    expect(appUrl()).toBe('https://app.exemplo.com.br')
    vi.stubEnv('APP_URL', '')
    expect(appUrl()).toBe('https://app.tramita.autohubs.com.br')
  })

  it('in production the API answers the browser only from the app address', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('APP_URL', 'https://app.tramita.autohubs.com.br')
    const app = Fastify()
    await app.register(corsPlugin)
    app.get('/x', async () => ({ ok: true }))
    const ask = (origin: string) => app.inject({ method: 'OPTIONS', url: '/x', headers: { origin, 'access-control-request-method': 'GET' } })
    expect((await ask('https://app.tramita.autohubs.com.br')).headers['access-control-allow-origin']).toBe('https://app.tramita.autohubs.com.br')
    expect((await ask('https://tramita.autohubs.com.br')).headers['access-control-allow-origin']).toBeUndefined()
    expect((await ask('https://evil.example')).headers['access-control-allow-origin']).toBeUndefined()
    await app.close()
  })
})
