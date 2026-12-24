import { prisma } from '@/lib/prisma'
import { generateOccurrence, type GenerationOutcome } from '@/modules/recurring-templates/generate-occurrence'
import { occurrenceStarting } from '@/modules/recurring-templates/occurrences'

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
