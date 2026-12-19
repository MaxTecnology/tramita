import { describe, it, expect } from 'vitest'
import type { FastifyRequest } from 'fastify'
import { actorFrom, USER_AGENT_MAX } from '@/modules/audit/actor-from'

function requestWith(userAgent: string | string[] | undefined): FastifyRequest {
  return {
    user: { sub: 'user-1', role: 'ORG_ADMIN' },
    ip: '10.0.0.1',
    headers: { 'user-agent': userAgent },
  } as Pick<FastifyRequest, 'user' | 'ip' | 'headers'> as FastifyRequest
}

describe('actorFrom', () => {
  it('keeps a normal user agent as is', () => {
    expect(actorFrom(requestWith('Mozilla/5.0')).userAgent).toBe('Mozilla/5.0')
  })

  // The header is client-controlled and goes into an audit row that is never deleted.
  it('cuts a huge user agent to USER_AGENT_MAX characters', () => {
    const actor = actorFrom(requestWith('a'.repeat(10_000)))
    expect(USER_AGENT_MAX).toBe(512)
    expect(actor.userAgent).toHaveLength(USER_AGENT_MAX)
  })

  it('records no user agent when the header is missing', () => {
    expect(actorFrom(requestWith(undefined)).userAgent).toBeNull()
  })
})
