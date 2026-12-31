import { asaasErrorReasons, listPendingCharges, updateChargeValue } from '@/lib/asaas'
import { wrapEmailHtml } from '@/lib/email-template'
import { logger } from '@/lib/logger'
import { sendEmail } from '@/lib/mailer'
import { prisma } from '@/lib/prisma'

// The rule of AutoHubs: the new plan is worth from now on, this month stays at the value it had (the
// difference is arranged apart) and the full value starts next month.

export interface PlanChange {
  historyId: string // the PLAN_CHANGED row: it exists only if the change was saved
  organizationId: string
  planId: string
  subscriptionId: string | null // null: nothing in Asaas to change
  by: 'OFFICE' | 'MASTER'
  from: { name: string; price: number } // what was charged, which may not be the price of the plan
  to: { name: string; price: number }
}

const monthInBrazil = (now: Date) => now.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }).slice(0, 7)

// May run more than once for the same change: a charge with the right value is left alone
export async function finishPlanChange(change: PlanChange, lastAttempt: boolean): Promise<void> {
  const { organizationId, by } = change
  // Waits for the change being saved right now, if it is
  const saved = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM organizations WHERE id = ${organizationId} FOR NO KEY UPDATE`
    return tx.subscriptionHistory.findFirst({ where: { id: change.historyId, organizationId }, select: { createdAt: true, organization: { select: { name: true } } } })
  }, { timeout: 90_000 })
  if (!saved) {
    // Undone, or the API stopped between the billing and the commit: then the value there is the new one
    logger.warn({ organizationId, subscriptionId: change.subscriptionId, expectedValue: change.from.price, attemptedValue: change.to.price }, 'Troca de plano que não foi salva: conferir o valor da assinatura no Asaas')
    return
  }

  const chargesUpdated = change.subscriptionId ? await updateIssuedCharges(change, change.subscriptionId, saved.createdAt) : null
  if (chargesUpdated === false && !lastAttempt) throw new Error('Troca de plano: cobranças já emitidas ainda não alteradas')
  if (by === 'OFFICE' || chargesUpdated === false) await tellAutoHubs(change, saved.organization.name, chargesUpdated)
}

// Asaas issues each charge up to 40 days before it is due, and a new value of the subscription does not
// reach the ones already issued: those of the next months are changed one by one.
async function updateIssuedCharges({ organizationId, planId, to }: PlanChange, subscriptionId: string, changedAt: Date): Promise<boolean> {
  const failed = (err: unknown, chargeId?: string) => logger.warn(
    { organizationId, subscriptionId, chargeId, value: to.price, asaasErrors: asaasErrorReasons(err), error: err instanceof Error ? err.name : 'unknown' },
    'Troca de plano: cobrança já emitida ainda com o valor antigo',
  )
  try {
    return await prisma.$transaction(async (tx) => {
      // Same lock as the change of plan: if another one was saved since, the charges are up to that one
      await tx.$queryRaw`SELECT id FROM organizations WHERE id = ${organizationId} FOR NO KEY UPDATE`
      const org = await tx.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { planId: true, asaasSubscriptionId: true } })
      if (org.planId !== planId || org.asaasSubscriptionId !== subscriptionId) return true
      // The month of the change, not the one of this attempt, which may come after midnight of the last day
      const month = monthInBrazil(changedAt)
      const { charges, hasMore } = await listPendingCharges(subscriptionId)
      let allChanged = !hasMore
      for (const charge of charges) {
        if (charge.dueDate.slice(0, 7) <= month || charge.value === to.price) continue
        try {
          await updateChargeValue(charge, to.price)
        } catch (err) {
          failed(err, charge.id)
          allChanged = false
        }
      }
      return allChanged
    }, { timeout: 90_000 }) // the list and up to two charges, 15 s each, after waiting for the lock
  } catch (err) {
    failed(err)
    return false
  }
}

const brl = (value: number) => value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

// AutoHubs arranges the difference of the month with the office, so it has to know
async function tellAutoHubs({ historyId, organizationId, by, from, to }: PlanChange, officeName: string, chargesUpdated: boolean | null): Promise<void> {
  const subject = by === 'OFFICE'
    ? `${officeName} trocou de plano: ${from.name} para ${to.name}`
    : `Confira as cobranças de ${officeName}: plano ${from.name} para ${to.name}`
  const body = [
    `Antes: ${from.name}, ${brl(from.price)} por mês.`,
    `Agora: ${to.name}, ${brl(to.price)} por mês. O limite de clientes já é o do plano novo.`,
    // No amount: with two changes in the month, the charge may already be the higher one
    ...(to.price > from.price ? ['A cobrança deste mês não mudou. Confira quanto o escritório pagou neste mês antes de combinar a diferença.'] : []),
    chargesUpdated === null ? 'Este escritório não tem assinatura no Asaas: o valor precisa ser combinado.'
      : chargesUpdated ? 'As cobranças dos próximos meses já saem com o valor novo.'
        : 'ATENÇÃO: não deu para confirmar o valor das cobranças já emitidas dos próximos meses. Confira no Asaas.',
  ].join('\n\n')
  const masters = await prisma.user.findMany({ where: { role: 'MASTER', isActive: true }, select: { id: true, email: true } })
  if (masters.length === 0) logger.error({ organizationId, from: from.name, to: to.name }, 'Troca de plano: nenhum usuário Master ativo para avisar')
  // Same key on a new attempt: who already got it does not get it again, unless what it says changed
  const sent = await Promise.allSettled(masters.map(({ id, email }) =>
    sendEmail(email, subject, body, wrapEmailHtml(subject, body), undefined, `plan-change-${historyId}-${id}-${chargesUpdated === false ? 'check' : 'ok'}`)))
  const failure = sent.find((r) => r.status === 'rejected')
  if (failure) throw failure.reason
}
