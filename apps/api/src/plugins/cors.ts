import fp from 'fastify-plugin'
import cors from '@fastify/cors'
import type { FastifyInstance } from 'fastify'
import { appUrl } from '@/lib/app-url'

export default fp(async function (app: FastifyInstance) {
  await app.register(cors, {
    // Production: only the app (APP_URL); elsewhere any origin (local dev, previews)
    origin: process.env.NODE_ENV === 'production' ? [appUrl()] : true,
    credentials: true,
  })
})
