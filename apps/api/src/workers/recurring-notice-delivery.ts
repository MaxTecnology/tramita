import { prisma } from '@/lib/prisma'
import { appUrl } from '@/lib/app-url'
import { getTemplate, renderTemplate, type TemplateVars } from '@/lib/template'
import type { TextChannel } from '@/lib/default-templates'
import type { NotificationConfig } from '@prisma/client'
import { deliver, type NoticeAttempt } from './notice-delivery'

// One message for the recurring tasks a client got (or had adjusted, or finished) together. Read when it goes out, not when
// it was written: what was deleted, disregarded, finished (or reopened) or hidden meanwhile is not in it.

export type RecurringEvent = 'RECURRING_TASKS_CREATED' | 'RECURRING_TASKS_ADJUSTED' | 'RECURRING_TASKS_COMPLETED'

const dueDate = (d: Date) => d.toISOString().slice(0, 10).split('-').reverse().join('/')

export async function deliverRecurringNotice(
  config: NotificationConfig,
  { event, organizationId, clientId, taskIds, notice }: { event: RecurringEvent; organizationId: string; clientId: string; taskIds: string[]; notice: NoticeAttempt },
): Promise<boolean> {
  const completed = event === 'RECURRING_TASKS_COMPLETED'
  const client = await prisma.client.findFirst({
    where: { id: clientId, organizationId, isActive: true }, select: { name: true, organization: { select: { name: true } } },
  })
  if (!client) return false
  const tasks = await prisma.task.findMany({
    where: {
      id: { in: taskIds }, visibleToClient: true, status: completed ? 'DONE' : { notIn: ['DONE', 'DISREGARDED'] }, column: { board: { organizationId, clientId } },
    },
    orderBy: [{ dueDate: 'asc' }, { title: 'asc' }],
    select: {
      id: true, title: true, dueDate: true, departmentId: true,
      recurringTemplate: { select: { notifyViaWhatsapp: true, notifyViaEmail: true } },
      documentRequirements: { where: { status: { in: ['PENDING', 'REJECTED'] } }, orderBy: { position: 'asc' }, select: { name: true } },
    },
  })
  if (tasks.length === 0) return false

  // Each person hears only about the departments they have access to in this company
  const people = await prisma.clientUser.findMany({
    where: { isActive: true, accesses: { some: { clientId, departmentId: { in: tasks.map((t) => t.departmentId) } } } },
    select: { email: true, phone: true, accesses: { where: { clientId }, select: { departmentId: true } } },
    orderBy: { name: 'asc' },
  })

  const channels: TextChannel[] = []
  if (config.whatsappEnabled && config.maximizebotToken) channels.push('WHATSAPP')
  if (config.emailEnabled) channels.push('EMAIL')

  let again = false
  for (const channel of channels) {
    // Asking for documents follows the office switches only; "task created" also follows the ones of the
    // template (the same as when each was a message of its own). Of adjusted tasks, a person asked for the
    // notice in that very update: the switch "task created" does not hold it, the channels do. Finished: the
    // office switch only, as when it is a single task
    const told = completed ? tasks.filter(() => config.taskCompleted) : tasks.filter((t) =>
      (config.taskBlocked && t.documentRequirements.length > 0)
      || ((config.taskCreated || event === 'RECURRING_TASKS_ADJUSTED') && (channel === 'WHATSAPP' ? t.recurringTemplate?.notifyViaWhatsapp : t.recurringTemplate?.notifyViaEmail)))

    // Two people with the same phone get one message, with what either of them may see
    const departmentsByAddress = new Map<string, Set<string>>()
    for (const person of people) {
      const address = channel === 'EMAIL' ? person.email : person.phone
      if (!address) continue
      const departments = departmentsByAddress.get(address) ?? new Set<string>()
      person.accesses.forEach((a) => departments.add(a.departmentId))
      departmentsByAddress.set(address, departments)
    }

    for (const [recipient, departments] of departmentsByAddress) {
      const mine = told.filter((t) => departments.has(t.departmentId))
      if (mine.length === 0) continue
      const vars: TemplateVars = {
        clientName: client.name,
        orgName: client.organization.name,
        portalUrl: `${appUrl()}/portal`,
        taskTitle: mine[0].title,
        taskCount: String(mine.length),
        taskListText: mine.map((t) => {
          const line = `- ${t.title}${t.dueDate ? ` — ${completed ? 'vencimento' : 'vence'} ${dueDate(t.dueDate)}` : ''}`
          return !completed && config.taskBlocked && t.documentRequirements.length > 0
            ? `${line}\n  Enviar: ${t.documentRequirements.map((d) => d.name).join(', ')}`
            : line
        }).join('\n'),
      }
      // Only one finished: the words the office wrote for a finished task
      const as = completed && mine.length === 1 ? 'TASK_COMPLETED' : event
      const template = await getTemplate(organizationId, as, channel)
      const failed = await deliver({
        organizationId, clientId, event: as, taskIds: mine.map((t) => t.id), channel, recipient,
        subject: renderTemplate(template.subject ?? '', vars), message: renderTemplate(template.body, vars),
        portalUrl: vars.portalUrl, buttonLabel: 'Acessar portal', config, notice,
      })
      again ||= failed
    }
  }
  return again
}
