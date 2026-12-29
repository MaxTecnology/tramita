import { prisma } from '@/lib/prisma'
import { AppError } from '@/errors/AppError'
import { dropMoreDocumentsNotice, enqueueNotification } from '@/lib/queue'
import { onTaskAssigned, onTaskBlocked, onTaskCompleted, onTaskMoved, onTasksCreated } from '@/modules/inbox/inbox-events'
import { assertNoPendingApproval } from '@/modules/approvals/approval-gate'
import { publishBoardEvent } from '@/lib/sse'
import { assertDepartmentBelongsToOrg } from '@/modules/departments/departments.service'
import { recalculateTaskStatus, notifyIfBlocked, notifyIfCompleted } from '@/modules/task-documents/task-documents.service'
import { Prisma, type TaskStatus } from '@prisma/client'
import { resolveCompletedAt } from '@/lib/task-completion'
import { retryOnDeadlock } from '@/lib/tx-retry'
import type { CreateTaskBody, UpdateTaskBody, MoveTaskBody, ListTasksQuery } from './tasks.schema'
import { assertDepartmentServesClient, lockClients } from '@/modules/clients/client-coverage'
import { syncProtocolsForTask } from '@/modules/protocols/protocol-from-deliverable'
import { actorScope, taskWhere, mineTaskWhere, actableTaskIds } from '@/modules/staff-scope/staff-scope'
import { assertReleased, afterStatusChange, deadlineInfo, releaseIfFree, syncProcessCompletion } from '@/modules/os/os-deadline.service'
import { warnDaysFor } from '@/modules/os/os-list.service'
import { loadHolidaySet } from '@/modules/holidays/holidays.service'
import type { HolidaySet } from '@/lib/business-days'
import { planDelayReasonsOnFinish, applyDelayReasons, type FinishPlan } from '@/modules/delay-reasons/delay-reasons.service'
import { assertActiveStaffUser } from '@/modules/users/assert-staff-user'
import { recordAudit, toAuditActor } from '@/modules/audit/audit.service'
import { assertStaffSees } from '@/middlewares/staffScope'
import type { StaffScope } from '@/modules/staff-scope/staff-scope'
import { assertClientActive } from '@/modules/clients/client-active'
import { isTaskPristine, lockTask, lockTaskForPristineCheck } from './task-pristine'
import { assertDisregardReason } from './task-reason'
import { assertCanTouchDisregarded, assertReconsiderReason, previousPlace, NOT_DISREGARDED } from './task-reconsider'

export interface Actor {
  id: string
  type: 'user' | 'client'
  // Role at the time of the action. Checks made with it fail closed: undefined means no permission.
  role?: string
  ip?: string | null
  userAgent?: string | null
}

const DEFAULT_LIST_TASKS_LIMIT = 200
const MAX_LIST_TASKS_LIMIT = 500

// Called BEFORE $transaction to avoid incompatible tx type
export async function resolveActorName(actorId: string, actorType: 'user' | 'client'): Promise<string> {
  if (actorType === 'user') {
    const u = await prisma.user.findUnique({ where: { id: actorId }, select: { name: true } })
    return u?.name ?? 'Unknown'
  }
  const c = await prisma.client.findUnique({ where: { id: actorId }, select: { name: true } })
  return c?.name ?? 'Unknown'
}

const CLOSED_STATUSES = ['DONE', 'DISREGARDED']

function isReopening(from: string, to: string): boolean {
  return CLOSED_STATUSES.includes(from) && !CLOSED_STATUSES.includes(to)
}

const CHANGED_MEANWHILE = 'A tarefa mudou enquanto você editava. Atualize a tela e tente de novo.'

// Disregarding and reconsidering always say why (422 otherwise); other status changes don't ask.
function statusReason(from: string, to: string, reason: string | undefined): string | undefined {
  if (from === to) return undefined
  if (to === 'DISREGARDED') return assertDisregardReason(reason)
  if (from === 'DISREGARDED') return assertReconsiderReason(reason)
  return undefined
}

// The task as it really is, read after lockTask: every decision about its state starts from here.
function readLockedTask(tx: Prisma.TransactionClient, id: string) {
  return tx.task.findUniqueOrThrow({
    where: { id },
    select: {
      title: true, description: true, competence: true, recurringTemplateId: true,
      status: true, priority: true, assigneeId: true, departmentId: true, visibleToClient: true, completedAt: true, releasedAt: true,
      column: { select: { id: true, title: true, boardId: true, statusEffect: true } },
    },
  })
}

// A disregarded recurring task that gave its place to another does not come back while that one exists: the
// client would have two of the same month
async function assertNotReplaced(tx: Prisma.TransactionClient, id: string): Promise<void> {
  const other = await tx.task.findUnique({ where: { replacesTaskId: id }, select: { title: true } })
  if (other) throw new AppError(409, `Essa tarefa foi substituída por outra ("${other.title}"). Continue pela nova.`)
}

// Disregards inside the transaction of what takes its place; the task is already locked. The audit
// (recordStatusAudit) is left to the caller: it goes last
export async function disregardInTx(tx: Prisma.TransactionClient, taskId: string, rawReason: string | undefined, actor: Actor, actorName: string) {
  const reason = assertDisregardReason(rawReason)
  const before = await readLockedTask(tx, taskId)
  if (CLOSED_STATUSES.includes(before.status)) throw new AppError(409, 'Essa tarefa já foi concluída ou desconsiderada')
  await tx.task.update({ where: { id: taskId }, data: { status: 'DISREGARDED', completedAt: resolveCompletedAt(before.status, 'DISREGARDED', new Date()) } })
  await tx.taskHistory.create({
    data: { taskId, action: 'status_changed', fromValue: before.status, toValue: 'DISREGARDED', reason, actorType: actor.type, actorId: actor.id, actorName },
  })
  return { title: before.title, from: before.status, reason }
}

