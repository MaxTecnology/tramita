import Fastify from 'fastify'
import type { FastifyError } from 'fastify'
import corsPlugin from '@/plugins/cors'
import rateLimitPlugin, { isRedisUnavailable, REDIS_UNAVAILABLE } from '@/plugins/rate-limit'
import helmet from '@fastify/helmet'
import openapiPlugin from '@/plugins/openapi'
import { authRoutes } from '@/modules/auth/auth.routes'
import { masterRoutes } from '@/modules/master/index'
import { publicOrgRoutes, orgRoutes } from '@/modules/organizations/organizations.routes'
import { webhooksRoutes } from '@/modules/webhooks/webhooks.routes'
import { usersRoutes } from '@/modules/users/users.routes'
import { passwordLinksRoutes } from '@/modules/password-links/password-links.routes'
import { clientsRoutes } from '@/modules/clients/clients.routes'
import { boardsRoutes } from '@/modules/boards/boards.routes'
import { tasksRoutes } from '@/modules/tasks/tasks.routes'
import { commentsRoutes } from '@/modules/comments/comments.routes'
import { notificationsRoutes } from '@/modules/notifications/notifications.routes'
import { portalRoutes } from '@/modules/portal/portal.routes'
import { streamRoutes } from '@/modules/stream/stream.routes'
import { attachmentsRoutes } from '@/modules/attachments/attachments.routes'
import { taskDocumentsRoutes } from '@/modules/task-documents/task-documents.routes'
import { requestsRoutes } from '@/modules/requests/requests.routes'
import { requestCommentsRoutes } from '@/modules/request-comments/request-comments.routes'
import { protocolsRoutes } from '@/modules/protocols/protocols.routes'
import { dashboardRoutes } from '@/modules/dashboard/dashboard.routes'
import { departmentsRoutes } from '@/modules/departments/departments.routes'
import { municipalitiesRoutes } from '@/modules/municipalities/municipalities.routes'
import { holidaysRoutes } from '@/modules/holidays/holidays.routes'
import { osModelsRoutes } from '@/modules/os-models/os-models.routes'
import { osRoutes } from '@/modules/os/os.routes'
import { delayReasonsRoutes } from '@/modules/delay-reasons/delay-reasons.routes'
import { recurringTemplatesRoutes } from '@/modules/recurring-templates/recurring-templates.routes'
import { clientUsersRoutes } from '@/modules/client-users/client-users.routes'
import { clientImportsRoutes } from '@/modules/client-imports/client-imports.routes'
import { templateImportsRoutes } from '@/modules/template-imports/template-imports.routes'
import { processTemplatesRoutes } from '@/modules/process-templates/process-templates.routes'
import { slaRoutes } from '@/modules/sla/sla.routes'
import { documentReaderRoutes } from '@/modules/document-reader/document-reader.routes'
import { documentReaderModelsRoutes } from '@/modules/document-reader/document-reader-models.routes'
import { AppError } from '@/errors/AppError'
import { buildLoggerOptions } from '@/lib/log-redaction'
import { inboxRoutes } from '@/modules/inbox/inbox.routes'
import { approvalsRoutes, portalApprovalsRoutes } from '@/modules/approvals/approvals.routes'
import { checkReadiness } from '@/lib/readiness'
import { trustedProxy } from '@/lib/trusted-proxy'
import { isPartLimitError, TOO_MANY_PARTS } from '@/lib/multipart-limits'

export function buildApp() {
  const app = Fastify({
    logger: process.env.NODE_ENV === 'test' ? false : buildLoggerOptions(),
    trustProxy: trustedProxy,
  })

  // First: the OpenAPI collector must see every route registered after it
  app.register(openapiPlugin)
  app.register(corsPlugin)
  // Security headers on every answer (nosniff, frame, HSTS...). Same-site resources: the web is on the
  // same domain in production and on another port in development
  app.register(helmet, { crossOriginResourcePolicy: { policy: 'same-site' } })
  // No answer is kept by the browser, a proxy or the disk of the phone, where it would outlive the sign-out.
  // Files are not affected: they come from the storage, by signed link
  app.addHook('onRequest', async (_request, reply) => { reply.header('cache-control', 'no-store') })
  app.register(rateLimitPlugin)

  app.get('/health', { logLevel: 'silent' }, async () => ({ status: 'ok' }))
  app.get('/health/ready', { logLevel: 'silent' }, async (_request, reply) => {
    const readiness = await checkReadiness()
    return reply.status(readiness.status === 'ok' ? 200 : 503).send(readiness)
  })

  app.register(authRoutes, { prefix: '/auth' })
  app.register(masterRoutes, { prefix: '/master' })
  app.register(publicOrgRoutes, { prefix: '/organizations' })
  app.register(orgRoutes, { prefix: '/org' })
  app.register(webhooksRoutes, { prefix: '/webhooks' })
  app.register(passwordLinksRoutes, { prefix: '/auth/password' })
  app.register(usersRoutes, { prefix: '/users' })
  app.register(clientsRoutes, { prefix: '/clients' })
  app.register(clientImportsRoutes, { prefix: '/clients/import' })
  app.register(templateImportsRoutes, { prefix: '/template-imports' })
  app.register(boardsRoutes, { prefix: '/boards' })
  app.register(tasksRoutes)
  app.register(commentsRoutes)
  app.register(notificationsRoutes, { prefix: '/notifications' })
  app.register(portalRoutes, { prefix: '/portal' })
  app.register(streamRoutes)
  app.register(attachmentsRoutes)
  app.register(taskDocumentsRoutes)
  app.register(requestsRoutes, { prefix: '/requests' })
  app.register(requestCommentsRoutes)
  app.register(protocolsRoutes)
  app.register(dashboardRoutes, { prefix: '/dashboard' })
  app.register(departmentsRoutes, { prefix: '/departments' })
  app.register(holidaysRoutes, { prefix: '/holidays' })
  app.register(municipalitiesRoutes, { prefix: '/municipalities' })
  app.register(osModelsRoutes, { prefix: '/os-models' })
  app.register(osRoutes)
  app.register(delayReasonsRoutes)
  app.register(recurringTemplatesRoutes, { prefix: '/recurring-templates' })
  app.register(clientUsersRoutes, { prefix: '/client-users' })
  app.register(processTemplatesRoutes, { prefix: '/process-templates' })
  app.register(slaRoutes, { prefix: '/sla' })
  app.register(documentReaderRoutes)
  app.register(inboxRoutes, { prefix: '/notifications' })
  app.register(approvalsRoutes)
  app.register(portalApprovalsRoutes, { prefix: '/portal' })
  app.register(documentReaderModelsRoutes)

  app.setErrorHandler((error: FastifyError, _request, reply) => {
    if (error instanceof AppError) {
      return reply.status(error.statusCode).send({ message: error.message })
    }
    if (isPartLimitError(error)) {
      return reply.status(413).send({ message: TOO_MANY_PARTS })
    }
    if (isRedisUnavailable(error)) {
      app.log.error({ error: error.name }, 'redis unavailable')
      return reply.status(503).send({ message: REDIS_UNAVAILABLE })
    }
    if (error.statusCode) {
      return reply.status(error.statusCode).send({ message: error.message })
    }
    app.log.error(error)
    return reply.status(500).send({ message: 'Erro interno do servidor' })
  })

  return app
}
