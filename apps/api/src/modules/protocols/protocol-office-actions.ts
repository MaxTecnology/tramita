import { prisma } from '@/lib/prisma'
import { AppError } from '@/errors/AppError'
import { formatBRL, parseMoney } from '@/lib/money'
import { actorScope, protocolWhere, actableTaskWhere } from '@/modules/staff-scope/staff-scope'
import { MUST_ASSUME } from '@/middlewares/staffScope'
import { assertClientActive } from '@/modules/clients/client-active'
import { createAttachment } from '@/modules/attachments/attachments.service'
import { trail, type UploadPayload } from '@/modules/task-documents/task-documents.service'
import { assertProtocolEditable, replaceProtocolFileCore, tellClientProtocolChanged, lockedProtocolError, discardUploadedAttachment } from './protocol-from-deliverable'

export interface StaffActor {
  id: string
  role: string
}

// "YYYY-MM-DD" → midnight UTC (date-only label)
export function parseDueDate(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new AppError(400, 'Data de vencimento inválida')
  const d = new Date(`${value}T00:00:00.000Z`)
  if (Number.isNaN(d.getTime())) throw new AppError(400, 'Data de vencimento inválida')
  return d
}

const fmtDate = (d: Date | null) => (d ? d.toLocaleDateString('pt-BR', { timeZone: 'UTC' }) : '—')

// Protocol the office user is about to change: visible in their scope (else 404, like "not found")
// and changeable — a member must have assumed the task first (403).
export async function findProtocolForStaff(protocolId: string, organizationId: string, actor: StaffActor) {
  const scope = await actorScope(actor, organizationId)
  const protocol = await prisma.protocol.findFirst({ where: { id: protocolId, organizationId, ...protocolWhere(scope) } })
  if (!protocol) throw new AppError(404, 'Protocolo não encontrado')
  if (scope.kind === 'LIMITED') {
    const actable = await prisma.protocol.count({ where: { id: protocolId, task: actableTaskWhere(scope) } })
    if (!actable) throw new AppError(403, MUST_ASSUME)
  }
  return protocol
}

// Task and delivery behind a protocol (the robot checks a replacement like a delivery); null if not in the org
export async function protocolDeliveryTarget(protocolId: string, organizationId: string) {
  return prisma.protocol.findFirst({ where: { id: protocolId, organizationId }, select: { taskId: true, deliverableId: true } })
}

export async function replaceProtocolFile(
  protocolId: string,
  organizationId: string,
  actor: StaffActor,
  payload: UploadPayload,
  payment: { amount?: string; paymentDueDate?: string } = {},
  options: { warnings?: string[] } = {},
) {
  const protocol = await findProtocolForStaff(protocolId, organizationId, actor)
  assertProtocolEditable(protocol)
  await assertClientActive(protocol.clientId)
  // Amount and due date only mean something on a payment guide
  const amount = protocol.requiresPayment && payment.amount ? parseMoney(payment.amount) : undefined
  const dueDate = protocol.requiresPayment && payment.paymentDueDate ? parseDueDate(payment.paymentDueDate) : undefined

  const attachment = await createAttachment(protocol.taskId, organizationId, actor, payload)
  let updated: Awaited<ReturnType<typeof replaceProtocolFileCore>>
  try {
    updated = await replaceProtocolFileCore(protocol.id, attachment.id, actor, { amount, dueDate })
  } catch (err) {
    await discardUploadedAttachment(attachment.id) // lost to a payment/cancellation: no orphan file
    throw err
  }

  // Keep the delivery checklist in sync with the document the client sees
  if (protocol.deliverableId) {
    await prisma.taskDeliverable.update({
      where: { id: protocol.deliverableId },
      data: {
        attachmentId: attachment.id, deliveredById: actor.id, deliveredAt: new Date(),
        ...(amount !== undefined ? { amount } : {}),
        ...(dueDate !== undefined ? { paymentDueDate: dueDate } : {}),
      },
      select: { name: true },
    }).then(async (deliverable) => {
      // Replaced despite the robot's warnings: kept in the history like a delivery
      if (options.warnings?.length) {
        await trail(protocol.taskId, 'deliverable_delivered_with_warnings', { type: 'user', id: actor.id }, deliverable.name, `${payload.filename} — ${options.warnings.join('; ')}`)
      }
    })
  }
  return updated
}