// Disregard/reconsider go to the audit trail. Last statement of the transaction.
export async function recordStatusAudit(
  tx: Prisma.TransactionClient,
  actor: Actor,
  actorName: string,
  e: { organizationId: string; task: { id: string; title: string }; clientId: string; from: string; to: string; reason: string },
) {
  const disregarding = e.to === 'DISREGARDED'
  await recordAudit(tx, toAuditActor(actor, actorName), {
    organizationId: e.organizationId,
    action: disregarding ? 'task.disregarded' : 'task.reconsidered',
    entityType: 'task',
    entityId: e.task.id,
    clientId: e.clientId,
    summary: `${actorName} ${disregarding ? 'desconsiderou' : 'reconsiderou'} a tarefa "${e.task.title}"`,
    reason: e.reason,
    changes: { status: [e.from, e.to] },
  })
}

async function verifyColumnBelongsToOrg(columnId: string, organizationId: string) {
  const column = await prisma.column.findFirst({
    where: { id: columnId },
    include: { board: { select: { id: true, organizationId: true, clientId: true } } },
  })
  if (!column || column.board.organizationId !== organizationId) {
    throw new AppError(404, 'Coluna não encontrada')
  }
  return column
}

async function verifyTaskBelongsToOrg(taskId: string, organizationId: string) {
  const task = await prisma.task.findFirst({
    where: { id: taskId },
    include: {
      column: {
        include: { board: { select: { id: true, organizationId: true, clientId: true } } },
      },
    },
  })
  if (!task || task.column.board.organizationId !== organizationId) {
    throw new AppError(404, 'Tarefa não encontrada')
  }
  return task
}

export async function createTask(
  columnId: string,
  organizationId: string,
  data: CreateTaskBody,
  actor: Actor,
  opts: { fromRequestId?: string } = {},
) {
  const column = await verifyColumnBelongsToOrg(columnId, organizationId)
  if (data.departmentId) await assertDepartmentBelongsToOrg(data.departmentId, organizationId)
  await assertActiveStaffUser(organizationId, data.assigneeId)
  const departmentId = data.departmentId
  const actorName = await resolveActorName(actor.id, actor.type)

  const task = await prisma.$transaction(async (tx) => {
    // Coverage checked under the client lock: an admin unserving this department at the same
    // instant either commits first (this is refused) or waits for this task to exist (and is refused)
    await lockClients(tx, [column.board.clientId])
    await assertClientActive(column.board.clientId, tx)
    const departmentResponsibleId = await assertDepartmentServesClient(tx, column.board.clientId, data.departmentId)
    const position = await tx.task.count({ where: { columnId } })

    const created = await tx.task.create({
      data: {
        title: data.title,
        description: data.description,
        priority: data.priority,
        // No assignee chosen → the department's responsible for this client (never orphaned)
        assigneeId: data.assigneeId ?? departmentResponsibleId,
        dueDate: data.dueDate ? new Date(data.dueDate) : undefined,
        tags: data.tags,
        departmentId,
        position,
        columnId,
        creatorId: actor.id,
      },
    })

    await tx.taskHistory.create({
      data: {
        taskId: created.id,
        action: 'created',
        toValue: data.title,
        actorType: actor.type,
        actorId: actor.id,
        actorName,
      },
    })

    return created
  })

  await enqueueNotification({
    event: 'TASK_CREATED',
    taskId: task.id,
    organizationId,
    clientId: column.board.clientId,
    metadata: { taskTitle: task.title },
  })
  await onTasksCreated([task.id], actorName, opts)
  // Recurring generation (system) fills every month: only a person handing work over rings the bell
  if (actor.type === 'user') await onTaskAssigned(task.id, { userId: actor.id, name: actorName })

  await publishBoardEvent(column.board.id, {
    event: 'task:created',
    data: { taskId: task.id, columnId, title: task.title },
  })

  return task
}

// Puts the task at `index` of the column (past the end = last) and renumbers the column 0..n, so the
// board order is the one the person dropped. `taskId` null only renumbers (the column it left).
async function placeInColumn(tx: Prisma.TransactionClient, columnId: string, taskId: string | null, index: number): Promise<void> {
  const others = await tx.task.findMany({
    where: { columnId, ...(taskId ? { id: { not: taskId } } : {}) },
    orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
    select: { id: true, position: true },
  })
  const ids = others.map((t) => t.id)
  if (taskId) ids.splice(Math.min(index, ids.length), 0, taskId)
  const current = new Map(others.map((t) => [t.id, t.position]))
  for (const [position, id] of ids.entries()) {
    if (current.get(id) !== position) await tx.task.update({ where: { id }, data: { position } })
  }
}

