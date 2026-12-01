import type { FastifyInstance } from 'fastify'
import { AppError } from '@/errors/AppError'
import { forgotPasswordSchema, inspectLinkSchema, usePasswordLinkSchema } from './password-links.schema'
import { inspectPasswordLink, requestPasswordReset, usePasswordLink } from './password-links.service'

// Public: nobody is signed in here. Each route has its own per-IP budget, tighter than the global one.
function perMinute(): number {
  const value = Number(process.env.RATE_LIMIT_PASSWORD_MAX ?? 10)
  return Number.isInteger(value) && value > 0 ? value : 10
}
const limited = { config: { rateLimit: { max: perMinute, timeWindow: '1 minute' } } }

export async function passwordLinksRoutes(app: FastifyInstance) {
  app.post('/forgot', limited, async (request, reply) => {
    const result = forgotPasswordSchema.safeParse(request.body)
    if (!result.success) throw new AppError(400, result.error.errors[0].message)
    const work = await requestPasswordReset(result.data.email, request.ip)
    // Same answer for any e-mail; the lookup and the sending happen after it
    if (work) {
      setImmediate(() => {
        work().catch((err: unknown) => request.log.error({ err }, 'password reset delivery failed'))
      })
    }
    return reply.status(202).send({ message: 'Se o e-mail estiver cadastrado, enviamos um link para criar uma nova senha.' })
  })

  // The token goes in the body, never in the path: request logs and the proxy's access log keep paths
  app.post('/token/inspect', limited, async (request, reply) => {
    const result = inspectLinkSchema.safeParse(request.body)
    if (!result.success) throw new AppError(410, 'Este link não vale mais. Peça um novo link.')
    return reply.send(await inspectPasswordLink(result.data.token))
  })

  app.post('/token', limited, async (request, reply) => {
    const result = usePasswordLinkSchema.safeParse(request.body)
    if (!result.success) throw new AppError(400, result.error.errors[0].message)
    return reply.send(await usePasswordLink(result.data.token, result.data.password))
  })
}
