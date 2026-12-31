import { prisma } from '@/lib/prisma'
import { AppError } from '@/errors/AppError'
import { publishBoardEvent } from '@/lib/sse'
import { enqueueNotification } from '@/lib/queue'
import { onTaskComment } from '@/modules/inbox/inbox-events'
import { assertClientActive } from '@/modules/clients/client-active'
import { getClientAccessScope, getClientReadScope, canSeeTask } from '@/modules/client-users/client-access'
import type { CreateCommentBody } from './comments.schema'

interface CommentActor {
  // For role === 'CLIENT' this is a ClientUser id, not a Client id — a ClientUser
  // may have access to more than one company, so resolving the actual company
  // always goes through `getClientAccessScope`.
  id: string
  role: string
  organizationId: string
}

const CAN_SEE_DELETED_CONTENT = new Set(['ORG_ADMIN', 'ORG_MANAGER'])

export async function listComments(
  taskId: string,
  organizationId: string,
  role: string,
  clientUserId?: string,
) {
  // For CLIENT role, restrict to tasks whose board belongs to a client this ClientUser can access
  const scope = role === 'CLIENT' && clientUserId ? await getClientReadScope(clientUserId) : null
  const boardWhere = scope ? { organizationId, clientId: { in: scope.clientIds } } : { organizationId }

  const task = await prisma.task.findFirst({
    where: { id: taskId, column: { board: boardWhere } },
    include: { column: { include: { board: { select: { clientId: true } } } } },
  })
  if (!task) throw new AppError(404, 'Tarefa não encontrada')
  // Cliente nunca pode saber que uma tarefa não-visível ou fora do departamento a que tem
  // acesso existe, mesmo já sabendo o id dela (ex.: enumeração de board) — trata como "não
  // encontrada", igual verifyTaskAccess em task-documents.service.ts.
  if (scope && (!task.visibleToClient || !canSeeTask(scope, task.column.board.clientId, task.departmentId))) {
    throw new AppError(404, 'Tarefa não encontrada')
  }

  const comments = await prisma.comment.findMany({
    // The client never sees office-only notes
    where: { taskId, ...(scope ? { isInternal: false } : {}) },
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

export async function createComment(
  taskId: string,
  data: CreateCommentBody,
  actor: CommentActor,
) {
  const isClient = actor.role === 'CLIENT'
  const scope = isClient ? await getClientAccessScope(actor.id) : null

  // For CLIENT role, restrict to tasks whose board belongs to a client this ClientUser can access
  const boardWhere = scope
    ? { organizationId: actor.organizationId, clientId: { in: scope.clientIds } }
    : { organizationId: actor.organizationId }

  const task = await prisma.task.findFirst({
    where: { id: taskId, column: { board: boardWhere } },
    include: { column: { include: { board: { select: { id: true, clientId: true, client: { select: { name: true } } } } } } },
  })
  if (!task) throw new AppError(404, 'Tarefa não encontrada')
  const clientId = task.column.board.clientId
  // Mesmo gate de visibilidade/departamento de listComments: cliente não pode comentar (nem
  // saber que existe) uma tarefa não-visível ou fora do departamento a que tem acesso.
  if (isClient && (!task.visibleToClient || !canSeeTask(scope!, clientId, task.departmentId))) {
    throw new AppError(404, 'Tarefa não encontrada')
  }

  // Only the office writes internal notes
  const isInternal = !isClient && data.isInternal === true
  if (!isClient && !isInternal && task.visibleToClient) await assertClientActive(clientId)
  const comment = await prisma.comment.create({
    data: {
      content: data.content,
      isInternal,
      taskId,
      authorType: isClient ? 'CLIENT' : 'USER',
      userId: isClient ? undefined : actor.id,
      clientId: isClient ? clientId : undefined,
    },
    include: {
      user: { select: { id: true, name: true } },
      client: { select: { id: true, name: true } },
    },
  })

  await publishBoardEvent(task.column.board.id, {
    event: 'comment:added',
    data: { taskId, commentId: comment.id },
  })

  const authorName = isClient
    ? (comment.client?.name ?? 'Cliente')
    : (comment.user?.name ?? 'Colaborador')

  if (isClient) {
    // Cliente comentou → notifica o responsável do departamento da tarefa. Sem fallback pra
    // admins/gerentes: todo departamento que atende o cliente tem responsável (I2).
    const recipientIds = (await prisma.clientAssignment.findMany({
      where: { clientId, departmentId: task.departmentId },
      select: { userId: true },
    })).map((a) => a.userId)

    await Promise.all(
      recipientIds.map((userId) =>
        enqueueNotification({
          event: 'TASK_COMMENT_ADDED',
          taskId,
          organizationId: actor.organizationId,
          recipientType: 'USER',
          userId,
          metadata: {
            taskTitle: task.title,
            commentText: data.content,
            commentAuthorName: authorName,
            clientName: task.column.board.client.name,
          },
        }),
      ),
    )
  } else if (!isInternal) {
    // Collaborator commented → notify the client (an internal note stays in the office)
    await enqueueNotification({
      event: 'TASK_COMMENT_ADDED',
      taskId,
      organizationId: actor.organizationId,
      clientId: task.column.board.clientId,
      metadata: {
        taskTitle: task.title,
        commentText: data.content,
        commentAuthorName: authorName,
      },
    })
  }

  const clientUserName = isClient
    ? (await prisma.clientUser.findUnique({ where: { id: actor.id }, select: { name: true } }))?.name ?? authorName
    : authorName
  await onTaskComment(taskId, isClient ? { clientUserId: actor.id, name: clientUserName } : { userId: actor.id, name: authorName }, data.content, { internal: isInternal })

  return comment
}

export async function deleteComment(id: string, actor: CommentActor) {
  const comment = await prisma.comment.findFirst({
    where: { id },
    include: {
      task: {
        include: {
          column: {
            include: { board: { select: { organizationId: true, clientId: true } } },
          },
        },
      },
    },
  })
  // 404, não 403 — mesmo padrão de findFirst-escopado-por-organizationId usado no resto do
  // projeto: nunca revela pra um actor de outra org que um comentário com esse id existe.
  if (!comment || comment.task.column.board.organizationId !== actor.organizationId) {
    throw new AppError(404, 'Comentário não encontrado')
  }

  // For CLIENT role, also validate that this ClientUser has access to the board's client AND
  // to the task's department. 404, not 403: a ClientUser outside the scope must never learn
  // this comment exists (same "never reveal" rule as listComments/createComment).
  if (actor.role === 'CLIENT') {
    const scope = await getClientAccessScope(actor.id)
    if (comment.isInternal || !comment.task.visibleToClient || !canSeeTask(scope, comment.task.column.board.clientId, comment.task.departmentId)) {
      throw new AppError(404, 'Comentário não encontrado')
    }
  }

  // Already removed: only said to who may know the comment existed
  if (comment.deletedAt) throw new AppError(410, 'Comentário já foi removido')

  // A comment authored by "the client" is attributed to the company (clientId), not to a
  // single ClientUser — any ClientUser with access to that company counts as the author for
  // permission purposes (matches the pre-existing single-shared-login behavior).
  const isAuthor =
    (actor.role === 'CLIENT' && comment.clientId === comment.task.column.board.clientId) ||
    (actor.role !== 'CLIENT' && comment.userId === actor.id)
  const isAdmin = actor.role === 'ORG_ADMIN' || actor.role === 'ORG_MANAGER'

  if (!isAuthor && !isAdmin) throw new AppError(403, 'Sem permissão')

  await prisma.comment.update({
    where: { id },
    data: {
      deletedAt: new Date(),
      // Same rule as clientId on create: authorship for a CLIENT actor is attributed to the
      // company (Client.id), not the individual ClientUser.id.
      deletedBy: actor.role === 'CLIENT' ? comment.task.column.board.clientId : actor.id,
      deletedByType: actor.role === 'CLIENT' ? 'CLIENT' : 'USER',
    },
  })

  return { ok: true }
}

// Task of a comment (route-level scope check before deleting)
export async function getCommentTaskId(commentId: string): Promise<string | null> {
  return (await prisma.comment.findUnique({ where: { id: commentId }, select: { taskId: true } }))?.taskId ?? null
}
