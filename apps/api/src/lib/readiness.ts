import { utimes, writeFile } from 'node:fs/promises'
import type Redis from 'ioredis'
import { prisma } from '@/lib/prisma'
import { redis } from '@/lib/redis'
import { withTimeout } from '@/lib/timeout'

export const WORKER_HEARTBEAT_KEY = 'worker:heartbeat'
export const WORKER_HEARTBEAT_FILE = '/tmp/worker-heartbeat'
const HEARTBEAT_TTL_SECONDS = 120
const CHECK_TIMEOUT_MS = 2_000

// The worker beats every 30 s: Redis for the API's readiness check (an outside monitor alerts), the file
// for the worker container's own healthcheck (no Redis client in the healthcheck command)
export async function recordWorkerHeartbeat(client: Redis, file: string = WORKER_HEARTBEAT_FILE): Promise<void> {
  await client.set(WORKER_HEARTBEAT_KEY, String(Date.now()), 'EX', HEARTBEAT_TTL_SECONDS)
  const now = new Date()
  await utimes(file, now, now).catch(() => writeFile(file, ''))
}

type CheckResult = 'ok' | 'falhou' | 'parado'
export interface Readiness {
  status: 'ok' | 'fail'
  checks: { database: CheckResult; redis: CheckResult; worker: CheckResult }
}

async function check(work: () => Promise<unknown>): Promise<'ok' | 'falhou'> {
  try {
    await withTimeout(work(), CHECK_TIMEOUT_MS, 'readiness check timed out')
    return 'ok'
  } catch {
    return 'falhou'
  }
}

// Database, Redis and a recent worker beat. Not the container healthcheck (that stays /health): a
// Redis outage would only make Docker restart an API that is fine.
export async function checkReadiness(): Promise<Readiness> {
  const [database, redisCheck] = await Promise.all([
    check(() => prisma.$queryRaw`SELECT 1`),
    check(() => redis.ping()),
  ])
  let worker: CheckResult = 'falhou'
  if (redisCheck === 'ok') {
    // Same limit as the other checks: a Redis that answers PING and then hangs must not hang the monitor
    worker = await withTimeout(redis.get(WORKER_HEARTBEAT_KEY), CHECK_TIMEOUT_MS, 'readiness check timed out')
      .then((value): CheckResult => (value ? 'ok' : 'parado'), (): CheckResult => 'falhou')
  }
  const checks = { database, redis: redisCheck, worker }
  return { status: Object.values(checks).every((c) => c === 'ok') ? 'ok' : 'fail', checks }
}