export async function moveTask(
  taskId: string,
  organizationId: string,
  data: MoveTaskBody,
  actor: Actor,
) {
  const task = await verifyTaskBelongsToOrg(taskId, organizationId)
  const toColumn = await verifyColumnBelongsToOrg(data.columnId, organizationId)
  if (toColumn.board.id !== task.column.board.id) {
    throw new AppError(400, 'A tarefa só pode ser movida dentro do mesmo processo')
  }
  const actorName = await resolveActorName(actor.id, actor.type)
  // Reasons for a late finish are asked before the lock (they read a lot); if the task turns out to be
  // finishing only after the lock (someone reopened it meanwhile), it asks to try again.
  const finishing = (status: string) => toColumn.statusEffect === 'DONE' && status !== 'DONE'
  const plannedFinish = task.column.id !== data.columnId && finishing(task.status)
  const delayPlan: FinishPlan = plannedFinish ? await planDelayReasonsOnFinish(taskId, organizationId, data) : {}

  // Everything that depends on the task's state is decided from `before`, read with the task locked.
  // Two drags in the same column can deadlock (each renumbers the other's card): Postgres aborts one, retried.
  const result = await retryOnDeadlock(() => prisma.$transaction(async (tx) => {
    await lockTask(tx, taskId)
    const before = await readLockedTask(tx, taskId)
    // Same column: only the order changes — no status, history nor notice to the client
    if (before.column.id === data.columnId) {
      await placeInColumn(tx, data.columnId, taskId, data.position)
      return { reordered: true as const }
    }

    const nextStatus = toColumn.statusEffect !== 'NONE' ? toColumn.statusEffect : before.status
    const statusChanges = nextStatus !== before.status
    // A disregarded card only leaves its column through the admin; leaving DISREGARDED is reconsidering
    if (before.status === 'DISREGARDED') {
      assertCanTouchDisregarded(actor)
      if (statusChanges) await assertNotReplaced(tx, taskId)
    }
    const reason = statusReason(before.status, statusChanges ? nextStatus : before.status, data.reason)
    // An OS waiting for another one stays where it was born until released
    await assertReleased(taskId, tx)
    if (finishing(before.status) && !plannedFinish) throw new AppError(409, CHANGED_MEANWHILE)
    // Tarefa concluída pode ter ficado num departamento que deixou de atender o cliente — reabrir ali
    // criaria uma tarefa aberta invisível pro cliente (I5).
    if (isReopening(before.status, nextStatus)) {
      await lockClients(tx, [task.column.board.clientId])
      await assertDepartmentServesClient(tx, task.column.board.clientId, before.departmentId)
    }
    if (finishing(before.status)) await assertNoPendingApproval(tx, taskId)
    const completedAt = resolveCompletedAt(before.status, nextStatus, new Date())

    await tx.task.update({
      where: { id: taskId },
      data: { columnId: data.columnId, status: nextStatus, completedAt },
    })
    await placeInColumn(tx, data.columnId, taskId, data.position)
    await placeInColumn(tx, before.column.id, null, 0)
    const updated = await tx.task.findUniqueOrThrow({ where: { id: taskId } })

    await tx.taskHistory.create({
      data: {
        taskId,
        action: 'moved_to',
        fromValue: before.column.title,
        toValue: toColumn.title,
        fromColumnId: before.column.id,
        toColumnId: toColumn.id,
        actorType: actor.type,
        actorId: actor.id,
        actorName,
      },
    })

    // Correção: moveTask mudava status via Column.statusEffect sem nunca gravar status_changed,
    // só moved_to — reconstruir "quando ficou DONE/BLOCKED" a partir disso exigiria saber o
    // statusEffect da coluna NO MOMENTO (pode ter sido reconfigurado depois). Unifica com
    // updateTask: toda mudança de status real grava status_changed, independente do caminho.
    if (statusChanges) {
      await tx.taskHistory.create({
        data: {
          taskId,
          action: 'status_changed',
          fromValue: before.status,
          toValue: nextStatus,
          reason,
          actorType: actor.type,
          actorId: actor.id,
          actorName,
        },
      })
    }

    if (reason) await recordStatusAudit(tx, actor, actorName, { organizationId, task: updated, clientId: task.column.board.clientId, from: before.status, to: nextStatus, reason })
    return { reordered: false as const, before, updated, nextStatus }
  }, AUDITED_TX))

  if (result.reordered) {
    await publishBoardEvent(task.column.board.id, {
      event: 'task:moved',
      data: { taskId, fromColumn: data.columnId, toColumn: data.columnId, position: data.position },
    })
    return prisma.task.findUniqueOrThrow({ where: { id: taskId } })
  }
  const { before, updated: updatedTask, nextStatus } = result
  const fromColumn = before.column
  // A task that was disregarded comes back without notices to the client (it was hidden from the portal)
  const quiet = before.status === 'DISREGARDED'

  // Coluna configurada pra notificar (via Template de OS) manda mesmo se o toggle global
  // "Tarefa movida" da org estiver desligado — é uma escolha explícita por coluna, não o
  // aviso genérico de qualquer movimentação. forceChannels bypassa o gate de evento no worker
  // (channels sozinho só restringe, nunca força — ver notification.worker.ts).
  if (!quiet) await enqueueNotification({
    event: 'TASK_MOVED',
    taskId,
    organizationId,
    clientId: toColumn.board.clientId,
    forceChannels: toColumn.notifyClient ? ['WHATSAPP', 'EMAIL'] : undefined,
    metadata: { taskTitle: task.title, fromColumn: fromColumn.title, toColumn: toColumn.title },
  })

  // Finished before (by its status, or by itself): already told then
  await notifyIfCompleted(updatedTask, before.status, nextStatus, toColumn.board.clientId, organizationId, actorName, { bell: false })

  if (!quiet) await notifyIfBlocked(taskId, before.status, nextStatus, toColumn.board.clientId, organizationId, before.visibleToClient, { bell: false })
  if (finishing(before.status)) await applyDelayReasons(taskId, delayPlan, { id: actor.id, name: actorName })
  await afterStatusChange(taskId, before.status, nextStatus, actor.type === 'user' ? { id: actor.id, name: actorName } : null)

  await publishBoardEvent(toColumn.board.id, {
    event: 'task:moved',
    data: { taskId, fromColumn: fromColumn.id, toColumn: data.columnId, position: data.position },
  })

  // Documentos configurados na coluna de destino (via Template de OS) — cria os
  // TaskDocumentRequirement que ainda não existem pra essa tarefa (evita duplicar se ela
  // passar pela mesma coluna mais de uma vez).
  const columnDocs = await prisma.columnDocument.findMany({ where: { columnId: data.columnId } })
  if (columnDocs.length > 0) {
    const existingNames = new Set(
      (await prisma.taskDocumentRequirement.findMany({ where: { taskId }, select: { name: true } }))
        .map((d) => d.name),
    )
    const toCreate = columnDocs.filter((d) => !existingNames.has(d.name))
    if (toCreate.length > 0) {
      const basePosition = await prisma.taskDocumentRequirement.count({ where: { taskId } })
      await prisma.taskDocumentRequirement.createMany({
        data: toCreate.map((d, i) => ({ taskId, name: d.name, position: basePosition + i })),
      })
      // Recalcula DEPOIS do statusEffect da coluna já ter sido aplicado acima — um conjunto de
      // documentos genuinamente bloqueante precisa vencer um status como STARTED, não o contrário.
      await recalculateTaskStatus(taskId, { bell: false })
      const now = await prisma.task.findUniqueOrThrow({ where: { id: taskId } })
      // Already stopped before the move: nothing above told the client of these documents
      if (!quiet && before.status === 'BLOCKED' && nextStatus === 'BLOCKED' && now.status === 'BLOCKED' && now.visibleToClient) {
        await enqueueNotification({ event: 'TASK_BLOCKED', organizationId, clientId: toColumn.board.clientId, taskId, metadata: {} })
        await dropMoreDocumentsNotice('TASK_BLOCKED', { organizationId, taskId })
      }
      if (!quiet) await ringMove({ from: before.status, to: now.status, asksDocuments: now.status === 'BLOCKED' })
      return now
    }
  }

  if (!quiet) await ringMove({ from: before.status, to: nextStatus, asksDocuments: false })
  return updatedTask

  // One action, one ring in the client's bell: the most important news
  async function ringMove({ from, to, asksDocuments }: { from: TaskStatus; to: TaskStatus; asksDocuments: boolean }) {
    if (asksDocuments || (to === 'BLOCKED' && from !== 'BLOCKED')) return onTaskBlocked(taskId)
    if (to === 'DISREGARDED') return
    // A recurring one rings later, with the others finished in a row
    if (to === 'DONE' && from !== 'DONE') return task.recurringTemplateId ? undefined : onTaskCompleted(taskId, actorName)
    return onTaskMoved(taskId, toColumn, organizationId, actorName)
  }
}

