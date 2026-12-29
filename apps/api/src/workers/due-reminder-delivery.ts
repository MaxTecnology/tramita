import { prisma } from '@/lib/prisma'
import { appUrl } from '@/lib/app-url'
import { getTemplate, renderTemplate, type TemplateVars } from '@/lib/template'
import type { NotificationConfig } from '@prisma/client'
import { dayLabel, dueItems } from '@/modules/notifications/due-reminders'
import { deliver, type NoticeAttempt } from './notice-delivery'

const MAX_LINES = 20
const listOf = (lines: string[]) =>
  (lines.length > MAX_LINES ? [...lines.slice(0, MAX_LINES), `- e mais ${lines.length - MAX_LINES}, no portal`] : lines).join('\n')

// The reminder by e-mail, and only by e-mail: WhatsApp is not a channel of the new notices. Read when it goes out:
// what was paid or sent meanwhile is not in it
export async function deliverDueReminder(
  config: NotificationConfig, { organizationId, clientId, day, notice }: { organizationId: string; clientId: string; day: string; notice: NoticeAttempt },
): Promise<boolean> {
  if (!config.emailEnabled || !config.dueReminder) return false
  const client = await prisma.client.findFirst({
    where: { id: clientId, organizationId, isActive: true }, select: { name: true, organization: { select: { name: true } } },
  })
  const items = client ? await dueItems({ organizationId, clientId, day }) : []
  if (!client || items.length === 0) return false
  const people = await prisma.clientUser.findMany({
    where: { isActive: true, accesses: { some: { clientId, departmentId: { in: items.map((i) => i.departmentId) } } } },
    select: { email: true, accesses: { where: { clientId }, select: { departmentId: true } } },
    orderBy: { name: 'asc' },
  })
  const template = await getTemplate(organizationId, 'DUE_REMINDER', 'EMAIL')

  let again = false
  for (const { email, accesses } of people) {
    const mine = items.filter((i) => accesses.some((a) => a.departmentId === i.departmentId))
    const vars: TemplateVars = {
      clientName: client.name, orgName: client.organization.name, portalUrl: `${appUrl()}/portal`,
      dueDate: dayLabel(day), taskCount: String(mine.length), taskListText: listOf(mine.map((i) => i.line)),
    }
    const failed = await deliver({
      organizationId, clientId, event: 'DUE_REMINDER', taskIds: [...new Set(mine.map((i) => i.taskId))], channel: 'EMAIL', recipient: email,
      subject: renderTemplate(template.subject ?? '', vars), message: renderTemplate(template.body, vars),
      portalUrl: vars.portalUrl, buttonLabel: 'Acessar portal', config, notice,
    })
    again ||= failed
  }
  return again
}
