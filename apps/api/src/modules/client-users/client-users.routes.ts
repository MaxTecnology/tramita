import type { FastifyInstance, FastifyRequest } from 'fastify'
import { verifyJWT } from '@/middlewares/verifyJWT'
import { requireRole } from '@/middlewares/requireRole'
import { checkSubscription } from '@/middlewares/checkSubscription'
import { AppError } from '@/errors/AppError'
import { createClientUserSchema, sendPendingInvitesSchema, updateClientUserSchema } from './client-users.schema'
import { organizationRateLimit } from '@/plugins/rate-limit'
import { actorFrom } from '@/modules/audit/actor-from'
import { inviteDailyLimit } from '@/modules/password-links/portal-invite-budget'
import { inviteAudienceSchema, inviteRunParamsSchema } from './invite-runs.schema'
import { cancelRun, currentRun, pauseRun, previewRun, resumeRun, startOrExtendRun } from './invite-runs.service'
import { enqueueRunSliceSafely } from './pending-invites.queue'
import { resendClientUserInvite } from '@/modules/password-links/password-links.service'
import { listClientUsers, getClientUserById, createClientUser, updateClientUser, deleteClientUser } from './client-users.service'

function runId(request: FastifyRequest): string {
  const params = inviteRunParamsSchema.safeParse(request.params)
  if (!params.success) throw new AppError(404, 'Envio de convites não encontrado')
  return params.data.id
}

export async function clientUsersRoutes(app: FastifyInstance) {
  app.addHook('preHandler', verifyJWT)
  app.addHook('preHandler', requireRole('ORG_ADMIN', 'ORG_MANAGER'))

  app.get('/', async (request, reply) => {
    return reply.send(await listClientUsers(request.user.organizationId!))
  })

  // Invites in batch: a run that goes on over the next business days until nobody is left
  app.post('/invites/runs', {
    preHandler: [checkSubscription],
    config: { rateLimit: organizationRateLimit(20, '1 hour', 'invites-runs') },
  }, async (request, reply) => {
    const audience = inviteAudienceSchema.safeParse(request.body ?? {})
    if (!audience.success) throw new AppError(400, audience.error.errors[0].message)
    const result = await startOrExtendRun(request.user.organizationId!, actorFrom(request), audience.data)
    if (result.run?.status === 'RUNNING') await enqueueRunSliceSafely(result.run.id)
    return reply.status(result.created ? 201 : 200).send(result)
  })

  // Same body as the creation: how many people it would reach and when. Changes nothing
  app.post('/invites/runs/preview', async (request, reply) => {
    const audience = inviteAudienceSchema.safeParse(request.body ?? {})
    if (!audience.success) throw new AppError(400, audience.error.errors[0].message)
    return reply.send(await previewRun(request.user.organizationId!, audience.data))
  })

  app.get('/invites/runs/current', async (request, reply) => reply.send({ run: await currentRun(request.user.organizationId!) }))

  // Pausing and cancelling only stop messages: allowed even with the subscription suspended
  app.post('/invites/runs/:id/pause', async (request, reply) => reply.send(await pauseRun(runId(request), request.user.organizationId!)))
  app.post('/invites/runs/:id/cancel', async (request, reply) => reply.send(await cancelRun(runId(request), request.user.organizationId!, actorFrom(request))))
  app.post('/invites/runs/:id/resume', { preHandler: [checkSubscription] }, async (request, reply) => {
    const run = await resumeRun(runId(request), request.user.organizationId!)
    await enqueueRunSliceSafely(run.id)
    return reply.send(run)
  })

  // TODO: remove after the 2026-12 deploy. Screens open since before it still call this one.
  app.post('/invites/send-pending', {
    preHandler: [checkSubscription],
    config: { rateLimit: organizationRateLimit(3, '1 hour', 'invites-send-pending') },
  }, async (request, reply) => {
    const result = sendPendingInvitesSchema.safeParse(request.body ?? {})
    if (!result.success) throw new AppError(400, result.error.errors[0].message)
    const { added, run } = await startOrExtendRun(request.user.organizationId!, actorFrom(request), result.data)
    if (run?.status === 'RUNNING') await enqueueRunSliceSafely(run.id)
    return reply.send({ queued: added, waiting: 0, dailyLimit: inviteDailyLimit() })
  })

  app.get('/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    return reply.send(await getClientUserById(id, request.user.organizationId!))
  })

  app.post('/', { preHandler: [checkSubscription] }, async (request, reply) => {
    const result = createClientUserSchema.safeParse(request.body)
    if (!result.success) throw new AppError(400, result.error.errors[0].message)
    return reply.status(201).send(await createClientUser(request.user.organizationId!, result.data))
  })

  app.patch('/:id', { preHandler: [checkSubscription] }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const result = updateClientUserSchema.safeParse(request.body)
    if (!result.success) throw new AppError(400, result.error.errors[0].message)
    return reply.send(await updateClientUser(id, request.user.organizationId!, result.data))
  })

  // Sends a new invite link (the previous one stops working)
  app.post('/:id/invite', { preHandler: [checkSubscription] }, async (request, reply) => {
    const { id } = request.params as { id: string }
    return reply.send(await resendClientUserInvite(id, request.user.organizationId!))
  })

  app.delete('/:id', { preHandler: [checkSubscription] }, async (request, reply) => {
    const { id } = request.params as { id: string }
    return reply.send(await deleteClientUser(id, request.user.organizationId!))
  })
}
