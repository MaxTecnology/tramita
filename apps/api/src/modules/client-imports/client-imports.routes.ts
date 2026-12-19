import type { FastifyInstance } from 'fastify'
import { verifyJWT } from '@/middlewares/verifyJWT'
import { requireRole } from '@/middlewares/requireRole'
import { organizationRateLimit } from '@/plugins/rate-limit'
import { getTemplate } from './client-imports.service'

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

export async function clientImportsRoutes(app: FastifyInstance) {
  app.addHook('preHandler', verifyJWT)
  app.addHook('preHandler', requireRole('ORG_ADMIN', 'ORG_MANAGER'))

  app.get('/template', {
    config: { rateLimit: organizationRateLimit(30, '1 hour', 'import-template') },
  }, async (request, reply) => {
    const file = await getTemplate(request.user.organizationId!)
    return reply
      .header('Content-Type', XLSX)
      .header('Content-Disposition', 'attachment; filename="modelo-importacao-clientes.xlsx"')
      .send(file)
  })
}
