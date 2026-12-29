import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'
import { formatBRL } from '@/lib/money'
import { todayInBRT } from '@/lib/date-only'
import { DUE_BELL, saveNotice } from '@/lib/queue'
import { clientTaskLink, excerpt } from '@/modules/inbox/inbox-events'
import { clientUsersFor, type NotifyInput } from '@/modules/inbox/inbox.service'
import { DOCUMENT_TO_SEND, TASK_ASKING_CLIENT, UNPAID_GUIDE } from '@/modules/portal/portal-month-tasks'

// The day before: what the client still has to pay or send. One notice per company and due date, with everything
// in it; what each person sees, and what is still open, is read when it goes out.

const DAY_MS = 86_400_000
const KEEP_MARKS_MS = 30 * DAY_MS
// An office that left or did not pay sends nothing, not even what was already waiting
const OFFICE_IN_USE = { isActive: true, subscriptionStatus: { notIn: ['SUSPENDED', 'CANCELLED'] } } satisfies Prisma.OrganizationWhereInput

export interface DueItem {
  departmentId: string
  taskId: string
  // Of the bell when it is the only one
  title: (date: string) => string
  link: string
  protocolId?: string
  // A guide stays with the client when its task is hidden: the task itself is not shown
  taskVisible: boolean
  name: string
  line: string
}

export const dayLabel = (day: string) => day.split('-').reverse().join('/')

// Date-only fields are the midnight UTC of the day (lib/date-only.ts)
const onDay = (day: Date) => ({ gte: day, lt: new Date(day.getTime() + DAY_MS) })

const guidesDue = (organizationId: string, day: Date) => ({ ...UNPAID_GUIDE, organizationId, dueDate: onDay(day) })
const documentsDue = (organizationId: string, clientId: string | undefined, day: Date) => ({
  ...DOCUMENT_TO_SEND,
  task: { ...TASK_ASKING_CLIENT, dueDate: onDay(day), column: { board: { organizationId, clientId, isActive: true, client: { isActive: true } } } },
})

export async function dueItems({ organizationId, clientId, day }: { organizationId: string; clientId: string; day: string }): Promise<DueItem[]> {
  const date = new Date(`${day}T00:00:00.000Z`)
  // Too late to be useful: it waited past the due date
  if (date.getTime() < todayInBRT(new Date())) return []
  if (!(await prisma.organization.findFirst({ where: { ...OFFICE_IN_USE, id: organizationId }, select: { id: true } }))) return []
  const [guides, documents] = await Promise.all([
    prisma.protocol.findMany({
      where: { ...guidesDue(organizationId, date), clientId, client: { isActive: true } },
      orderBy: { title: 'asc' },
      select: { id: true, title: true, amount: true, taskId: true, task: { select: { departmentId: true, visibleToClient: true } } },
    }),
    prisma.taskDocumentRequirement.findMany({
      where: documentsDue(organizationId, clientId, date),
      orderBy: [{ task: { title: 'asc' } }, { position: 'asc' }],
      select: { name: true, task: { select: { id: true, title: true, departmentId: true, competence: true, column: { select: { board: { select: { id: true, type: true } } } } } } },
    }),
  ])
  return [
    ...guides.map((g) => ({
      departmentId: g.task.departmentId, taskId: g.taskId, taskVisible: g.task.visibleToClient, protocolId: g.id, name: g.title,
      title: (on: string) => `"${g.title}" vence em ${on}`, link: `/portal/documents/${g.id}`,
      line: `- Pagar: ${g.title}${g.amount ? ` — ${formatBRL(g.amount)}` : ''}`,
    })),
    ...documents.map(({ name, task }) => ({
      departmentId: task.departmentId, taskId: task.id, taskVisible: true, name,
      title: (on: string) => `Enviar "${name}" até ${on}`,
      link: clientTaskLink({ id: task.id, competence: task.competence, boardId: task.column.board.id, boardType: task.column.board.type }, true),
      line: `- Enviar: ${name} (${task.title})`,
    })),
  ]
}

