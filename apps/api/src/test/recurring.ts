import { prisma } from '@/lib/prisma'
import { createTemplate, type NewTemplate } from '@/modules/recurring-templates/recurring-templates.service'
import {
  createTestPlan, createTestOrg, createTestUser, createTestDepartment, createTestClient, createTestRecurringAssignment,
} from './helpers'
import { generateOccurrence, type GenerationOutcome } from '@/modules/recurring-templates/generate-occurrence'
import { addMonths, occurrencesInMonth, type Occurrence, type OccurrenceRules } from '@/modules/recurring-templates/occurrences'

// The occurrence whose period contains this date: its month, or its week (which may be due in the month beside)
function occurrenceStarting(date: Date, rules: OccurrenceRules): Occurrence | undefined {
  if (rules.periodicity !== 'WEEKLY') return occurrencesInMonth(date, rules)[0]
  const around = [-1, 0, 1].flatMap((n) => occurrencesInMonth(addMonths(date, n), rules))
  return around.find((o) => o.periodStart <= date && date.getTime() < o.periodStart.getTime() + 7 * 86_400_000)
}

// One occurrence given by a date in its month (or week)
export async function generateTaskForAssignment(templateId: string, assignmentId: string, date: Date): Promise<GenerationOutcome> {
  const { template, clientId } = await prisma.recurringTaskAssignment.findUniqueOrThrow({ where: { id: assignmentId }, include: { template: true } })
  const occurrence = occurrenceStarting(date, template)
  if (!occurrence) throw new Error('not due in this month')
  return generateOccurrence({ organizationId: template.organizationId, templateId, clientId, occurrence, allowSkipped: false })
}

export async function generatedTask(templateId: string, assignmentId: string, date: Date | string): Promise<{ taskId: string }> {
  const outcome = await generateTaskForAssignment(templateId, assignmentId, new Date(date))
  if (outcome.status !== 'SUCCESS') throw new Error(`not created: ${outcome.status}`)
  return { taskId: outcome.taskId }
}

const day = (s: string) => new Date(`${s}T00:00:00.000Z`)

// An office with one client and what it takes to create, change and look at its recurring tasks
export async function recurringOffice() {
  const org = await createTestOrg((await createTestPlan()).id)
  const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
  const manager = await createTestUser(org.id, { role: 'ORG_MANAGER' })
  const dept = await createTestDepartment(org.id)
  const client = await createTestClient(org.id, { name: 'ACME' })
  const linked = async (over: Partial<NewTemplate> = {}, clientId = client.id) => {
    const template = await createTemplate(org.id, {
      departmentId: dept.id, title: 'DAS', periodicity: 'MONTHLY', priority: 'MEDIUM', dueDayOfPeriod: 10, dueMonthAnchor: 1, dueBusinessDayRoll: 'NONE',
      competenceMonthOffset: 1, targetOffsetDays: 0, targetBusinessDayRoll: 'NONE', generationMonthOffset: 1, generationDayOfPeriod: 20,
      autoCompleteOnAllActivitiesDone: false, notifyViaWhatsapp: false, notifyViaEmail: false, visibleToClient: true, isActive: true,
      documentRequests: [], documentDeliveries: [], ...over,
    })
    await createTestRecurringAssignment(template.id, org.id, { clientId, startMonth: day('2027-01-01') })
    return template
  }
  const create = async (templateId: string, month = '2027-02', clientId = client.id) => {
    const link = await prisma.recurringTaskAssignment.findUniqueOrThrow({ where: { templateId_clientId: { templateId, clientId } } })
    return generatedTask(templateId, link.id, day(`${month}-01`))
  }
  const generated = async (over: Partial<NewTemplate> = {}) => {
    const template = await linked(over)
    return { template, ...(await create(template.id)) }
  }
  const actor = { id: admin.id, type: 'user' as const, role: 'ORG_ADMIN' }
  return { org, admin, manager, dept, client, linked, create, generated, actor }
}
