import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'
import { startOfTodayInBRT } from '@/lib/date-only'
import { subscriptionStopped } from '@/lib/subscription'
import { generateOccurrence } from './generate-occurrence'
import { openMonths } from './occurrences'
import { isOwed, occurrenceStates, type OccurrenceState } from './owed-occurrences'
import { noticeClient, officeHoursStart } from './recurring-notices'

// Every day, for every office: what is due in the open months and does not exist yet is created. It looks at
// what is missing, not at whether today is the generation day, so a day without the worker loses nothing.
export async function runDailyCheck(today: Date = startOfTodayInBRT(new Date())): Promise<{ generated: number; failed: number }> {
  const total = { generated: 0, failed: 0 }
  const offices = await prisma.organization.findMany({
    where: { recurringTaskTemplates: { some: { isActive: true } } }, select: { id: true, recurringGenerationDay: true },
  })
  for (const office of offices) {
    try {
      // Nothing is lost: when the office is back, the open months are checked again
      if (await subscriptionStopped(office.id)) continue
      const done = await checkOffice(office, today)
      total.generated += done.generated
      total.failed += done.failed
    } catch (err) {
      // One office never stops the next ones; tomorrow it is checked again
      logger.error({ organizationId: office.id, error: err instanceof Error ? err.name : 'unknown' }, 'recurring tasks of the office not checked')
    }
  }
  logger.info(total, 'recurring tasks checked')
  return total
}

async function checkOffice(office: { id: string; recurringGenerationDay: number }, today: Date): Promise<{ generated: number; failed: number }> {
  const states = await occurrenceStates(office.id, (t) => openMonths(today, office.recurringGenerationDay, t.extraLeadMonths))
  const byClient = new Map<string, OccurrenceState[]>()
  for (const state of states.filter(isOwed)) byClient.set(state.client.id, [...(byClient.get(state.client.id) ?? []), state])

  const done = { generated: 0, failed: 0 }
  // Client by client: all of its tasks, then its one notice
  for (const [clientId, owed] of byClient) {
    try {
      for (const { template, occurrence } of owed) {
        const outcome = await generateOccurrence({ organizationId: office.id, templateId: template.id, clientId, occurrence, allowSkipped: false })
        if (outcome.status === 'SUCCESS') done.generated++
        if (outcome.status === 'FAILED') done.failed++
      }
      await noticeClient(office.id, clientId, officeHoursStart(today))
    } catch (err) {
      logger.error({ organizationId: office.id, clientId, error: err instanceof Error ? err.name : 'unknown' }, 'recurring tasks of the client not checked')
    }
  }
  return done
}