// Todo cliente com pelo menos uma Tarefa Recorrente vinculada precisa de uma "casa" pra essas
// tarefas existirem no banco — não porque o usuário vê ou gerencia esse board (ele nunca aparece
// em nenhuma tela), mas porque toda a lógica de escopo por departamento do portal do cliente
// (comments/attachments/task-documents/notification worker) resolve a empresa de uma tarefa via
// task.column.board.clientId. Criar essa cadeia uma vez por cliente é mais barato do que refatorar
// essa cadeia inteira pra aceitar Task sem coluna.
export async function ensureRecurringSystemBoard(clientId: string, organizationId: string) {
  const find = () => prisma.board.findFirst({
    where: { clientId, organizationId, type: 'RECURRING_SYSTEM' },
    include: { columns: true },
  })
  const existing = await find()
  if (existing) return existing.columns[0] ? existing : addRecurringColumn(existing.id)
  try {
    return await createRecurringSystemBoard(clientId, organizationId)
  } catch (err) {
    // Another generation created it first (unique per client, partial index) — use that one
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      const winner = await find()
      if (winner) return winner.columns[0] ? winner : addRecurringColumn(winner.id)
    }
    throw err
  }
}

// A recurring board without its column (should not happen) gets it back; a second board is never made
async function addRecurringColumn(boardId: string) {
  await prisma.column.create({ data: { boardId, title: 'Recorrentes', position: 0, statusEffect: 'NONE' } })
  return prisma.board.findUniqueOrThrow({ where: { id: boardId }, include: { columns: true } })
}

function createRecurringSystemBoard(clientId: string, organizationId: string) {
  return prisma.board.create({
    data: {
      title: 'Tarefas Recorrentes (sistema)',
      organizationId,
      clientId,
      type: 'RECURRING_SYSTEM',
      isActive: true,
      columns: { create: [{ title: 'Recorrentes', position: 0, statusEffect: 'NONE' }] },
    },
    include: { columns: true },
  })
}

// Board of the client's standalone OS (service orders), created on the first one. Columns anchor the
// status like the Tarefas screen: open, in progress, blocked, done.
export async function ensureServiceSystemBoard(clientId: string, organizationId: string) {
  const find = () => prisma.board.findFirst({
    where: { clientId, organizationId, type: 'SERVICE_SYSTEM' },
    include: { columns: true },
  })
  const existing = await find()
  if (existing) return existing
  try {
    return await createServiceSystemBoard(clientId, organizationId)
  } catch (err) {
    // Another request created it first (unique per client, partial index) — use that one
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      const winner = await find()
      if (winner) return winner
    }
    throw err
  }
}

function createServiceSystemBoard(clientId: string, organizationId: string) {
  return prisma.board.create({
    data: {
      title: 'Ordens de Serviço (sistema)',
      organizationId,
      clientId,
      type: 'SERVICE_SYSTEM',
      isActive: true,
      columns: {
        create: [
          { title: 'Abertas', position: 0, statusEffect: 'OPEN' },
          { title: 'Em andamento', position: 1, statusEffect: 'STARTED' },
          { title: 'Com impedimento', position: 2, statusEffect: 'BLOCKED' },
          { title: 'Concluídas', position: 3, statusEffect: 'DONE' },
        ],
      },
    },
    include: { columns: true },
  })
}

// The card follows a status set by hand (drawer, Tarefas): done goes to the board's done column;
// reopening one that sits in the done (or disregarded) column takes it to the column of that status, or
// the first open one.
async function columnForStatus(
  column: { id: string; boardId: string; statusEffect: string },
  status: string,
  db: Prisma.TransactionClient = prisma,
): Promise<{ id: string; title: string } | null> {
  const columns = await db.column.findMany({ where: { boardId: column.boardId }, orderBy: { position: 'asc' }, select: { id: true, title: true, statusEffect: true } })
  if (status === 'DONE') {
    if (column.statusEffect === 'DONE') return null
    return columns.find((c) => c.statusEffect === 'DONE') ?? null
  }
  const closed = ['DONE', 'DISREGARDED']
  if (!closed.includes(column.statusEffect) || status === 'DISREGARDED') return null
  return columns.find((c) => c.statusEffect === status) ?? columns.find((c) => !closed.includes(c.statusEffect)) ?? null
}

