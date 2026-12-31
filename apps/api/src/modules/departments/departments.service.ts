import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { AppError } from '@/errors/AppError'
import type { AssertCache } from '@/lib/catalog-lock'
import type { CreateDepartmentInput, UpdateDepartmentInput } from './departments.schema'

export async function assertDepartmentBelongsToOrg(
  departmentId: string, organizationId: string, db: Prisma.TransactionClient = prisma, cache?: AssertCache,
) {
  if (cache?.departments.has(departmentId)) return
  const department = await db.department.findFirst({ where: { id: departmentId, organizationId } })
  if (!department) throw new AppError(404, 'Departamento não encontrado')
  cache?.departments.add(departmentId)
}

export async function listDepartments(organizationId: string) {
  return prisma.department.findMany({ where: { organizationId }, orderBy: { name: 'asc' } })
}

// With how many active people work in each department and how many active clients it serves
export async function listDepartmentsWithCounts(organizationId: string) {
  const departments = await prisma.department.findMany({
    where: { organizationId },
    orderBy: { name: 'asc' },
    include: {
      _count: {
        select: {
          members: { where: { user: { isActive: true } } },
          clientAssignments: { where: { client: { isActive: true } } },
        },
      },
    },
  })
  return departments.map(({ _count, ...d }) => ({ ...d, peopleCount: _count.members, clientsCount: _count.clientAssignments }))
}

export async function createDepartment(organizationId: string, data: CreateDepartmentInput) {
  const existing = await prisma.department.findFirst({
    where: { organizationId, name: data.name },
  })
  if (existing) throw new AppError(409, 'Já existe um departamento com esse nome')

  return prisma.department.create({ data: { ...data, organizationId } })
}

export async function updateDepartment(
  id: string,
  organizationId: string,
  data: UpdateDepartmentInput,
) {
  const department = await prisma.department.findFirst({ where: { id, organizationId } })
  if (!department) throw new AppError(404, 'Departamento não encontrado')

  if (data.name) {
    const existing = await prisma.department.findFirst({
      where: { organizationId, name: data.name, id: { not: id } },
    })
    if (existing) throw new AppError(409, 'Já existe um departamento com esse nome')
  }

  return prisma.department.update({ where: { id }, data })
}

export async function deleteDepartment(id: string, organizationId: string) {
  const department = await prisma.department.findFirst({ where: { id, organizationId } })
  if (!department) throw new AppError(404, 'Departamento não encontrado')

  const [assignmentsCount, tasksCount, requestsCount, recurringCount, osModelsCount] = await Promise.all([
    prisma.clientAssignment.count({ where: { departmentId: id } }),
    prisma.task.count({ where: { departmentId: id } }),
    prisma.request.count({ where: { departmentId: id } }),
    prisma.recurringTaskTemplate.count({ where: { departmentId: id } }),
    prisma.oSModel.count({ where: { departmentId: id } }),
  ])
  if (assignmentsCount > 0 || tasksCount > 0 || requestsCount > 0) {
    throw new AppError(
      409,
      'Departamento em uso — remova as atribuições de responsável e desvincule tarefas/solicitações antes de excluir',
    )
  }

  if (recurringCount > 0 || osModelsCount > 0) {
    throw new AppError(409, 'Departamento em uso por tarefas recorrentes ou modelos de OS. Troque o departamento deles (ou exclua-os) antes de excluir')
  }

  await prisma.department.delete({ where: { id } })
  return { ok: true }
}