// The bell: one notice per person, only with the departments they take care of
export async function dueNotices(where: { organizationId: string; clientId: string; day: string }): Promise<NotifyInput[]> {
  const { organizationId, clientId, day } = where
  const items = await dueItems(where)
  if (items.length === 0) return []
  const { name } = await prisma.client.findFirstOrThrow({ where: { id: clientId, organizationId }, select: { name: true } })
  const byPerson = new Map<string, Set<string>>()
  for (const departmentId of new Set(items.map((i) => i.departmentId))) {
    for (const id of await clientUsersFor(clientId, departmentId)) byPerson.set(id, (byPerson.get(id) ?? new Set()).add(departmentId))
  }
  return [...byPerson].map(([clientUserId, theirs]) => {
    const mine = items.filter((i) => theirs.has(i.departmentId))
    const [only] = mine
    const common = { organizationId, type: 'DUE_REMINDER' as const, event: 'DUE_REMINDER' as const, actorName: 'Sistema', to: { clientUserIds: [clientUserId] } }
    return mine.length === 1
      ? { ...common, title: only.title(dayLabel(day)), body: name, link: only.link, refs: { clientId, protocolId: only.protocolId, taskId: only.taskVisible ? only.taskId : undefined } }
      : {
          ...common, title: `${mine.length} vencimentos em ${dayLabel(day)}`, body: excerpt(`${name}: ${mine.map((i) => i.name).join(', ')}`), link: '/portal/home',
          taskIds: [...new Set(mine.map((i) => i.taskId))], refs: { clientId },
        }
  })
}

export async function runDueReminders(now: Date = new Date()): Promise<void> {
  const tomorrow = new Date(todayInBRT(now) + DAY_MS)
  await prisma.clientDueReminder.deleteMany({ where: { dueDate: { lt: new Date(tomorrow.getTime() - KEEP_MARKS_MS) } } })
  const offices = await prisma.organization.findMany({ where: OFFICE_IN_USE, select: { id: true } })
  // One office or company with a problem never keeps the others from being told
  let failed = 0
  const attempt = async (about: { organizationId: string; clientId?: string }, work: () => Promise<void>) => {
    try {
      await work()
    } catch (err) {
      failed++
      logger.error({ ...about, error: err instanceof Error ? err.name : 'unknown', code: err instanceof Prisma.PrismaClientKnownRequestError ? err.code : undefined }, 'due reminder not saved')
    }
  }
  for (const { id: organizationId } of offices) {
    await attempt({ organizationId }, async () => {
      for (const clientId of await clientsWithSomethingDue(organizationId, tomorrow)) {
        await attempt({ organizationId, clientId }, () => remind(organizationId, clientId, tomorrow))
      }
    })
  }
  // The job runs again, and only who was left out is told: tomorrow it would be too late
  if (failed > 0) throw new Error(`due reminders: ${failed} not saved`)
}

async function clientsWithSomethingDue(organizationId: string, dueDate: Date): Promise<Set<string>> {
  const [guides, tasks] = await Promise.all([
    prisma.protocol.findMany({ where: { ...guidesDue(organizationId, dueDate), client: { isActive: true } }, distinct: ['clientId'], select: { clientId: true } }),
    prisma.board.findMany({
      where: {
        organizationId, isActive: true, client: { isActive: true },
        columns: { some: { tasks: { some: { ...TASK_ASKING_CLIENT, dueDate: onDay(dueDate), documentRequirements: { some: DOCUMENT_TO_SEND } } } } },
      },
      distinct: ['clientId'], select: { clientId: true },
    }),
  ])
  return new Set([...guides, ...tasks].map((r) => r.clientId))
}

// The mark and the notices exist together or not at all: never told twice, never lost. The worker's search sends
// them within a minute
async function remind(organizationId: string, clientId: string, dueDate: Date): Promise<void> {
  const metadata = { dueDate: dueDate.toISOString().slice(0, 10) }
  await prisma.$transaction(async (tx) => {
    const marked = await tx.clientDueReminder.createMany({ data: [{ clientId, dueDate }], skipDuplicates: true })
    if (marked.count === 0) return
    for (const event of ['DUE_REMINDER', DUE_BELL]) await saveNotice(tx, { event, organizationId, clientId, metadata })
  })
}