// Recurring tasks can be deleted and created again from the template: what a person wrote on one has to count
// as movement, or it would be lost without a word
function editedDetails(before: Awaited<ReturnType<typeof readLockedTask>>, data: UpdateTaskBody): string[] {
  const competence = data.competence ? new Date(data.competence).getTime() : data.competence
  return [
    data.title !== undefined && data.title !== before.title && 'título',
    data.description !== undefined && (data.description || null) !== (before.description || null) && 'instruções',
    competence !== undefined && competence !== (before.competence?.getTime() ?? null) && 'competência',
    data.visibleToClient !== undefined && data.visibleToClient !== before.visibleToClient && 'visibilidade para o cliente',
  ].filter((name) => name !== false)
}

export async function updateTask(
  id: string,
  organizationId: string,
  data: UpdateTaskBody,
  actor: Actor,
) {
  const task = await verifyTaskBelongsToOrg(id, organizationId)
  const clientId = task.column.board.clientId
  // Fail fast on what doesn't depend on the task's state
  if (data.visibleToClient && !task.visibleToClient) await assertClientActive(clientId)
  if (data.assigneeId && data.assigneeId !== task.assigneeId) await assertActiveStaffUser(organizationId, data.assigneeId)
  if (data.departmentId) await assertDepartmentBelongsToOrg(data.departmentId, organizationId)

  // Tarefa recorrente: vencimento e meta são o prazo legal/interno que o motor de recorrência
  // calculou — editar aqui corromperia o controle que a tarefa existe pra garantir. Travado pra
  // todo mundo, sem exceção; quem precisar corrigir ajusta o template e gera de novo.
  if (task.recurringTemplateId && (data.dueDate !== undefined || data.targetDate !== undefined)) {
    throw new AppError(400, 'Vencimento e meta de uma tarefa recorrente não podem ser editados diretamente — ajuste o template de recorrência')
  }

  const actorName = await resolveActorName(actor.id, actor.type)
  // Reasons for a late finish are asked before the lock (they read a lot); if the task turns out to be
  // finishing only after the lock (someone reopened it meanwhile), it asks to try again.
  const finishing = (status: string) => data.status === 'DONE' && status !== 'DONE'
  const plannedFinish = finishing(task.status)
  const delayPlan: FinishPlan = plannedFinish ? await planDelayReasonsOnFinish(id, organizationId, data) : {}

  // Everything that depends on the task's state is decided from `before`, read with the task locked.
  // Retried on deadlock: finishing upgrades the lock (approval gate, FOR UPDATE) and can cross another tx.
  const { before, updated } = await retryOnDeadlock(() => prisma.$transaction(async (tx) => {
    await lockTask(tx, id)
    const before = await readLockedTask(tx, id)
    const statusChanges = data.status !== undefined && data.status !== before.status
    if (statusChanges && before.status === 'DISREGARDED') {
      assertCanTouchDisregarded(actor)
      await assertNotReplaced(tx, id)
    }
    const reason = statusReason(before.status, statusChanges ? data.status! : before.status, data.reason)
    if (statusChanges) await assertReleased(id, tx)
    if (finishing(before.status) && !plannedFinish) throw new AppError(409, CHANGED_MEANWHILE)

    const departmentChanges = data.departmentId !== undefined && data.departmentId !== before.departmentId
    if (departmentChanges) {
      await lockClients(tx, [clientId])
      await assertDepartmentServesClient(tx, clientId, data.departmentId!)
    } else if (data.status && isReopening(before.status, data.status)) {
      await lockClients(tx, [clientId])
      await assertDepartmentServesClient(tx, clientId, before.departmentId)
    }
    if (finishing(before.status)) await assertNoPendingApproval(tx, id)

    const historyEntries: Array<{ action: string; fromValue?: string; toValue?: string; reason?: string }> = []
    if (data.priority !== undefined && data.priority !== before.priority) {
      historyEntries.push({ action: 'priority_changed', fromValue: before.priority, toValue: data.priority })
    }
    if (statusChanges) {
      historyEntries.push({ action: 'status_changed', fromValue: before.status, toValue: data.status, reason })
    }
    if (data.assigneeId !== undefined && data.assigneeId !== before.assigneeId) {
      historyEntries.push({ action: 'assigned_to', fromValue: before.assigneeId ?? undefined, toValue: data.assigneeId ?? undefined })
    }
    if (departmentChanges) {
      historyEntries.push({ action: 'department_changed', fromValue: before.departmentId, toValue: data.departmentId })
    }

    const edited = before.recurringTemplateId ? editedDetails(before, data) : []
    if (edited.length > 0) historyEntries.push({ action: 'details_changed', toValue: edited.join(', ') })

    const completedAt = data.status !== undefined ? resolveCompletedAt(before.status, data.status, new Date()) : undefined
    const columnMove = statusChanges ? await columnForStatus(before.column, data.status!, tx) : null
    const result = await tx.task.update({
      where: { id },
      data: {
        title: data.title,
        description: data.description,
        priority: data.priority,
        status: data.status,
        completedAt,
        assigneeId: data.assigneeId,
        dueDate:
          data.dueDate === null ? null
          : data.dueDate !== undefined ? new Date(data.dueDate)
          : undefined,
        tags: data.tags,
        departmentId: data.departmentId,
        visibleToClient: data.visibleToClient,
        targetDate:
          data.targetDate === null ? null
          : data.targetDate !== undefined ? new Date(data.targetDate)
          : undefined,
        competence:
          data.competence === null ? null
          : data.competence !== undefined ? new Date(data.competence)
          : undefined,
        ...(columnMove ? { columnId: columnMove.id, position: await tx.task.count({ where: { columnId: columnMove.id } }) } : {}),
      },
    })
    if (columnMove) {
      await tx.taskHistory.create({
        data: {
          taskId: id, action: 'moved_to', fromValue: before.column.title, toValue: columnMove.title,
          fromColumnId: before.column.id, toColumnId: columnMove.id,
          actorType: actor.type, actorId: actor.id, actorName,
        },
      })
    }

    for (const entry of historyEntries) {
      await tx.taskHistory.create({
        data: {
          taskId: id,
          action: entry.action,
          fromValue: entry.fromValue,
          toValue: entry.toValue,
          reason: entry.reason,
          actorType: actor.type,
          actorId: actor.id,
          actorName,
        },
      })
    }

    if (reason) await recordStatusAudit(tx, actor, actorName, { organizationId, task: result, clientId, from: before.status, to: data.status!, reason })
    return { before, updated: result }
  }, AUDITED_TX))

  if (data.status !== undefined) {
    // Reconsidered: back without notices to the client
    if (before.status !== 'DISREGARDED') await notifyIfBlocked(id, before.status, data.status, clientId, organizationId, updated.visibleToClient)
    await notifyIfCompleted(updated, before.status, data.status, clientId, organizationId, actorName)
    if (finishing(before.status)) await applyDelayReasons(id, delayPlan, { id: actor.id, name: actorName })
    await afterStatusChange(id, before.status, data.status, actor.type === 'user' ? { id: actor.id, name: actorName } : null)
  }

  if (data.assigneeId && data.assigneeId !== before.assigneeId) {
    await onTaskAssigned(id, actor.type === 'user' ? { userId: actor.id, name: actorName } : { name: actorName })
  }

  // Task became visible to the client: deliveries already done turn into documents in the portal
  if (!before.visibleToClient && updated.visibleToClient) {
    await syncProtocolsForTask(id, { id: actor.id })
  }

  await publishBoardEvent(task.column.board.id, {
    event: 'task:updated',
    data: { taskId: id },
  })

  return updated
}

