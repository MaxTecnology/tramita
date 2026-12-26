import { describe, it, expect, afterAll, beforeAll } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildApp } from '@/server'
import { trustedProxy } from '@/lib/trusted-proxy'

// The address a person is known by: login limits, protocol evidence and the audit trail use it
describe('client address behind the reverse proxy', () => {
  let server: FastifyInstance

  beforeAll(async () => {
    server = buildApp()
    server.get('/__ip', async (request) => ({ ip: request.ip }))
    await server.ready()
  })
  afterAll(async () => { await server.close() })

  async function seenIp(remoteAddress: string, forwardedFor?: string): Promise<string> {
    const res = await server.inject({
      method: 'GET', url: '/__ip', remoteAddress,
      headers: forwardedFor ? { 'x-forwarded-for': forwardedFor } : {},
    })
    return res.json<{ ip: string }>().ip
  }

  it.each(['10.0.1.7', '172.18.0.3', '192.168.10.2', '127.0.0.1', '::ffff:10.0.1.7', '::1', 'fd00::5'])(
    'takes the visitor address given by the proxy on the internal network (%s)', async (proxy) => {
      expect(await seenIp(proxy, '203.0.113.9')).toBe('203.0.113.9')
    })

  it('ignores addresses the visitor made up before the one the proxy added', async () => {
    expect(await seenIp('10.0.1.7', '198.51.100.1, 203.0.113.9')).toBe('203.0.113.9')
    expect(await seenIp('10.0.1.7', '198.51.100.1, 10.9.9.9')).toBe('10.9.9.9')
  })

  it.each(['198.51.100.77', '172.32.0.1', '11.0.0.1', '2001:db8::1'])(
    'does not believe the header from someone reaching the API directly (%s)', async (direct) => {
      expect(await seenIp(direct, '203.0.113.9')).toBe(direct)
    })

  it('uses the connection address without the header', async () => {
    expect(await seenIp('10.0.1.7')).toBe('10.0.1.7')
  })

  // Node reports no address once the visitor hangs up; reading request.ip then must not break the request
  it('trusts nothing, without failing, when the connection is already gone', () => {
    expect(trustedProxy(undefined, 0)).toBe(false)
    expect(trustedProxy('unknown', 0)).toBe(false)
  })
})
