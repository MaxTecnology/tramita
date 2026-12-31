import type { FastifyRequest } from 'fastify'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { AppError } from '@/errors/AppError'
import { memberBoardWhere } from '@/modules/boards/board-visibility'

// What an office user can see (spec 2026-11-12-visibilidade-por-departamento):
// - ORG_ADMIN: the whole organization.
// - ORG_MANAGER: everything of the clients served by their departments.
// - ORG_MEMBER: their portfolio + (when seesDepartmentWork) the same as a manager of their departments.
export type StaffScope =
  | { kind: 'ALL' }
  | {
      kind: 'LIMITED'
      role: 'ORG_MANAGER' | 'ORG_MEMBER'
      userId: string
      organizationId: string
      departmentIds: string[]
      seesDepartment: boolean
      // (client, department) pairs this user is responsible for (ClientAssignment)
      assignments: { clientId: string; departmentId: string }[]
    }

type ScopeUser = { sub: string; role: string; organizationId: string | null }
type Limited = Extract<StaffScope, { kind: 'LIMITED' }>

export async function loadStaffScope(user: ScopeUser): Promise<StaffScope> {
  if (user.role === 'ORG_ADMIN') return { kind: 'ALL' }
  if (user.role !== 'ORG_MANAGER' && user.role !== 'ORG_MEMBER') throw new AppError(403, 'Acesso negado')

  const row = await prisma.user.findUnique({
    where: { id: user.sub },
    select: {
      seesDepartmentWork: true,
      departments: { select: { departmentId: true } },
      clientAssignments: { select: { clientId: true, departmentId: true } },
    },
  })
  return {
    kind: 'LIMITED',
    role: user.role,
    userId: user.sub,
    organizationId: user.organizationId ?? '',
    departmentIds: row?.departments.map((d) => d.departmentId) ?? [],
    seesDepartment: user.role === 'ORG_MANAGER' ? true : (row?.seesDepartmentWork ?? false),
    assignments: row?.clientAssignments ?? [],
  }
}

// Services that receive an actor instead of the request
export function actorScope(actor: { id: string; role: string }, organizationId: string): Promise<StaffScope> {
  return loadStaffScope({ sub: actor.id, role: actor.role, organizationId })
}

// One database read per request, shared by every check of that request.
const perRequest = new WeakMap<FastifyRequest, Promise<StaffScope>>()
export function getStaffScope(request: FastifyRequest): Promise<StaffScope> {
  let scope = perRequest.get(request)
  if (!scope) {
    scope = loadStaffScope(request.user)
    perRequest.set(request, scope)
  }
  return scope
}

// Prisma ignores an empty OR nested in AND; an empty list of alternatives must match nothing.
function anyRequest(alternatives: Prisma.RequestWhereInput[]): Prisma.RequestWhereInput {
  return alternatives.length > 0 ? { OR: alternatives } : { id: { in: [] } }
}

// Department reach applies only with the option on and at least one department — never `in: []`
// turning into "everything", never an empty IN.
function departmentReach(scope: Limited): string[] | null {
  return scope.seesDepartment && scope.departmentIds.length > 0 ? scope.departmentIds : null
}

// Clients the user may open a process for: served by one of their departments (with reach) or in
// their own portfolio.
export function clientWhere(scope: StaffScope): Prisma.ClientWhereInput {
  if (scope.kind === 'ALL') return {}
  const reach = departmentReach(scope)
  return {
    OR: [
      { clientAssignments: { some: { userId: scope.userId } } },
      ...(reach ? [{ clientAssignments: { some: { departmentId: { in: reach } } } }] : []),
    ],
  }
}

// The same clients, as ids, for lists whose rows have no relation to the client; null: all of them
export async function visibleClientIds(organizationId: string, scope: StaffScope): Promise<Set<string> | null> {
  if (scope.kind === 'ALL') return null
  const clients = await prisma.client.findMany({ where: { organizationId, AND: [clientWhere(scope)] }, select: { id: true } })
  return new Set(clients.map((c) => c.id))
}

export function boardWhere(scope: StaffScope): Prisma.BoardWhereInput {
  if (scope.kind === 'ALL') return {}
  const reach = departmentReach(scope)
  return {
    OR: [
      memberBoardWhere(scope.userId),
      ...(reach ? [{ client: { clientAssignments: { some: { departmentId: { in: reach } } } } }] : []),
    ],
  }
}

