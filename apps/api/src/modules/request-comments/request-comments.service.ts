// apps/api/src/modules/request-comments/request-comments.service.ts
import { prisma } from '@/lib/prisma'
import { AppError } from '@/errors/AppError'
import { publishOrgEvent } from '@/lib/sse'
import { enqueueNotification } from '@/lib/queue'
import { onRequestComment } from '@/modules/inbox/inbox-events'
import { assertClientActive } from '@/modules/clients/client-active'
import { canSeeTask, getClientAccessScope, getClientReadScope } from '@/modules/client-users/client-access'
import type { CreateRequestCommentBody } from './request-comments.schema'

interface CommentActor {
  // For role === 'CLIENT' this is a ClientUser id, not a Client id — resolving the actual
  // company always goes through getClientAccessScope, same convention as comments.service.ts.
  id: string
  role: string
  organizationId: string
}

const CAN_SEE_DELETED_CONTENT = new Set(['ORG_ADMIN', 'ORG_MANAGER'])

export async function listRequestComments(
  requestId: string,
  organizationId: string,
  role: string,
  clientUserId?: string,
) {
  // Falha fechado: CLIENT sem clientUserId nunca pode cair no `scope = null` abaixo e pular a
  // checagem de escopo mais adiante — hoje a rota sempre passa clientUserId quando role é
  // CLIENT, mas o service não deve depender disso pra se manter seguro.
  if (role === 'CLIENT' && !clientUserId) throw new AppError(404, 'Solicitação não encontrada')
  const scope = role === 'CLIENT' ? await getClientReadScope(clientUserId!) : null

  const request = await prisma.request.findFirst({ where: { id: requestId, organizationId } })
  if (!request) throw new AppError(404, 'Solicitação não encontrada')
  // Usuário do cliente só vê solicitação de departamento a que tem acesso naquela empresa.
  if (scope && !canSeeTask(scope, request.clientId, request.departmentId)) {
    throw new AppError(404, 'Solicitação não encontrada')
  }

  const comments = await prisma.requestComment.findMany({
    where: { requestId },
    orderBy: { createdAt: 'asc' },
    include: {
      user: { select: { id: true, name: true } },
      client: { select: { id: true, name: true } },
    },
  })

  const canSeeDeleted = CAN_SEE_DELETED_CONTENT.has(role)

  return comments.map((c) => {
    if (!c.deletedAt) return c
    return {
      ...c,
      content: null,
      ...(canSeeDeleted ? { deletedContent: c.content } : {}),
    }
  })
}

export async function createRequestComment(
  requestId: string,
  data: CreateRequestCommentBody,
  actor: CommentActor,
) {
  const isClient = actor.role === 'CLIENT'
  const scope = isClient ? await getClientAccessScope(actor.id) : null

  const request = await prisma.request.findFirst({
    where: { id: requestId, organizationId: actor.organizationId },
    include: { client: { select: { name: true } } },
  })
  if (!request) throw new AppError(404, 'Solicitação não encontrada')
  if (isClient && !canSeeTask(scope!, request.clientId, request.departmentId)) {
    throw new AppError(404, 'Solicitação não encontrada')
  }

  if (!isClient) await assertClientActive(request.clientId)

  const comment = await prisma.requestComment.create({
    data: {
      content: data.content,
      requestId,
      authorType: isClient ? 'CLIENT' : 'USER',
      userId: isClient ? undefined : actor.id,
      clientId: isClient ? request.clientId : undefined,
    },
    include: {
      user: { select: { id: true, name: true } },
      client: { select: { id: true, name: true } },
    },
  })

  // Comentário do CLIENTE enquanto a solicitação está em NEEDS_INFO reabre a fila de triagem
  // automaticamente — comentário da equipe nunca reverte (ela pode responder livremente sem
  // tirar a request do estado de espera). updateMany com status no WHERE (em vez de update
  // incondicional guiado pela leitura em `request.status` acima) evita a corrida em que um
  // approve/reject concorrente já mudou o status real entre essa leitura e esta escrita —
  // o WHERE só casa se a request ainda estiver NEEDS_INFO no momento exato da escrita.
  if (isClient) {
    await prisma.request.updateMany({ where: { id: requestId, status: 'NEEDS_INFO' }, data: { status: 'PENDING' } })
  }

  await publishOrgEvent(actor.organizationId, { event: 'request:changed', data: {} })

  const authorName = isClient
    ? (comment.client?.name ?? 'Cliente')
    : (comment.user?.name ?? 'Colaborador')

  if (isClient) {
    // Notifica o responsável do departamento da solicitação. Sem fallback pra admins/gerentes:
    // todo departamento que atende o cliente tem responsável (I2).
    const recipientIds = (await prisma.clientAssignment.findMany({
      where: { clientId: request.clientId, departmentId: request.departmentId },
      select: { userId: true },
    })).map((a) => a.userId)

    await Promise.all(
      recipientIds.map((userId) =>
        enqueueNotification({
          event: 'REQUEST_COMMENT_ADDED',
          organizationId: actor.organizationId,
          recipientType: 'USER',
          userId,
          requestId,
          metadata: {
            requestTitle: request.title,
            commentText: data.content,
            commentAuthorName: authorName,
            clientName: request.client.name,
          },
        }),
      ),
    )
  } else {
    await enqueueNotification({
      event: 'REQUEST_COMMENT_ADDED',
      organizationId: actor.organizationId,
      clientId: request.clientId,
      requestId,
      metadata: {
        requestTitle: request.title,
        commentText: data.content,
        commentAuthorName: authorName,
      },
    })
  }

  const clientUserName = isClient
    ? (await prisma.clientUser.findUnique({ where: { id: actor.id }, select: { name: true } }))?.name ?? authorName
    : authorName
  await onRequestComment(requestId, isClient ? { clientUserId: actor.id, name: clientUserName } : { userId: actor.id, name: authorName }, data.content)

  return comment
}

export async function deleteRequestComment(id: string, actor: CommentActor) {
  const comment = await prisma.requestComment.findFirst({
    where: { id },
    include: { request: { select: { organizationId: true, clientId: true, departmentId: true } } },
  })
  // 404, não 403 — mesmo padrão de findFirst-escopado-por-organizationId usado no resto do
  // projeto (process-templates.service.ts, document-reader-models.service.ts): nunca revela pra um
  // actor de outra org que um comentário com esse id existe.
  if (!comment || comment.request.organizationId !== actor.organizationId) {
    throw new AppError(404, 'Comentário não encontrado')
  }

  if (actor.role === 'CLIENT') {
    const scope = await getClientAccessScope(actor.id)
    if (!canSeeTask(scope, comment.request.clientId, comment.request.departmentId)) {
      throw new AppError(404, 'Comentário não encontrado')
    }
  }

  // Already removed: only said to who may know the comment existed
  if (comment.deletedAt) throw new AppError(410, 'Comentário já foi removido')

  const isAuthor =
    (actor.role === 'CLIENT' && comment.clientId === comment.request.clientId) ||
    (actor.role !== 'CLIENT' && comment.userId === actor.id)
  const isAdmin = actor.role === 'ORG_ADMIN' || actor.role === 'ORG_MANAGER'

  if (!isAuthor && !isAdmin) throw new AppError(403, 'Sem permissão')

  await prisma.requestComment.update({
    where: { id },
    data: {
      deletedAt: new Date(),
      deletedBy: actor.role === 'CLIENT' ? comment.request.clientId : actor.id,
      deletedByType: actor.role === 'CLIENT' ? 'CLIENT' : 'USER',
    },
  })

  return { ok: true }
}