// "Reconsiderar" button: admin only, with a reason; the task goes back to the status and column it had
// before it was disregarded (previousPlace). No notice to the client.
export async function reconsiderTask(id: string, organizationId: string, rawReason: string | undefined, actor: Actor) {
  const task = await verifyTaskBelongsToOrg(id, organizationId)
  const clientId = task.column.board.clientId
  const actorName = await resolveActorName(actor.id, actor.type)

  const { before, place } = await retryOnDeadlock(() => prisma.$transaction(async (tx) => {
    await lockTask(tx, id)
    const before = await readLockedTask(tx, id)
    assertCanTouchDisregarded(actor)
    if (before.status !== 'DISREGARDED') throw new AppError(422, NOT_DISREGARDED)
    await assertNotReplaced(tx, id)
    const reason = assertReconsiderReason(rawReason)
    await assertReleased(id, tx)

    const place = await previousPlace(tx, id, before.column)
    if (isReopening(before.status, place.status)) {
      await lockClients(tx, [clientId])
      await assertDepartmentServesClient(tx, clientId, before.departmentId)
    }
    if (place.status === 'DONE') await assertNoPendingApproval(tx, id)

    const moves = place.column.id !== before.column.id
    // Undoing the disregard: a task that was done gets back the date it was finished (its last move into
    // DONE in the history), not today. Without that history (old data), today.
    const completedAt = place.status === 'DONE'
      ? (await tx.taskHistory.findFirst({
          where: { taskId: id, action: 'status_changed', toValue: 'DONE' },
          orderBy: { createdAt: 'desc' },
          select: { createdAt: true },
        }))?.createdAt ?? new Date()
      : resolveCompletedAt(before.status, place.status, new Date())
    await tx.task.update({
      where: { id },
      data: {
        status: place.status,
        completedAt,
        ...(moves ? { columnId: place.column.id } : {}),
      },
    })
    if (moves) {
      await placeInColumn(tx, place.column.id, id, 0)
      await placeInColumn(tx, before.column.id, null, 0)
      await tx.taskHistory.create({
        data: {
          taskId: id, action: 'moved_to', fromValue: before.column.title, toValue: place.column.title,
          fromColumnId: before.column.id, toColumnId: place.column.id,
          actorType: actor.type, actorId: actor.id, actorName,
        },
      })
    }
    await tx.taskHistory.create({
      data: {
        taskId: id, action: 'status_changed', fromValue: before.status, toValue: place.status, reason,
        actorType: actor.type, actorId: actor.id, actorName,
      },
    })
    await recordStatusAudit(tx, actor, actorName, { organizationId, task: { id, title: before.title }, clientId, from: before.status, to: place.status, reason })
    return { before, place }
  }, AUDITED_TX))

  await afterStatusChange(id, before.status, place.status, actor.type === 'user' ? { id: actor.id, name: actorName } : null)
  await publishBoardEvent(task.column.board.id, place.column.id !== before.column.id
    ? { event: 'task:moved', data: { taskId: id, fromColumn: before.column.id, toColumn: place.column.id, position: 0 } }
    : { event: 'task:updated', data: { taskId: id } })
  return prisma.task.findUniqueOrThrow({ where: { id } })
}

const HAS_HISTORY = 'Essa tarefa já tem histórico e não pode ser excluída. Use Desconsiderar.'
// Transactions that end with recordAudit may wait up to 5s for the office's chain.
export const AUDITED_TX = { timeout: 15_000 } as const

