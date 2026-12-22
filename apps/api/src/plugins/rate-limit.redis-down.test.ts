import { describe, it, expect, afterEach } from 'vitest'
import { app } from '@/test/setup'
import { redis } from '@/lib/redis'
import { createTestOrg, createTestPlan, createTestUser, getAuthHeader } from '@/test/helpers'
import { REDIS_UNAVAILABLE } from './rate-limit'

// What ioredis answers when Redis cannot be reached (after maxRetriesPerRequest)
function unreachable(): Error {
  const err = new Error('Reached the max retries per request limit (which is 3).')
  Object.defineProperty(err, 'name', { value: 'MaxRetriesPerRequestError' })
  return err
}

// The limiter's counter is a Lua command defined on the shared client; it is swapped by hand and put back
const original: unknown = Reflect.get(redis, 'rateLimit')
afterEach(() => { Reflect.set(redis, 'rateLimit', original) })

function redisDown(): void {
  Reflect.set(redis, 'rateLimit', (...args: unknown[]) => {
    const callback = args[args.length - 1]
    if (typeof callback === 'function') callback(unreachable())
  })
}

describe('limite de requisições com o Redis fora', () => {
  it('spreadsheet imports and batch invites fail closed with 503 in Portuguese; other routes still answer', async () => {
    const org = await createTestOrg((await createTestPlan()).id)
    const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const auth = await getAuthHeader(admin.email, 'Test@1234')
    redisDown()

    for (const url of ['/clients/import/template', '/template-imports/template']) {
      const res = await app.inject({ method: 'GET', url, headers: { authorization: auth } })
      expect(res.statusCode).toBe(503)
      expect(res.json().message).toBe(REDIS_UNAVAILABLE)
    }
    const invites = await app.inject({ method: 'POST', url: '/client-users/invites/send-pending', headers: { authorization: auth }, payload: {} })
    expect(invites.statusCode).toBe(503)

    const clients = await app.inject({ method: 'GET', url: '/clients', headers: { authorization: auth } })
    expect(clients.statusCode).toBe(200)
  })
})
