import type { FastifyInstance } from 'fastify'
import multipart from '@fastify/multipart'
import { multipartOptions } from '@/lib/multipart-limits'
import { verifyJWT } from '@/middlewares/verifyJWT'
import { requireRole } from '@/middlewares/requireRole'
import { checkSubscription } from '@/middlewares/checkSubscription'
import { organizationRateLimit } from '@/plugins/rate-limit'
import { readUpload } from '@/lib/read-upload'
import { AppError } from '@/errors/AppError'
import { MAX_IMPORT_FILE_BYTES } from '@/modules/client-imports/client-imports.routes'
import { actorFrom } from '@/modules/audit/actor-from'
import { confirmImport, createPreview, getCatalogTemplate, getImport, listImports } from './template-imports.service'
import { importIdParamsSchema } from './template-imports.schema'

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

// Spreadsheet import of recurring tasks and OS models: admins only (it writes the office's catalog)
export async function templateImportsRoutes(app: FastifyInstance) {
  await app.register(multipart, multipartOptions(MAX_IMPORT_FILE_BYTES))
  app.addHook('preHandler', verifyJWT)
  app.addHook('preHandler', requireRole('ORG_ADMIN'))

  app.get('/template', {
    config: { rateLimit: organizationRateLimit(30, '1 hour', 'catalog-import-template') },
  }, async (request, reply) => {
    const file = await getCatalogTemplate(request.user.organizationId!)
    return reply
      .header('Content-Type', XLSX)
      .header('Content-Disposition', 'attachment; filename="modelo-importacao-tarefas-os.xlsx"')
      .send(file)
  })

  app.post('/', {
    preHandler: [checkSubscription],
    config: { rateLimit: organizationRateLimit(10, '1 hour', 'catalog-import-upload') },
  }, async (request, reply) => {
    const { upload } = await readUpload(request, { maxBytes: MAX_IMPORT_FILE_BYTES })
    if (upload.mimeType !== XLSX) throw new AppError(422, 'Envie o modelo em .xlsx')
    const view = await createPreview(request.user.organizationId!, request.user.sub, upload.filename, upload.buffer)
    return reply.status(201).send(view)
  })

  app.get('/', async (request) => listImports(request.user.organizationId!))

  app.post('/:id/confirm', {
    preHandler: [checkSubscription],
    config: { rateLimit: organizationRateLimit(10, '1 hour', 'catalog-import-confirm') },
  }, async (request) => {
    const params = importIdParamsSchema.safeParse(request.params)
    if (!params.success) throw new AppError(404, 'Importação não encontrada')
    return confirmImport(params.data.id, request.user.organizationId!, actorFrom(request))
  })

  app.get('/:id', async (request) => {
    const params = importIdParamsSchema.safeParse(request.params)
    if (!params.success) throw new AppError(404, 'Importação não encontrada')
    return getImport(params.data.id, request.user.organizationId!)
  })
}
