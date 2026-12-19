import { mkdtempSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { vi } from 'vitest'
import { app } from '@/test/setup'
import { prisma } from '@/lib/prisma'
import { redis } from '@/lib/redis'
import { checkReadiness, recordWorkerHeartbeat, WORKER_HEARTBEAT_KEY } from './readiness'

afterEach(async () => {
  vi.restoreAllMocks()
  await redis.del(WORKER_HEARTBEAT_KEY)
})

const ready = () => app.inject({ method: 'GET', url: '/health/ready' })

describe('GET /health/ready (for an outside monitor)', () => {
  it('database, Redis and a worker beat in the last 2 minutes → 200 ok', async () => {
    await recordWorkerHeartbeat(redis)

    const res = await ready()

    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ status: 'ok', checks: { database: 'ok', redis: 'ok', worker: 'ok' } })
  })

  it('no worker beat → 503 naming the worker (notices, recurring tasks and imports are stopped)', async () => {
    const res = await ready()

    expect(res.statusCode).toBe(503)
    expect(res.json()).toEqual({ status: 'fail', checks: { database: 'ok', redis: 'ok', worker: 'parado' } })
  })

  it('database not answering → 503 naming the database', async () => {
    await recordWorkerHeartbeat(redis)
    vi.spyOn(prisma, '$queryRaw').mockRejectedValue(new Error('connection refused'))

    const res = await ready()

    expect(res.statusCode).toBe(503)
    expect(res.json().checks).toEqual({ database: 'falhou', redis: 'ok', worker: 'ok' })
  })

  it('Redis answering PING but hanging on the beat read → answers within the check limit, never hangs', async () => {
    vi.spyOn(redis, 'get').mockReturnValue(new Promise(() => {}))
    const started = Date.now()

    const result = await checkReadiness()

    expect(Date.now() - started).toBeLessThan(3_000)
    expect(result.status).toBe('fail')
    expect(result.checks).toMatchObject({ redis: 'ok', worker: 'falhou' })
  })

  it('the plain /health stays a liveness probe: 200 even with the worker stopped', async () => {
    expect((await app.inject({ method: 'GET', url: '/health' })).statusCode).toBe(200)
  })
})

describe('recordWorkerHeartbeat', () => {
  it('stores the beat in Redis with a 2-minute expiry and touches the file the container healthcheck reads', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'hb-')), 'worker-heartbeat')
    const before = Date.now()

    await recordWorkerHeartbeat(redis, file)

    expect(Number(await redis.get(WORKER_HEARTBEAT_KEY))).toBeGreaterThanOrEqual(before)
    expect(await redis.ttl(WORKER_HEARTBEAT_KEY)).toBeGreaterThan(100)
    expect(statSync(file).mtimeMs).toBeGreaterThanOrEqual(before - 1000)
  })
})
