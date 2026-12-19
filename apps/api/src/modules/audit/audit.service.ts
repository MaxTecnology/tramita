import { Prisma } from '@prisma/client'
import { AppError } from '@/errors/AppError'
import type { Actor } from '@/modules/tasks/tasks.service'
import type { AuditActor, AuditEvent } from './audit.types'

export const SYSTEM_CHAIN = '_system'
export const BUSY_CHAIN_MESSAGE = 'Muitas alterações ao mesmo tempo neste escritório. Tente de novo.'

// Postgres lock_not_available (55P03): audit.append waited 5s for the office's chain. Raw queries surface it
// as P2010 with the Postgres code in meta.code; P2034 is Prisma's own write-conflict code.
export function isLockTimeout(err: unknown): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError)) return false
  if (err.code === 'P2034') return true
  return err.code === 'P2010' && err.meta?.code === '55P03'
}

// Records one event in the audit trail. Must run inside the action's interactive transaction and be its
// LAST statement: the chain lock is then held only until the commit, and a rolled-back action leaves no
// event (nor an event without its action).
export async function recordAudit(tx: Prisma.TransactionClient, actor: AuditActor, event: AuditEvent): Promise<bigint> {
  try {
    const rows = await tx.$queryRaw<{ seq: bigint }[]>`
      SELECT audit.append(
        ${event.organizationId ?? SYSTEM_CHAIN}, ${event.organizationId},
        ${actor.type}, ${actor.id}, ${actor.name}, ${actor.role}, ${actor.ip}, ${actor.userAgent},
        ${event.action}, ${event.entityType}, ${event.entityId}, ${event.clientId},
        ${event.summary}, ${event.reason ?? null},
        ${event.changes ? JSON.stringify(event.changes) : null}::jsonb,
        ${event.snapshot ? JSON.stringify(event.snapshot) : null}::jsonb
      ) AS seq`
    return rows[0].seq
  } catch (err) {
    if (isLockTimeout(err)) throw new AppError(503, BUSY_CHAIN_MESSAGE)
    throw err
  }
}

export function toAuditActor(actor: Actor, name: string): AuditActor {
  return {
    type: actor.type === 'client' ? 'client_user' : 'user',
    id: actor.id,
    name,
    role: actor.role ?? null,
    ip: actor.ip ?? null,
    userAgent: actor.userAgent ?? null,
  }
}
