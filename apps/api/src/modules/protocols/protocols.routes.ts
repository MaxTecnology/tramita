// apps/api/src/modules/protocols/protocols.routes.ts
import type { FastifyInstance } from 'fastify'
import multipart from '@fastify/multipart'
import { multipartOptions } from '@/lib/multipart-limits'
import { verifyJWT } from '@/middlewares/verifyJWT'
import { requireRole } from '@/middlewares/requireRole'
import { staffScope, param } from '@/middlewares/staffScope'
import { checkSubscription } from '@/middlewares/checkSubscription'
import { AppError } from '@/errors/AppError'
import { readUpload, DEFAULT_MAX_UPLOAD_BYTES } from '@/lib/read-upload'
import { createProtocolSchema, listProtocolsQuerySchema, updateProtocolPaymentSchema, cancelProtocolSchema, unpaidGuidesQuerySchema } from './protocols.schema'
import { listUnpaidGuides, getUnpaidGuidesSummary } from './unpaid-guides.service'
import { replaceProtocolFile, updateProtocolPayment, cancelProtocol, protocolDeliveryTarget } from './protocol-office-actions'
import { checkDeliveryFile, type DeliveryCheck } from '@/modules/document-reader/delivery-check'
import { readMultipartField } from '@/lib/multipart-fields'
import {
  createProtocol, listProtocolsForOrg, listProtocolsForTask, getProtocolById,
  getProtocolsSummary, buildProtocolReceiptHtml,
} from './protocols.service'

const ORG_ROLES = ['ORG_ADMIN', 'ORG_MANAGER', 'ORG_MEMBER'] as const

const MAX_FILE_SIZE = DEFAULT_MAX_UPLOAD_BYTES

export async function protocolsRoutes(app: FastifyInstance) {
  await app.register(multipart, multipartOptions(MAX_FILE_SIZE))
  app.addHook('preHandler', verifyJWT)

  app.post('/tasks/:taskId/protocols', {
    preHandler: [requireRole(...ORG_ROLES), checkSubscription, staffScope((r) => ({ taskIds: param(r, 'taskId') }), 'write')],
  }, async (request, reply) => {
    const { taskId } = request.params as { taskId: string }
    const result = createProtocolSchema.safeParse(request.body)
    if (!result.success) throw new AppError(400, result.error.errors[0].message)
    const { dueDate, ...rest } = result.data
    return reply.status(201).send(
      await createProtocol(taskId, request.user.organizationId!, request.user.sub, {
        ...rest,
        dueDate: dueDate ? new Date(dueDate) : undefined,
      }),
    )
  })

  app.get('/tasks/:taskId/protocols', {
    preHandler: [requireRole(...ORG_ROLES), staffScope((r) => ({ taskIds: param(r, 'taskId') }), 'read')],
  }, async (request, reply) => {
    const { taskId } = request.params as { taskId: string }
    return reply.send(await listProtocolsForTask(taskId, request.user.organizationId!))
  })

  app.get('/protocols/summary', {
    preHandler: [requireRole(...ORG_ROLES)],
  }, async (request, reply) => {
    return reply.send(await getProtocolsSummary(request.user.organizationId!, { id: request.user.sub, role: request.user.role }))
  })

  // Before /protocols/:id so "unpaid" is never read as an id
  app.get('/protocols/unpaid/summary', {
    preHandler: [requireRole(...ORG_ROLES)],
  }, async (request, reply) => {
    return reply.send(await getUnpaidGuidesSummary(request.user.organizationId!, { id: request.user.sub, role: request.user.role }))
  })

  app.get('/protocols/unpaid', {
    preHandler: [requireRole(...ORG_ROLES)],
  }, async (request, reply) => {
    const result = unpaidGuidesQuerySchema.safeParse(request.query)
    if (!result.success) throw new AppError(400, result.error.errors[0].message)
    return reply.send(await listUnpaidGuides(request.user.organizationId!, { id: request.user.sub, role: request.user.role }, result.data))
  })

  app.get('/protocols', {
    preHandler: [requireRole(...ORG_ROLES)],
  }, async (request, reply) => {
    const result = listProtocolsQuerySchema.safeParse(request.query)
    const query = result.success ? result.data : {}
    return reply.send(await listProtocolsForOrg(request.user.organizationId!, { id: request.user.sub, role: request.user.role }, {
      status: query.status,
      clientId: query.clientId,
      from: query.from ? new Date(query.from) : undefined,
      to: query.to ? new Date(query.to) : undefined,
    }))
  })

  app.get('/protocols/:id', {
    preHandler: [requireRole(...ORG_ROLES), staffScope((r) => ({ protocolIds: param(r, 'id') }), 'read')],
  }, async (request, reply) => {
    const { id } = request.params as { id: string }
    return reply.send(await getProtocolById(id, request.user.organizationId!))
  })

  app.post('/protocols/:id/replace', {
    preHandler: [requireRole(...ORG_ROLES), checkSubscription],
  }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const { file, upload } = await readUpload(request)
    const organizationId = request.user.organizationId!

    // Same robot check as a delivery: replacing the file must not bypass it
    const target = await protocolDeliveryTarget(id, organizationId)
    const check: DeliveryCheck = target?.deliverableId
      ? await checkDeliveryFile(target.taskId, target.deliverableId, organizationId, upload)
      : { warnings: [], read: {} }
    if (check.blocked) throw new AppError(422, check.blocked)
    if (check.warnings.length > 0 && readMultipartField(file, 'acceptWarnings') !== 'true') {
      throw new AppError(409, `O robô encontrou divergências: ${check.warnings.join('; ')}`)
    }

    return reply.send(await replaceProtocolFile(
      id, organizationId, { id: request.user.sub, role: request.user.role },
      upload,
      { amount: readMultipartField(file, 'amount'), paymentDueDate: readMultipartField(file, 'paymentDueDate') },
      { warnings: check.warnings },
    ))
  })

  app.patch('/protocols/:id/payment', {
    preHandler: [requireRole(...ORG_ROLES), checkSubscription],
  }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const result = updateProtocolPaymentSchema.safeParse(request.body)
    if (!result.success) throw new AppError(400, result.error.errors[0].message)
    return reply.send(await updateProtocolPayment(id, request.user.organizationId!, { id: request.user.sub, role: request.user.role }, result.data))
  })

  app.post('/protocols/:id/cancel', {
    preHandler: [requireRole(...ORG_ROLES), checkSubscription],
  }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const result = cancelProtocolSchema.safeParse(request.body)
    if (!result.success) throw new AppError(400, result.error.errors[0].message)
    return reply.send(await cancelProtocol(id, request.user.organizationId!, { id: request.user.sub, role: request.user.role }, result.data.reason))
  })

  app.get('/protocols/:id/receipt', {
    preHandler: [requireRole(...ORG_ROLES), staffScope((r) => ({ protocolIds: param(r, 'id') }), 'read')],
  }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const protocol = await getProtocolById(id, request.user.organizationId!)
    reply.header('Content-Type', 'text/html; charset=utf-8')
    return reply.send(buildProtocolReceiptHtml(protocol))
  })
}
