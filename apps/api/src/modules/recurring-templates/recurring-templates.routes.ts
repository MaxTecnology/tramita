import type { FastifyInstance } from 'fastify'
import { actorFrom } from '@/modules/audit/actor-from'
import { verifyJWT } from '@/middlewares/verifyJWT'
import { requireRole } from '@/middlewares/requireRole'
import { checkSubscription } from '@/middlewares/checkSubscription'
import { AppError } from '@/errors/AppError'
import { organizationRateLimit } from '@/plugins/rate-limit'
import { getStaffScope } from '@/modules/staff-scope/staff-scope'
import {
  createTemplateSchema,
  updateTemplateSchema,
  createAssignmentSchema,
  assignmentsQuerySchema,
  updateAssignmentSchema,
  bulkGenerateSchema,
  bulkRegenerateSchema,
  generationRuleSchema,
  previewRuleSchema,
  skipOccurrencesSchema,
} from './recurring-templates.schema'
import {
  listTemplates,
  getTemplateById,
  createTemplate,
  updateTemplate,
  deleteTemplate,
  listAssignments,
  createAssignment,
  updateAssignment,
  deleteAssignment,
  listGenerationLog,
  generateBulkForTemplate,
  getFailedGenerations,
  regenerateBulkForTemplate,
} from './recurring-templates.service'
import { batchIdParamsSchema, batchSchema, clientParamsSchema } from './batches.schema'
import { createBatch, getBatch, listBatches, listClientRecurrences, previewBatch } from './batches.service'
import { enqueueOfficeSafely } from './batches.queue'
import { previewTaskUpdatesSchema, startTaskUpdatesSchema } from './task-updates.schema'
import { previewTaskUpdates, startTaskUpdates } from './task-updates.service'
import { getGenerationDay, getMissingOccurrences, previewGenerationRule, setGenerationDay, skipOccurrences } from './generation-rule'

