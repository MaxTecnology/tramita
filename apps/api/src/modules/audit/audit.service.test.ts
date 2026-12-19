import { describe, it, expect } from 'vitest'
import { randomUUID } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { recordAudit } from '@/modules/audit/audit.service'
import type { AuditActor, AuditEvent } from '@/modules/audit/audit.types'

const actor: AuditActor = {
  type: 'user',
  id: 'user-1',
  name: 'Ana Souza',
  role: 'ORG_ADMIN',
  ip: '10.0.0.1',
  userAgent: 'vitest',
}

// audit.events is never cleaned: each test uses its own organization id, which is also the chain key.
function event(organizationId: string | null, overrides: Partial<AuditEvent> = {}): AuditEvent {
  return {
    organizationId,
    action: 'task.disregarded',
    entityType: 'task',
    entityId: randomUUID(),
    clientId: 'client-1',
    summary: 'Ana Souza desconsiderou a tarefa "DAS 12/2026"',
    reason: 'gerada em duplicidade',
    changes: { status: ['OPEN', 'DISREGARDED'] },
    snapshot: { title: 'DAS 12/2026' },
    ...overrides,
  }
}

interface StoredEvent {
  chain_key: string
  organization_id: string | null
  seq: bigint
  actor_type: string
  actor_id: string | null
  actor_name: string | null
  actor_role: string | null
  ip: string | null
  user_agent: string | null
  action: string
  entity_type: string
  entity_id: string
  client_id: string | null
  summary: string
  reason: string | null
  changes: unknown
  snapshot: unknown
}

function stored(entityId: string) {
  return prisma.$queryRaw<StoredEvent[]>`
    SELECT chain_key, organization_id, seq, actor_type, actor_id, actor_name, actor_role, ip, user_agent,
           action, entity_type, entity_id, client_id, summary, reason, changes, snapshot
      FROM audit.events WHERE entity_id = ${entityId}`
}

describe('recordAudit', () => {
  it('an event recorded in a committed transaction is stored with actor, org, client, reason, changes and snapshot', async () => {
    const orgId = `org-${randomUUID()}`
    const e = event(orgId)
    const seq = await prisma.$transaction((tx) => recordAudit(tx, actor, e))

    expect(seq).toBe(1n)
    expect(await stored(e.entityId)).toEqual([{
      chain_key: orgId,
      organization_id: orgId,
      seq: 1n,
      actor_type: 'user',
      actor_id: 'user-1',
      actor_name: 'Ana Souza',
      actor_role: 'ORG_ADMIN',
      ip: '10.0.0.1',
      user_agent: 'vitest',
      action: 'task.disregarded',
      entity_type: 'task',
      entity_id: e.entityId,
      client_id: 'client-1',
      summary: 'Ana Souza desconsiderou a tarefa "DAS 12/2026"',
      reason: 'gerada em duplicidade',
      changes: { status: ['OPEN', 'DISREGARDED'] },
      snapshot: { title: 'DAS 12/2026' },
    }])
  })

  it('an event recorded in a transaction that throws afterwards leaves nothing', async () => {
    const e = event(`org-${randomUUID()}`)
    await expect(prisma.$transaction(async (tx) => {
      await recordAudit(tx, actor, e)
      throw new Error('action failed after the audit')
    })).rejects.toThrow('action failed after the audit')

    expect(await stored(e.entityId)).toEqual([])
  })

  it('an event without organization goes to the _system chain', async () => {
    const e = event(null, { clientId: null, reason: undefined, changes: undefined, snapshot: undefined })
    await prisma.$transaction((tx) => recordAudit(tx, { ...actor, type: 'master', role: 'MASTER' }, e))

    const [row] = await stored(e.entityId)
    expect(row).toMatchObject({ chain_key: '_system', organization_id: null, actor_type: 'master', reason: null, changes: null, snapshot: null })
  })

  it('a lock timeout on the chain becomes 503 "Muitas alterações ao mesmo tempo neste escritório. Tente de novo."', async () => {
    const orgId = `org-${randomUUID()}`
    await prisma.$transaction((tx) => recordAudit(tx, actor, event(orgId)))

    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => { release = resolve })
    let locked: () => void = () => {}
    const isLocked = new Promise<void>((resolve) => { locked = resolve })
    const holder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT seq FROM audit.chain_heads WHERE chain_key = ${orgId} FOR UPDATE`
      locked()
      await held
    }, { timeout: 15_000 })

    await isLocked
    try {
      await expect(prisma.$transaction((tx) => recordAudit(tx, actor, event(orgId)), { timeout: 15_000 }))
        .rejects.toMatchObject({ statusCode: 503, message: 'Muitas alterações ao mesmo tempo neste escritório. Tente de novo.' })
    } finally {
      release()
      await holder
    }
  }, 20_000)
})
