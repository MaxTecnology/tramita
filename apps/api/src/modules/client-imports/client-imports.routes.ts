import type { FastifyInstance } from 'fastify'
import multipart from '@fastify/multipart'
import { multipartOptions } from '@/lib/multipart-limits'
import { verifyJWT } from '@/middlewares/verifyJWT'
import { requireRole } from '@/middlewares/requireRole'
import { checkSubscription } from '@/middlewares/checkSubscription'
import { organizationRateLimit } from '@/plugins/rate-limit'
import { readUpload } from '@/lib/read-upload'
import { AppError } from '@/errors/AppError'
import { confirmImport, createPreview, getErrorsFile, getImport, getTemplate, listImports } from './client-imports.service'
import { importIdParamsSchema } from './client-imports.schema'

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
export const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024

export async function clientImportsRoutes(app: FastifyInstance) {
  await app.register(multipart, multipartOptions(MAX_IMPORT_FILE_BYTES))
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

  app.post('/', {
    preHandler: [checkSubscription],
    config: { rateLimit: organizationRateLimit(10, '1 hour', 'import-upload') },
  }, async (request, reply) => {
    const { upload } = await readUpload(request, { maxBytes: MAX_IMPORT_FILE_BYTES })
    if (upload.mimeType !== XLSX) throw new AppError(422, 'Envie o modelo em .xlsx')
    const view = await createPreview(request.user.organizationId!, request.user.sub, upload.filename, upload.buffer)
    return reply.status(201).send(view)
  })

  app.get('/', async (request) => listImports(request.user.organizationId!))

  app.post('/:id/confirm', {
    preHandler: [checkSubscription],
    config: { rateLimit: organizationRateLimit(10, '1 hour', 'import-confirm') },
  }, async (request) => {
    const params = importIdParamsSchema.safeParse(request.params)
    if (!params.success) throw new AppError(404, 'Importação não encontrada')
    return confirmImport(params.data.id, request.user.organizationId!)
  })

  app.get('/:id/errors.xlsx', {
    config: { rateLimit: organizationRateLimit(30, '1 hour', 'import-errors') },
  }, async (request, reply) => {
    const params = importIdParamsSchema.safeParse(request.params)
    if (!params.success) throw new AppError(404, 'Importação não encontrada')
    const file = await getErrorsFile(params.data.id, request.user.organizationId!)
    return reply
      .header('Content-Type', XLSX)
      .header('Content-Disposition', 'attachment; filename="linhas-com-erro.xlsx"')
      .send(file)
  })

  app.get('/:id', async (request) => {
    const params = importIdParamsSchema.safeParse(request.params)
    if (!params.success) throw new AppError(404, 'Importação não encontrada')
    return getImport(params.data.id, request.user.organizationId!)
  })
}