export async function recurringTemplatesRoutes(app: FastifyInstance) {
  app.addHook('preHandler', verifyJWT)

  // Leitura liberada pra qualquer role da org — é o "Tipo de tarefa" da tela de Tarefas
  // (Tasks.tsx), lista só nome/config, nunca dado de cliente. Mutação continua ORG_ADMIN-only
  // (ver nota abaixo sobre o addHook).
  app.get('/', {
    preHandler: [requireRole('ORG_ADMIN', 'ORG_MANAGER', 'ORG_MEMBER')],
  }, async (request, reply) => {
    return reply.send(await listTemplates(request.user.organizationId!))
  })

  app.get('/failed-generations', {
    preHandler: [requireRole('ORG_ADMIN', 'ORG_MANAGER')],
  }, async (request, reply) => {
    return reply.send(await getFailedGenerations(request.user.organizationId!, await getStaffScope(request)))
  })

  app.get('/missing', {
    preHandler: [requireRole('ORG_ADMIN', 'ORG_MANAGER')],
  }, async (request, reply) => {
    return reply.send(await getMissingOccurrences(request.user.organizationId!, undefined, await getStaffScope(request)))
  })

  app.get('/generation-rule', {
    preHandler: [requireRole('ORG_ADMIN', 'ORG_MANAGER')],
  }, async (request, reply) => {
    return reply.send({ day: await getGenerationDay(request.user.organizationId!) })
  })

  app.get('/:id', {
    preHandler: [requireRole('ORG_ADMIN', 'ORG_MANAGER')],
  }, async (request, reply) => {
    const { id } = request.params as { id: string }
    return reply.send(await getTemplateById(id, request.user.organizationId!))
  })

  app.get('/:id/assignments', {
    preHandler: [requireRole('ORG_ADMIN', 'ORG_MANAGER')],
  }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const query = assignmentsQuerySchema.safeParse(request.query)
    if (!query.success) throw new AppError(400, query.error.errors[0].message)
    return reply.send(await listAssignments(id, request.user.organizationId!, query.data.q, await getStaffScope(request)))
  })

  app.get('/:id/generation-log', {
    preHandler: [requireRole('ORG_ADMIN', 'ORG_MANAGER')],
  }, async (request, reply) => {
    const { id } = request.params as { id: string }
    return reply.send(await listGenerationLog(id, request.user.organizationId!, await getStaffScope(request)))
  })

  // Nota: `requireRole('ORG_ADMIN')` é passado explicitamente no preHandler de cada rota de
  // mutação abaixo (em vez de um `app.addHook` global após as rotas de leitura acima) porque
  // hooks registrados via `addHook` no Fastify se aplicam a TODAS as rotas do mesmo contexto de
  // encapsulamento, inclusive as declaradas antes do addHook — confirmado empiricamente. Um
  // `addHook('preHandler', requireRole('ORG_ADMIN'))` aqui bloquearia também os GETs acima pra
  // ORG_MANAGER/ORG_MEMBER, quebrando a leitura liberada pretendida. Ver mesmo padrão em
  // process-templates.routes.ts.
  const adminOnly = [requireRole('ORG_ADMIN')]

  app.get('/by-client/:clientId', { preHandler: adminOnly }, async (request, reply) => {
    const result = clientParamsSchema.safeParse(request.params)
    if (!result.success) throw new AppError(404, 'Cliente não encontrado')
    return reply.send(await listClientRecurrences(result.data.clientId, request.user.organizationId!))
  })

  app.get('/batches', { preHandler: adminOnly }, async (request, reply) => {
    return reply.send(await listBatches(request.user.organizationId!))
  })

  app.get('/batches/:id', { preHandler: adminOnly }, async (request, reply) => {
    const result = batchIdParamsSchema.safeParse(request.params)
    if (!result.success) throw new AppError(404, 'Lote não encontrado')
    return reply.send(await getBatch(result.data.id, request.user.organizationId!))
  })

  app.post('/batches/preview', { preHandler: [...adminOnly, checkSubscription] }, async (request, reply) => {
    const result = batchSchema.safeParse(request.body)
    if (!result.success) throw new AppError(400, result.error.errors[0].message)
    return reply.send(await previewBatch(request.user.organizationId!, result.data))
  })

  app.post('/batches', { preHandler: [...adminOnly, checkSubscription] }, async (request, reply) => {
    const result = batchSchema.safeParse(request.body)
    if (!result.success) throw new AppError(400, result.error.errors[0].message)
    const batch = await createBatch(request.user.organizationId!, result.data, actorFrom(request))
    await enqueueOfficeSafely(request.user.organizationId!)
    return reply.status(202).send(batch)
  })

  // Takes the template, as it is now, to the tasks already created: preview, then a batch
  app.post('/:id/task-updates/preview', {
    preHandler: [...adminOnly, checkSubscription], config: { rateLimit: organizationRateLimit(60, '1 minute', 'task-updates-preview') },
  }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const result = previewTaskUpdatesSchema.safeParse(request.body)
    if (!result.success) throw new AppError(400, result.error.errors[0].message)
    return reply.send(await previewTaskUpdates(id, request.user.organizationId!, result.data))
  })

  app.post('/:id/task-updates', {
    preHandler: [...adminOnly, checkSubscription], config: { rateLimit: organizationRateLimit(20, '1 minute', 'task-updates') },
  }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const result = startTaskUpdatesSchema.safeParse(request.body)
    if (!result.success) throw new AppError(400, result.error.errors[0].message)
    const batch = await startTaskUpdates(id, request.user.organizationId!, result.data, actorFrom(request))
    await enqueueOfficeSafely(request.user.organizationId!)
    return reply.status(202).send(batch)
  })

  app.put('/generation-rule', { preHandler: [...adminOnly, checkSubscription] }, async (request, reply) => {
    const result = generationRuleSchema.safeParse(request.body)
    if (!result.success) throw new AppError(400, result.error.errors[0].message)
    return reply.send(await setGenerationDay(request.user.organizationId!, result.data.day, actorFrom(request)))
  })

  app.post('/generation-rule/preview', { preHandler: [...adminOnly, checkSubscription] }, async (request, reply) => {
    const result = previewRuleSchema.safeParse(request.body)
    if (!result.success) throw new AppError(400, result.error.errors[0].message)
    return reply.send(await previewGenerationRule(request.user.organizationId!, result.data))
  })

  app.post('/occurrences/skip', { preHandler: [...adminOnly, checkSubscription] }, async (request, reply) => {
    const result = skipOccurrencesSchema.safeParse(request.body)
    if (!result.success) throw new AppError(400, result.error.errors[0].message)
    return reply.send(await skipOccurrences(request.user.organizationId!, result.data, actorFrom(request)))
  })

  app.post('/', { preHandler: [...adminOnly, checkSubscription] }, async (request, reply) => {
    const result = createTemplateSchema.safeParse(request.body)
    if (!result.success) throw new AppError(400, result.error.errors[0].message)
    return reply.status(201).send(await createTemplate(request.user.organizationId!, result.data))
  })

  app.patch('/:id', { preHandler: [...adminOnly, checkSubscription] }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const result = updateTemplateSchema.safeParse(request.body)
    if (!result.success) throw new AppError(400, result.error.errors[0].message)
    return reply.send(await updateTemplate(id, request.user.organizationId!, result.data))
  })

  app.delete('/:id', { preHandler: [...adminOnly, checkSubscription] }, async (request, reply) => {
    const { id } = request.params as { id: string }
    return reply.send(await deleteTemplate(id, request.user.organizationId!))
  })

  app.post('/:id/assignments', { preHandler: [...adminOnly, checkSubscription] }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const result = createAssignmentSchema.safeParse(request.body)
    if (!result.success) throw new AppError(400, result.error.errors[0].message)
    return reply.status(201).send(await createAssignment(id, request.user.organizationId!, result.data))
  })

  app.patch('/:id/assignments/:assignmentId', { preHandler: [...adminOnly, checkSubscription] }, async (request, reply) => {
    const { id, assignmentId } = request.params as { id: string; assignmentId: string }
    const result = updateAssignmentSchema.safeParse(request.body)
    if (!result.success) throw new AppError(400, result.error.errors[0].message)
    return reply.send(await updateAssignment(id, assignmentId, request.user.organizationId!, result.data))
  })

  app.delete('/:id/assignments/:assignmentId', { preHandler: [...adminOnly, checkSubscription] }, async (request, reply) => {
    const { id, assignmentId } = request.params as { id: string; assignmentId: string }
    return reply.send(await deleteAssignment(id, assignmentId, request.user.organizationId!))
  })

  app.post('/:id/assignments/bulk-generate', { preHandler: [...adminOnly, checkSubscription] }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const result = bulkGenerateSchema.safeParse(request.body)
    if (!result.success) throw new AppError(400, result.error.errors[0].message)
    return reply.send(
      await generateBulkForTemplate(id, request.user.organizationId!, result.data.dueMonth, result.data.assignmentIds, result.data.duePeriod),
    )
  })

  app.post('/:id/assignments/bulk-regenerate', { preHandler: [...adminOnly, checkSubscription] }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const result = bulkRegenerateSchema.safeParse(request.body)
    if (!result.success) throw new AppError(400, result.error.errors[0].message)
    return reply.send(
      await regenerateBulkForTemplate(id, request.user.organizationId!, result.data.dueMonth, result.data.assignmentIds, actorFrom(request)),
    )
  })
}
