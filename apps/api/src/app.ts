import './load-env'

import { buildApp } from '@/server'
import { bothDone, closeWithin, onShutdownSignal } from '@/lib/shutdown'
import { prisma } from '@/lib/prisma'
import { bullmqRedis, queueRedis, redis } from '@/lib/redis'
import { assertEnv } from '@/lib/env-check'

assertEnv('api')
const app = buildApp()

app.listen({ port: Number(process.env.PORT ?? 3000), host: '0.0.0.0' }, (err) => {
  if (err) {
    app.log.error(err)
    process.exit(1)
  }
})

// Deploy/restart: finish the requests in flight (open SSE streams are cut at the limit)
onShutdownSignal(async () => {
  const requests = await closeWithin([() => app.close()], 10_000)
  const connections = await closeWithin([() => queueRedis.quit(), () => bullmqRedis.quit(), () => redis.quit(), () => prisma.$disconnect()], 3_000)
  return bothDone(requests, connections)
})
