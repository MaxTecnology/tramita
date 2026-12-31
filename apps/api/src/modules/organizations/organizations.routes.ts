import type { FastifyInstance } from 'fastify'
import multipart from '@fastify/multipart'
import { organizationRateLimit } from '@/plugins/rate-limit'
import { AppError } from '@/errors/AppError'
import { prisma } from '@/lib/prisma'
import {
  listOrganizations, getOrganization, updateOrganization,
  register, listPublicPlans, getOrgSubscription, changePlan,
  createOrganizationByMaster,
} from '@/modules/organizations/organizations.service'
import { resetUserPassword } from '@/modules/users/users.service'
import {
  updateOrgSchema, registerOrgSchema, changePlanSchema, createOrgByMasterSchema,
} from '@/modules/organizations/organizations.schema'
import { verifyJWT } from '@/middlewares/verifyJWT'
import { requireRole } from '@/middlewares/requireRole'
import { checkSubscription } from '@/middlewares/checkSubscription'
import { multipartOptions } from '@/lib/multipart-limits'
import { readUpload } from '@/lib/read-upload'
import { getOfficeIdentity, LOGO_ACCEPT, LOGO_MAX_BYTES, removeOfficeLogo, saveOfficeLogo } from '@/modules/organizations/org-logo.service'

// ── /master/organizations/* ───────────────────────────────────────────────────
export async function masterOrgRoutes(app: FastifyInstance) {
  app.get('/', async (_req, reply) => reply.send(await listOrganizations()))

  app.get('/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    return reply.send(await getOrganization(id))
  })

  app.patch('/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    const result = updateOrgSchema.safeParse(request.body)
    if (!result.success) throw new AppError(400, result.error.errors[0].message)
    return reply.send(await updateOrganization(id, result.data))
  })

  app.post('/', async (request, reply) => {
    const result = createOrgByMasterSchema.safeParse(request.body)
    if (!result.success) throw new AppError(400, result.error.errors[0].message)
    return reply.status(201).send(await createOrganizationByMaster(result.data))
  })

  app.post('/:orgId/users/:userId/reset-password', async (request, reply) => {
    const { orgId, userId } = request.params as { orgId: string; userId: string }
    const user = await prisma.user.findFirst({ where: { id: userId, organizationId: orgId } })
    if (!user) throw new AppError(404, 'Usuário não encontrado nesta organização')
    return reply.send(await resetUserPassword(userId))
  })
}

// Read on each request (not cached at import), so tests can switch it
function isPublicSignupEnabled(): boolean {
  return process.env.PUBLIC_SIGNUP_ENABLED === 'true'
}

// ── /organizations/* (público, sem auth) ─────────────────────────────────────
export async function publicOrgRoutes(app: FastifyInstance) {
  app.get('/plans', async (_req, reply) => {
    return reply.send(await listPublicPlans())
  })

  // The office signs up alone only when PUBLIC_SIGNUP_ENABLED=true; by default AutoHubs creates it
  // (Master) and hands over the access, billed by Asaas or by direct agreement
  app.get('/signup-status', async (_req, reply) => reply.send({ enabled: isPublicSignupEnabled() }))

  app.post('/register', async (request, reply) => {
    if (!isPublicSignupEnabled()) throw new AppError(404, 'Cadastro indisponível')
    const result = registerOrgSchema.safeParse(request.body)
    if (!result.success) throw new AppError(400, result.error.errors[0].message)
    return reply.status(201).send(await register(result.data))
  })
}

// ── /org/* (ORG_ADMIN only) ───────────────────────────────────────────────────
export async function orgRoutes(app: FastifyInstance) {
  await app.register(multipart, multipartOptions(LOGO_MAX_BYTES))
  app.addHook('preHandler', verifyJWT)
  app.addHook('preHandler', requireRole('ORG_ADMIN'))

  app.get('/subscription', async (request, reply) => {
    return reply.send(await getOrgSubscription(request.user.organizationId!))
  })

  // Each change holds the office's lock while the billing answers, with a key shared by every office
  app.post('/subscription/change-plan', { config: { rateLimit: organizationRateLimit(10, '1 hour', 'change-plan', ['ORG_ADMIN']) } }, async (request, reply) => {
    const result = changePlanSchema.safeParse(request.body)
    if (!result.success) throw new AppError(400, result.error.errors[0].message)
    await changePlan(request.user.organizationId!, result.data.planId)
    return reply.status(204).send()
  })

  app.get('/logo', async (request, reply) => reply.send(await getOfficeIdentity(request.user.organizationId!)))

  app.post('/logo', { preHandler: [checkSubscription] }, async (request, reply) => {
    const { upload } = await readUpload(request, { maxBytes: LOGO_MAX_BYTES, accept: LOGO_ACCEPT })
    return reply.status(201).send(await saveOfficeLogo(request.user.organizationId!, upload))
  })

  app.delete('/logo', { preHandler: [checkSubscription] }, async (request, reply) => {
    await removeOfficeLogo(request.user.organizationId!)
    return reply.status(204).send()
  })
}
