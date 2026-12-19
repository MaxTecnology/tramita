import { prisma } from '@/lib/prisma'
import { AppError } from '@/errors/AppError'
import { buildTemplate, type TemplateDepartment } from './template'

const STAFF_IN_DEPARTMENT = ['ORG_MANAGER', 'ORG_MEMBER'] as const

// Who may answer for each department: active admins (anywhere) and active members of that department
// (same rule as the client form). Departments nobody can answer for are left out of the template.
export async function loadTemplateDepartments(organizationId: string): Promise<TemplateDepartment[]> {
  const [departments, admins] = await Promise.all([
    prisma.department.findMany({
      where: { organizationId },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        members: {
          where: { user: { organizationId, isActive: true, role: { in: [...STAFF_IN_DEPARTMENT] } } },
          select: { user: { select: { id: true, name: true, email: true } } },
        },
      },
    }),
    prisma.user.findMany({
      where: { organizationId, isActive: true, role: 'ORG_ADMIN' },
      select: { id: true, name: true, email: true },
    }),
  ])

  return departments
    .map((d) => {
      const byId = new Map([...admins, ...d.members.map((m) => m.user)].map((u) => [u.id, u]))
      const responsibles = [...byId.values()]
        .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
        .map((u) => ({ name: u.name, email: u.email }))
      return { id: d.id, name: d.name, responsibles }
    })
    .filter((d) => d.responsibles.length > 0)
}

export async function getTemplate(organizationId: string): Promise<Buffer> {
  const departments = await loadTemplateDepartments(organizationId)
  if (departments.length === 0) {
    throw new AppError(409, 'Cadastre ao menos um departamento com alguém da equipe antes de baixar o modelo (Configurações › Departamentos e Usuários).')
  }
  return buildTemplate(organizationId, departments)
}