export async function updateProtocolPayment(
  protocolId: string,
  organizationId: string,
  actor: StaffActor,
  input: { amount?: string; dueDate?: string },
) {
  const protocol = await findProtocolForStaff(protocolId, organizationId, actor)
  assertProtocolEditable(protocol)
  await assertClientActive(protocol.clientId)
  if (!protocol.requiresPayment) throw new AppError(422, 'Esse documento não é uma guia de pagamento')

  const amount = input.amount ? parseMoney(input.amount) : undefined
  const dueDate = input.dueDate ? parseDueDate(input.dueDate) : undefined
  if (amount === undefined && dueDate === undefined) throw new AppError(400, 'Informe o valor ou o vencimento')

  const staff = await prisma.user.findUnique({ where: { id: actor.id }, select: { name: true, email: true } })
  const { before, updated } = await prisma.$transaction(async (tx) => {
    // Two saves at once: the second waits and compares with what the first left
    await tx.$queryRaw`SELECT id FROM protocols WHERE id = ${protocol.id} AND "organizationId" = ${organizationId} FOR NO KEY UPDATE`
    const before = await tx.protocol.findUniqueOrThrow({ where: { id: protocol.id }, select: { amount: true, dueDate: true } })
    const changes: string[] = []
    if (amount !== undefined) changes.push(`${before.amount ? formatBRL(before.amount) : '—'} → ${formatBRL(amount)}`)
    if (dueDate !== undefined) changes.push(`vencimento ${fmtDate(before.dueDate)} → ${fmtDate(dueDate)}`)
    const { count } = await tx.protocol.updateMany({
      where: { id: protocol.id, paidAt: null, cancelledAt: null },
      data: { ...(amount !== undefined ? { amount } : {}), ...(dueDate !== undefined ? { dueDate } : {}) },
    })
    if (count === 0) throw await lockedProtocolError(tx, protocol.id)
    if (protocol.deliverableId) {
      await tx.taskDeliverable.update({
        where: { id: protocol.deliverableId },
        data: { ...(amount !== undefined ? { amount } : {}), ...(dueDate !== undefined ? { paymentDueDate: dueDate } : {}) },
      })
    }
    await tx.protocolEvent.create({
      data: {
        protocolId: protocol.id, type: 'AMOUNT_CHANGED', actorType: 'user', actorId: actor.id,
        actorName: staff?.name ?? null, actorEmail: staff?.email ?? null, detail: changes.join('; '),
      },
    })
    return { before, updated: await tx.protocol.findUniqueOrThrow({ where: { id: protocol.id } }) }
  })
  // Saved again with the same values: nothing to tell
  const changed = String(updated.amount) !== String(before.amount) || fmtDate(updated.dueDate) !== fmtDate(before.dueDate)
  if (changed) await tellClientProtocolChanged(updated, { userId: actor.id, name: staff?.name ?? 'Escritório' })
  return updated
}

// Exception path (document that should never exist, e.g. sent to the wrong client): leaves the
// client's view and every indicator; file and record are never deleted.
export async function cancelProtocol(protocolId: string, organizationId: string, actor: StaffActor, reason: string) {
  const protocol = await findProtocolForStaff(protocolId, organizationId, actor)
  if (protocol.cancelledAt) throw new AppError(409, 'Esse documento já foi cancelado')

  const staff = await prisma.user.findUnique({ where: { id: actor.id }, select: { name: true, email: true } })
  return prisma.$transaction(async (tx) => {
    const { count } = await tx.protocol.updateMany({
      where: { id: protocol.id, cancelledAt: null },
      data: { cancelledAt: new Date(), cancelledById: actor.id, cancellationReason: reason },
    })
    if (count === 0) throw new AppError(409, 'Esse documento já foi cancelado')
    await tx.protocolEvent.create({
      data: {
        protocolId: protocol.id, type: 'CANCELLED', actorType: 'user', actorId: actor.id,
        actorName: staff?.name ?? null, actorEmail: staff?.email ?? null, detail: reason,
      },
    })
    return tx.protocol.findUniqueOrThrow({ where: { id: protocol.id } })
  })
}
