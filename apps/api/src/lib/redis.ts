import Redis from 'ioredis'

const REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:6379'

export const redis = new Redis(REDIS_URL, {
  maxRetriesPerRequest: 3,
  lazyConnect: true,
})

// Producers (the API adding jobs): give up after one retry, so a request never waits forever on a
// Redis that is down. Not offline-queue-free: BullMQ needs Redis up when a queue is created then.
export const queueRedis = new Redis(REDIS_URL, {
  maxRetriesPerRequest: 1,
})

// BullMQ requires maxRetriesPerRequest: null for blocking commands (BRPOP) — workers only
export const bullmqRedis = new Redis(REDIS_URL, {
  maxRetriesPerRequest: null,
  enableReadyCheck: false,
})