// Only a task nothing has happened to can go (isTaskPristine); with history, it is disregarded instead.
// The check, the copy for the audit trail and the delete run in one transaction, with the task locked.
export async function deleteTask(id: string, organizationId: string, actor: Actor) {
  await verifyTaskBelongsToOrg(id, organizationId)
  const actorName = await resolveActorName(actor.id, actor.type)
  const { dependents, board } = await prisma.$transaction(async (tx) => {
    await lockTaskForPristineCheck(tx, id)
    if (!(await isTaskPristine(tx, id))) throw new AppError(409, HAS_HISTORY)
    const task = await tx.task.findUniqueOrThrow({
      where: { id },
      select: {
        title: true, dueDate: true, assigneeId: true, competence: true, recurringTemplateId: true, replacesTaskId: true,
        column: { select: { title: true, board: { select: { id: true, type: true, clientId: true } } } },
      },
    })
    // OS of a process that waited only for this one are released after the commit
    const dependents = await tx.taskDependency.findMany({ where: { dependsOnTaskId: id }, select: { taskId: true } })
    // The occurrence of a recurring task stays, as skipped: it only comes back if a person asks for it
    // One that had taken the place of another gives it back: the disregarded one answers for the occurrence again
    await tx.recurringGenerationLog.updateMany({
      where: { taskId: id }, data: task.replacesTaskId ? { taskId: task.replacesTaskId, noticeDueAt: null } : { status: 'SKIPPED', taskId: null, noticeDueAt: null },
    })
    await tx.task.delete({ where: { id } })
    const board = task.column.board
    await recordAudit(tx, toAuditActor(actor, actorName), {
      organizationId,
      action: 'task.deleted',
      entityType: 'task',
      entityId: id,
      clientId: board.clientId,
      summary: `${actorName} excluiu a tarefa "${task.title}"`,
      snapshot: {
        title: task.title,
        clientId: board.clientId,
        boardId: board.id,
        columnTitle: task.column.title,
        dueDate: task.dueDate?.toISOString() ?? null,
        assigneeId: task.assigneeId,
        competence: task.competence?.toISOString() ?? null,
        recurringTemplateId: task.recurringTemplateId,
      },
    })
    return { dependents, board }
  }, AUDITED_TX)
  for (const d of dependents) await releaseIfFree(d.taskId, null)
  if (board.type === 'PROCESS') await syncProcessCompletion(board.id)
  return { ok: true }
}

// What the task screen may offer. `scope` is the staff scope of a manager/member (null for admins):
// deleting needs write access to the task.
export async function getTaskActions(id: string, organizationId: string, actor: Actor, scope: StaffScope | null) {
  const task = await verifyTaskBelongsToOrg(id, organizationId)
  // The other one may be of another department: only if this person can open it
  const tied = (where: Prisma.TaskWhereInput) => prisma.task.findFirst({ where: { AND: [where, scope ? taskWhere(scope) : {}] }, select: { id: true, title: true } })
  const [replaces, replacedBy] = await Promise.all([tied({ replacedBy: { id } }), tied({ replacesTaskId: id })])
  const canReconsider = actor.role === 'ORG_ADMIN' && task.status === 'DISREGARDED' && !replacedBy
  let canDelete = actor.role === 'ORG_ADMIN' || actor.role === 'ORG_MANAGER'
  if (canDelete && scope) {
    canDelete = await assertStaffSees(scope, organizationId, { taskIds: [id] }, 'write').then(() => true, () => false)
  }
  // A read: no transaction, no lock (deleting checks again, locked)
  if (canDelete) canDelete = await isTaskPristine(prisma, id)
  const active = await prisma.client.count({ where: { id: task.column.board.clientId, isActive: true } })
  return { canDelete, canReconsider, replaces, replacedBy, clientDeactivated: active === 0 }
}

// Lista tarefas de forma flat, atravessando todos os boards da org (inclusive o board de
// sistema RECURRING_SYSTEM, que é onde moram as tarefas recorrentes) — ver nota em
// tasks.schema.ts / brief da Task 4 sobre por que não filtramos Board.type aqui.
// Date window and free-text search of the task list (each needs its own OR, hence AND items).
// - 'target' (default): targetDate in range (List/Kanban history).
// - 'effective': targetDate, or dueDate when there is no target (Calendar).
// - 'period': like 'effective', plus tasks with no date at all — they cannot be placed in a month
//   and must not vanish from the default "this month" view — and open tasks late from before.
// Search matches the title and the client name or code.
function dateAndSearchFilters(query: ListTasksQuery): Prisma.TaskWhereInput[] {
  const filters: Prisma.TaskWhereInput[] = []
  if (query.dateFrom || query.dateTo) {
    const range = {
      ...(query.dateFrom ? { gte: new Date(query.dateFrom) } : {}),
      ...(query.dateTo ? { lte: new Date(query.dateTo) } : {}),
    }
    if (query.dateField === 'effective' || query.dateField === 'period') {
      filters.push({
        OR: [
          { targetDate: range },
          { targetDate: null, dueDate: range },
          ...(query.dateField === 'period' ? [{ targetDate: null, dueDate: null }] : []),
          // Still open and already late from an earlier month: it is work of this month too
          ...(query.dateField === 'period' && range.gte ? [{
            status: { notIn: ['DONE', 'DISREGARDED'] as TaskStatus[] },
            OR: [{ targetDate: { lt: range.gte } }, { targetDate: null, dueDate: { lt: range.gte } }],
          }] : []),
        ],
      })
    } else {
      filters.push({ targetDate: range })
    }
  }
  const q = query.q?.trim()
  if (q) {
    filters.push({
      OR: [
        { title: { contains: q, mode: 'insensitive' } },
        { column: { board: { client: { name: { contains: q, mode: 'insensitive' } } } } },
        { column: { board: { client: { codigo: { contains: q, mode: 'insensitive' } } } } },
      ],
    })
  }
  return filters
}

