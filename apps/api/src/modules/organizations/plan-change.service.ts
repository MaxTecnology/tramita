import { asaasErrorReasons, listPendingCharges, updateChargeValue } from '@/lib/asaas'
import { wrapEmailHtml } from '@/lib/email-template'
import { logger } from '@/lib/logger'
import { sendEmail } from '@/lib/mailer'
import { prisma } from '@/lib/prisma'

// The rule of AutoHubs: the new plan is worth from now on, this month stays at the value it had (the
// difference is arranged apart) and the full value starts next month.

const monthInBrazil = (now: Date) => now.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }).slice(0, 7)

// Asaas issues each charge up to 40 days before it is due, and a new value of the subscription does not
// reach the ones already issued: those of the next months are changed one by one. The change of plan is
// already saved here, so a failure is not undone: false = someone has to check the charges by hand.
export async function updateIssuedCharges(change: { organizationId: string; planId: string; subscriptionId: string; value: number }, now: Date = new Date()): Promise<boolean> {
  const { organizationId, planId, subscriptionId, value } = change
  const failed = (err: unknown, chargeId?: string) => logger.error(
    { organizationId, subscriptionId, chargeId, value, asaasErrors: asaasErrorReasons(err), error: err instanceof Error ? err.name : 'unknown' },
    'Troca de plano: cobrança já emitida pode ter ficado com o valor antigo: conferir',
  )
  try {
    return await prisma.$transaction(async (tx) => {
      // Same lock as the change of plan: if another one was saved since, the charges are up to that one
      await tx.$queryRaw`SELECT id FROM organizations WHERE id = ${organizationId} FOR NO KEY UPDATE`
      const org = await tx.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { planId: true } })
      if (org.planId !== planId) return true
      let allChanged = true
      const month = monthInBrazil(now)
      for (const charge of await listPendingCharges(subscriptionId)) {
        if (charge.dueDate.slice(0, 7) <= month || charge.value === value) continue
        try {
          await updateChargeValue(charge, value)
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

interface PlanChange {
  organizationId: string
  officeName: string
  from: { name: string; price: number } // what was charged, which may not be the price of the plan
  to: { name: string; price: number }
  chargesUpdated: boolean | null // null: no subscription in Asaas
}

const brl = (value: number) => value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

// AutoHubs arranges the difference of the month with the office, so it has to know. Best effort: the
// change is in the history of the office either way.
export async function tellAutoHubs({ organizationId, officeName, from, to, chargesUpdated }: PlanChange): Promise<void> {
  const subject = `${officeName} trocou de plano: ${from.name} para ${to.name}`
  const body = [
    `Antes: ${from.name}, ${brl(from.price)} por mês.`,
    `Agora: ${to.name}, ${brl(to.price)} por mês. O limite de clientes já é o do plano novo.`,
    // No amount: with two changes in the month, the charge may already be the higher one
    ...(to.price > from.price ? ['A cobrança deste mês não mudou. Confira quanto o escritório pagou neste mês antes de combinar a diferença.'] : []),
    chargesUpdated === null ? 'Este escritório não tem assinatura no Asaas: o valor precisa ser combinado.'
      : chargesUpdated ? 'As cobranças dos próximos meses já saem com o valor novo.'
        : 'ATENÇÃO: não deu para confirmar o valor das cobranças já emitidas dos próximos meses. Confira no Asaas.',
  ].join('\n\n')
  try {
    const masters = await prisma.user.findMany({ where: { role: 'MASTER', isActive: true }, select: { email: true } })
    if (masters.length === 0) logger.error({ organizationId, from: from.name, to: to.name }, 'Troca de plano: nenhum usuário Master ativo para avisar')
    const sent = await Promise.allSettled(masters.map(({ email }) => sendEmail(email, subject, body, wrapEmailHtml(subject, body))))
    const failures = sent.filter((r) => r.status === 'rejected').length
    if (failures > 0) logger.error({ organizationId, from: from.name, to: to.name, failures }, 'Troca de plano: aviso à AutoHubs não enviado')
  } catch (err) {
    logger.error({ organizationId, from: from.name, to: to.name, error: err instanceof Error ? err.name : 'unknown' }, 'Troca de plano: aviso à AutoHubs não enviado')
  }
}
