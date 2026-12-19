import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import rateLimitPlugin, { importRateLimitKey, organizationRateLimit } from './rate-limit'
import { generateAccessToken } from '@/lib/jwt'

// A small budget to see the limit work: 2 per IP (no login), 3 per signed-in user
let app: FastifyInstance
const saved = { ip: process.env.RATE_LIMIT_MAX, user: process.env.RATE_LIMIT_USER_MAX }

beforeAll(async () => {
  process.env.RATE_LIMIT_MAX = '2'
  process.env.RATE_LIMIT_USER_MAX = '3'
  app = Fastify()
  await app.register(rateLimitPlugin)
  app.get('/ping', async () => ({ ok: true }))
  app.options('/ping', async () => ({}))
  await app.ready()
})
afterAll(async () => {
  await app.close()
  process.env.RATE_LIMIT_MAX = saved.ip
  process.env.RATE_LIMIT_USER_MAX = saved.user
})

const bearer = (sub: string) => `Bearer ${generateAccessToken({ sub, role: 'ORG_MEMBER', organizationId: 'org1' })}`
const hit = (headers: Record<string, string> = {}, method: 'GET' | 'OPTIONS' = 'GET') =>
  app.inject({ method, url: '/ping', headers, remoteAddress: '10.0.0.9' }).then((r) => r.statusCode)

describe('limite de requisições', () => {
  it('each signed-in person has their own budget, even behind the same IP (an office NAT)', async () => {
    const ana = [await hit({ authorization: bearer('ana') }), await hit({ authorization: bearer('ana') }), await hit({ authorization: bearer('ana') }), await hit({ authorization: bearer('ana') })]
    expect(ana).toEqual([200, 200, 200, 429])
    expect(await hit({ authorization: bearer('bia') })).toBe(200)
  })

  it('CORS preflights never count', async () => {
    for (let i = 0; i < 5; i++) expect(await hit({}, 'OPTIONS')).not.toBe(429)
  })

  it('without login (or with a forged token) the limit is per IP and tighter', async () => {
    const results = [await hit(), await hit({ authorization: 'Bearer forjado' }), await hit()]
    expect(results).toEqual([200, 200, 429])
  })
})

describe('limite por escritório (importação)', () => {
  // Counters live in Redis for an hour: a fresh office per run keeps reruns independent
  const org = `org-${Date.now()}`
  const token = (sub: string, role: 'ORG_ADMIN' | 'ORG_MANAGER' | 'ORG_MEMBER', organizationId = org) =>
    `Bearer ${generateAccessToken({ sub, role, organizationId })}`
  let orgApp: FastifyInstance
  const savedFactor = process.env.RATE_LIMIT_IMPORT_FACTOR

  beforeAll(async () => {
    process.env.RATE_LIMIT_IMPORT_FACTOR = '1'
    orgApp = Fastify()
    await orgApp.register(rateLimitPlugin)
    orgApp.get('/upload', { config: { rateLimit: organizationRateLimit(2, '1 hour', 'test-upload') } }, async () => ({ ok: true }))
    await orgApp.ready()
  })
  afterAll(async () => {
    await orgApp.close()
    process.env.RATE_LIMIT_IMPORT_FACTOR = savedFactor
  })

  const upload = (authorization?: string) =>
    orgApp.inject({ method: 'GET', url: '/upload', headers: authorization ? { authorization } : {}, remoteAddress: '10.0.0.7' }).then((r) => r.statusCode)

  it('admin and manager of the same office share one budget', async () => {
    expect([await upload(token('admin', 'ORG_ADMIN')), await upload(token('manager', 'ORG_MANAGER')), await upload(token('admin', 'ORG_ADMIN'))])
      .toEqual([200, 200, 429])
  })

  it('another role counts per person and does not spend the office budget', async () => {
    const other = `org-member-${Date.now()}`
    const member = `m-${Date.now()}`
    expect([await upload(token(member, 'ORG_MEMBER', other)), await upload(token(member, 'ORG_MEMBER', other)), await upload(token(member, 'ORG_MEMBER', other))])
      .toEqual([200, 200, 429])
    expect(await upload(token('a1', 'ORG_ADMIN', other))).toBe(200)
  })

  it('keys: office for admin/manager, person for other roles, ip without a valid token', () => {
    const req = (authorization?: string) => ({ headers: authorization ? { authorization } : {}, ip: '10.1.1.1' })
    expect(importRateLimitKey(req(token('u1', 'ORG_ADMIN', 'o1')), 'tag')).toBe('org:o1:tag')
    expect(importRateLimitKey(req(token('u2', 'ORG_MANAGER', 'o1')), 'tag')).toBe('org:o1:tag')
    expect(importRateLimitKey(req(token('u3', 'ORG_MEMBER', 'o1')), 'tag')).toBe('user:u3:tag')
    expect(importRateLimitKey(req('Bearer forjado'), 'tag')).toBe('ip:10.1.1.1:tag')
    expect(importRateLimitKey(req(), 'tag')).toBe('ip:10.1.1.1:tag')
  })

  it('multiplies max by RATE_LIMIT_IMPORT_FACTOR and refuses a bad factor', () => {
    process.env.RATE_LIMIT_IMPORT_FACTOR = '100'
    expect(organizationRateLimit(10, '1 hour', 't').max).toBe(1000)
    process.env.RATE_LIMIT_IMPORT_FACTOR = 'abc'
    expect(() => organizationRateLimit(10, '1 hour', 't')).toThrow(/RATE_LIMIT_IMPORT_FACTOR/)
    process.env.RATE_LIMIT_IMPORT_FACTOR = '1'
  })
})
