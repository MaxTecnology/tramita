import { z } from 'zod'
import { LIST_LIMITS, listOf } from '@/lib/list-limits'

export const createTaskSchema = z.object({
  title: z.string().min(1),
  description: z.string().optional(),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).default('MEDIUM'),
  assigneeId: z.string().cuid().optional(),
  dueDate: z.string().datetime().optional(),
  tags: listOf(z.string(), LIST_LIMITS.tags, 'etiquetas').default([]),
  departmentId: z.string().cuid(),
})

// Finishing a late OS (or the OS that closes a late process) needs a reason
const delayReasonFields = {
  delayReasonId: z.string().cuid().optional(),
  delayNote: z.string().trim().max(500).optional(),
  processDelayReasonId: z.string().cuid().optional(),
  processDelayNote: z.string().trim().max(500).optional(),
}

// Why someone disregards or reconsiders a task. The service checks the minimum (5) with its own message
// (422); the schema only trims and caps.
export const REASON_MIN = 5
export const REASON_MAX = 500
export const reasonField = (message: string) => z.string().trim().min(REASON_MIN, message).max(REASON_MAX)
const optionalReason = z.string().trim().max(REASON_MAX, `Motivo com no máximo ${REASON_MAX} caracteres`).optional()

export const updateTaskSchema = z.object({
  title: z.string().min(1).optional(),
  description: z.string().optional(),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).optional(),
  status: z.enum(['OPEN', 'STARTED', 'DONE', 'DISREGARDED', 'BLOCKED']).optional(),
  assigneeId: z.string().cuid().nullable().optional(),
  dueDate: z.string().datetime().nullable().optional(),
  tags: listOf(z.string(), LIST_LIMITS.tags, 'etiquetas').optional(),
  departmentId: z.string().cuid().optional(),
  visibleToClient: z.boolean().optional(),
  targetDate: z.string().datetime().nullable().optional(),
  competence: z.string().datetime().nullable().optional(),
  reason: optionalReason,
  ...delayReasonFields,
})

// The service asks the reason (422) and the admin role (403): the body may come without it
export const reconsiderTaskSchema = z.object({ reason: optionalReason })

export const moveTaskSchema = z.object({
  columnId: z.string().cuid(),
  position: z.number().int().min(0),
  reason: optionalReason,
  ...delayReasonFields,
})

export const listTasksQuerySchema = z.object({
  clientId: z.string().cuid().optional(),
  assigneeId: z.string().cuid().optional(),
  departmentId: z.string().cuid().optional(),
  status: z.enum(['OPEN', 'STARTED', 'DONE', 'DISREGARDED', 'BLOCKED']).optional(),
  recurringTemplateId: z.string().cuid().optional(),
  dateFrom: z.string().datetime().optional(),
  dateTo: z.string().datetime().optional(),
  // 'target' (default) filtra só por targetDate — comportamento histórico da Lista/Kanban
  // ("Meta de"/"Meta até"). 'effective' filtra por targetDate OU, se a tarefa não tiver
  // targetDate, por dueDate — é o que a visão Calendário precisa pra não excluir tarefas
  // regulares (que nunca ganham targetDate, só as recorrentes) da janela do mês.
  dateField: z.enum(['target', 'effective', 'period']).optional(),
  boardType: z.enum(['PROCESS', 'RECURRING_SYSTEM', 'SERVICE_SYSTEM']).optional(),
  // Minhas · Meu departamento · Todas — default: department for office staff, all for admins
  scope: z.enum(['mine', 'department', 'all']).optional(),
  openOnly: z.coerce.boolean().optional(),
  q: z.string().optional(),
  // Deep link (notification): just this task, ignoring the screen filters (permission still applies)
  taskId: z.string().cuid().optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
  cursor: z.string().cuid().optional(),
})

export type CreateTaskBody = z.infer<typeof createTaskSchema>
export type UpdateTaskBody = z.infer<typeof updateTaskSchema>
export type MoveTaskBody = z.infer<typeof moveTaskSchema>
export type ReconsiderTaskBody = z.infer<typeof reconsiderTaskSchema>
export const assumeTaskSchema = z.object({
  // Assignee the screen showed: the write only happens if it is still the same
  expectedAssigneeId: z.string().cuid().nullable(),
})

export const assumeBulkSchema = z.object({
  fromUserId: z.string({ required_error: 'Escolha o colaborador' }).cuid('Escolha o colaborador'),
  departmentId: z.string().cuid().optional(),
})

export type ListTasksQuery = z.infer<typeof listTasksQuerySchema>