export function taskWhere(scope: StaffScope): Prisma.TaskWhereInput {
  if (scope.kind === 'ALL') return {}
  const reach = departmentReach(scope)
  return {
    OR: [
      { assigneeId: scope.userId },
      { column: { board: { type: 'PROCESS', ...boardWhere(scope) } } },
      ...(reach ? [{ departmentId: { in: reach } }] : []),
    ],
  }
}

// Numbers of the team: a manager answers for the work of their departments, narrower than what they can
// open (a process of a client they serve also has tasks of other departments). No department: nothing.
export function managedTaskWhere(scope: StaffScope): Prisma.TaskWhereInput {
  return scope.kind === 'LIMITED' && scope.role === 'ORG_MANAGER' ? { departmentId: { in: scope.departmentIds } } : {}
}

export function mineTaskWhere(userId: string): Prisma.TaskWhereInput {
  return { assigneeId: userId }
}

export function mineRequestWhere(scope: StaffScope): Prisma.RequestWhereInput {
  if (scope.kind === 'ALL') return {}
  return anyRequest(scope.assignments.map((a) => ({ clientId: a.clientId, departmentId: a.departmentId })))
}

export function requestWhere(scope: StaffScope): Prisma.RequestWhereInput {
  if (scope.kind === 'ALL') return {}
  const reach = departmentReach(scope)
  return anyRequest([
    ...scope.assignments.map((a) => ({ clientId: a.clientId, departmentId: a.departmentId })),
    ...(reach ? [{ departmentId: { in: reach } }] : []),
  ])
}

export function canSeeUnidentifiedDocuments(scope: StaffScope): boolean {
  return scope.kind === 'ALL' || scope.role === 'ORG_MANAGER'
}

export function receivedDocumentWhere(scope: StaffScope): Prisma.ReceivedDocumentWhereInput {
  if (scope.kind === 'ALL') return {}
  return {
    OR: [
      { task: taskWhere(scope) },
      ...(canSeeUnidentifiedDocuments(scope) ? [{ taskId: null }] : []),
    ],
  }
}

export function protocolWhere(scope: StaffScope): Prisma.ProtocolWhereInput {
  if (scope.kind === 'ALL') return {}
  return { task: taskWhere(scope) }
}

// Processes a member may change as their portfolio: responsible for the process or for the client.
// Holding one task in a process is not enough (memberBoardWhere's third clause is visibility only).
export function memberPortfolioBoardWhere(userId: string): Prisma.BoardWhereInput {
  return { OR: [{ responsibleUserId: userId }, { client: { clientAssignments: { some: { userId } } } }] }
}

// Write gate. A member changes only their own tasks or tasks of a process in their portfolio; a
// colleague's task seen through the department must be assumed first. Managers act on what they see.
export function actableTaskWhere(scope: StaffScope): Prisma.TaskWhereInput {
  if (scope.kind === 'ALL') return {}
  if (scope.role === 'ORG_MANAGER') return taskWhere(scope)
  return {
    OR: [
      { assigneeId: scope.userId },
      { column: { board: { type: 'PROCESS', ...memberPortfolioBoardWhere(scope.userId) } } },
    ],
  }
}

// Which of these tasks the user may change (one query for a whole list)
export async function actableTaskIds(scope: StaffScope, taskIds: string[]): Promise<Set<string>> {
  if (scope.kind === 'ALL' || taskIds.length === 0) return new Set(taskIds)
  const rows = await prisma.task.findMany({ where: { id: { in: taskIds }, AND: [actableTaskWhere(scope)] }, select: { id: true } })
  return new Set(rows.map((r) => r.id))
}

export async function canActOnTask(scope: StaffScope, task: { id: string }): Promise<boolean> {
  if (scope.kind === 'ALL') return true
  return (await prisma.task.count({ where: { id: task.id, AND: [actableTaskWhere(scope)] } })) > 0
}

export async function userBelongsToDepartment(userId: string, departmentId: string): Promise<boolean> {
  return (await prisma.userDepartment.count({ where: { userId, departmentId } })) > 0
}
