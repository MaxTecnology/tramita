import type { FastifyInstance } from 'fastify'
import { AppError } from '@/errors/AppError'
import { forgotPasswordSchema, inspectLinkSchema, usePasswordLinkSchema } from './password-links.schema'
import { inspectPasswordLink, linkValidity, requestPasswordReset, usePasswordLink } from './password-links.service'
import { enqueuePasswordReset } from './password-reset.queue'
import { enqueueInviteRenewal } from './invite-renewal.queue'

// Public: nobody is signed in here. Each route has its own per-IP budget, tighter than the global one.
function perMinute(): number {
  const value = Number(process.env.RATE_LIMIT_PASSWORD_MAX ?? 10)
  return Number.isInteger(value) && value > 0 ? value : 10
}
const limited = { config: { rateLimit: { max: perMinute, timeWindow: '1 minute' } } }

export async function passwordLinksRoutes(app: FastifyInstance) {
  // Public: the login pages show it before anyone is signed in (no secret, only two numbers)
  app.get('/link-validity', limited, async (_request, reply) => reply.send(linkValidity()))

  app.post('/forgot', limited, async (request, reply) => {
    const result = forgotPasswordSchema.safeParse(request.body)
    if (!result.success) throw new AppError(400, result.error.errors[0].message)
    // Same answer for any e-mail; the lookup and the sending happen in the worker
    if (await requestPasswordReset(result.data.email, request.ip)) await enqueuePasswordReset(result.data.email)
    return reply.status(202).send({ message: 'Se o e-mail estiver cadastrado, enviamos um link para criar uma nova senha.' })
  })

  // The token goes in the body, never in the path: request logs and the proxy's access log keep paths
  app.post('/token/inspect', limited, async (request, reply) => {
    const result = inspectLinkSchema.safeParse(request.body)
    if (!result.success) throw new AppError(410, 'Este link não vale mais. Peça um novo link.')
    return reply.send(await inspectPasswordLink(result.data.token))
  })

  // Always the same answer: it never says whether the link existed or whose it was
  app.post('/token/renew', limited, async (request, reply) => {
    const result = inspectLinkSchema.safeParse(request.body)
    if (result.success) await enqueueInviteRenewal(result.data.token)
    return reply.status(202).send({ message: 'Se este convite ainda puder ser renovado, enviamos um novo link para o seu e-mail.' })
  })

  app.post('/token', limited, async (request, reply) => {
    const result = usePasswordLinkSchema.safeParse(request.body)
    if (!result.success) throw new AppError(400, result.error.errors[0].message)
    return reply.send(await usePasswordLink(result.data.token, result.data.password))
  })
}