const LIST_TASK_SELECT = {
  id: true,
  title: true,
  description: true,
  status: true,
  priority: true,
  position: true,
  columnId: true,
  assigneeId: true,
  creatorId: true,
  sourceRequestId: true,
  departmentId: true,
  tags: true,
  competence: true,
  targetDate: true,
  dueDate: true,
  recurringTemplateId: true,
  visibleToClient: true,
  createdAt: true,
  updatedAt: true,
  department: { select: { id: true, name: true } },
  assignee: { select: { id: true, name: true } },
  column: { select: { board: { select: { id: true, clientId: true, type: true, title: true, client: { select: { id: true, name: true, codigo: true } } } } } },
  approvals: { where: { status: 'PENDING' }, select: { id: true }, take: 1 },
  // OS: model, clock (release, deadline, pauses) and delay reason
  osModelId: true,
  osModel: { select: { id: true, name: true } },
  releasedAt: true,
  completedAt: true,
  deadlineBusinessDays: true,
  delayReasonId: true,
  delayNote: true,
  delayReasonPending: true,
  pauses: { select: { startedAt: true, endedAt: true } },
  dependsOn: { select: { dependsOn: { select: { title: true, status: true } } } },
} satisfies Prisma.TaskSelect

type ListTaskRow = Prisma.TaskGetPayload<{ select: typeof LIST_TASK_SELECT }>

interface ClockCtx { now: Date; holidays: HolidaySet; warnDays: number }

async function clockCtx(organizationId: string): Promise<ClockCtx> {
  const now = new Date()
  const y = now.getUTCFullYear()
  return { now, holidays: await loadHolidaySet(organizationId, [y - 1, y, y + 1]), warnDays: await warnDaysFor(organizationId) }
}

// "Aguardando aprovação do cliente" flag (the approvals themselves are not part of the list) and the
// OS clock state
function toListItem({ approvals, pauses, dependsOn, ...t }: ListTaskRow, editable: Set<string>, clock: ClockCtx) {
  return {
    ...t, viewerCanEdit: editable.has(t.id), awaitingApproval: approvals.length > 0,
    // OS not released yet: which OS it still waits for
    waitingFor: t.osModelId && !t.releasedAt
      ? dependsOn.filter((d) => d.dependsOn.status !== 'DONE' && d.dependsOn.status !== 'DISREGARDED').map((d) => d.dependsOn.title)
      : [],
    deadline: deadlineInfo({ ...t, pauses }, clock.now, clock.holidays, clock.warnDays),
  }
}

export async function listTasks(
  organizationId: string,
  actor: { id: string; role: string },
  query: ListTasksQuery,
) {
  if (query.taskId) {
    const scope = await actorScope(actor, organizationId)
    const rows = await prisma.task.findMany({
      where: { id: query.taskId, column: { board: { organizationId } }, AND: [taskWhere(scope)] },
      select: LIST_TASK_SELECT,
    })
    const editable = await actableTaskIds(scope, rows.map((t) => t.id))
    const clock = await clockCtx(organizationId)
    return { items: rows.map((t) => toListItem(t, editable, clock)), nextCursor: null }
  }

  const where: Prisma.TaskWhereInput = {
    column: {
      board: {
        organizationId,
        ...(query.clientId ? { clientId: query.clientId } : {}),
        ...(query.boardType ? { type: query.boardType } : {}),
      },
    },
    ...(query.assigneeId ? { assigneeId: query.assigneeId } : {}),
    ...(query.departmentId ? { departmentId: query.departmentId } : {}),
    ...(query.status
      ? { status: query.status }
      : query.openOnly
        ? { status: { notIn: ['DONE', 'DISREGARDED'] } }
        : {}),
    ...(query.recurringTemplateId ? { recurringTemplateId: query.recurringTemplateId } : {}),
  }

  // Permission (staff scope) + the screen filter (Minhas · Meu departamento · Todas)
  const scope = await actorScope(actor, organizationId)
  const view = scope.kind === 'ALL' ? (query.scope ?? 'all') : query.scope === 'mine' ? 'mine' : 'department'
  // A department filter outside my departments shows nothing (never another department's work)
  if (scope.kind === 'LIMITED' && view === 'department' && query.departmentId && !scope.departmentIds.includes(query.departmentId)) {
    return { items: [], nextCursor: null }
  }
  where.AND = [
    ...dateAndSearchFilters(query),
    taskWhere(scope),
    ...(view === 'mine' ? [mineTaskWhere(actor.id)] : []),
  ]

  const limit = Math.min(query.limit ?? DEFAULT_LIST_TASKS_LIMIT, MAX_LIST_TASKS_LIMIT)

  // targetDate não é único — duas tarefas podem compartilhar a mesma data (ou ambas serem null).
  // orderBy só por targetDate tornaria o cursor ambíguo entre linhas empatadas (poderia pular ou
  // repetir uma tarefa ao virar a página); id como critério secundário garante uma ordem total
  // estável, que é o que o cursor em si (um id único) exige pra funcionar corretamente.
  const rows = await prisma.task.findMany({
    where,
    select: LIST_TASK_SELECT,
    orderBy: [{ targetDate: 'asc' }, { id: 'asc' }],
    take: limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  })

  const hasMore = rows.length > limit
  const page = hasMore ? rows.slice(0, limit) : rows
  const nextCursor = hasMore ? page[page.length - 1].id : null
  // Read-only for the viewer until they assume it (colleague's task seen through the department)
  const editable = await actableTaskIds(scope, page.map((t) => t.id))
  const clock = await clockCtx(organizationId)
  const items = page.map((t) => toListItem(t, editable, clock))

  return { items, nextCursor }
}

export async function getTaskHistory(taskId: string, organizationId: string) {
  await verifyTaskBelongsToOrg(taskId, organizationId)

  return prisma.taskHistory.findMany({
    where: { taskId },
    orderBy: { createdAt: 'desc' },
  })
}
