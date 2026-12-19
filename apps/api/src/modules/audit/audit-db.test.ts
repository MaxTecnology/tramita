import { describe, it, expect } from 'vitest'
import { randomUUID } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { prisma } from '@/lib/prisma'
import {
  createTestPlan,
  createTestOrg,
  createTestUser,
  createTestClient,
  createTestBoard,
  createTestColumn,
  createTestTask,
} from '@/test/helpers'

// audit.events is append-only, so tests never clean it: each test writes to its own chain.
const chain = () => `test-${randomUUID()}`

async function append(chainKey: string, summary = 'evento de teste'): Promise<bigint> {
  const rows = await prisma.$queryRaw<{ seq: bigint }[]>`
    SELECT audit.append(
      ${chainKey}, NULL, 'system', NULL, 'Sistema', NULL, NULL, NULL,
      'task.deleted', 'task', ${randomUUID()}, NULL, ${summary}, NULL,
      ${JSON.stringify({ title: ['A', 'B'] })}::jsonb, NULL
    ) AS seq`
  return rows[0].seq
}

async function verify(chainKey: string) {
  const rows = await prisma.$queryRaw<{ ok: boolean; broken_seq: bigint | null }[]>`
    SELECT ok, broken_seq FROM audit.verify_chain(${chainKey})`
  return { ok: rows[0].ok, brokenSeq: rows[0].broken_seq === null ? null : Number(rows[0].broken_seq) }
}

// Behind-the-trigger edits, the way someone with owner access to the database would do it. All in one
// transaction, so the trigger is never seen disabled by anyone else.
async function tamper(sql: string) {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('ALTER TABLE audit.events DISABLE TRIGGER USER')
    await tx.$executeRawUnsafe(sql)
    await tx.$executeRawUnsafe('ALTER TABLE audit.events ENABLE TRIGGER USER')
  })
}

function monthPartition(offset: number): string {
  const now = new Date()
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1))
  return `events_${d.getUTCFullYear()}_${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

describe('task ↔ column foreign key', () => {
  it('a column that still has tasks cannot be deleted', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const user = await createTestUser(org.id)
    const client = await createTestClient(org.id)
    const board = await createTestBoard(org.id, client.id)
    const column = await createTestColumn(board.id)
    const task = await createTestTask(column.id, user.id)

    await expect(prisma.column.delete({ where: { id: column.id } })).rejects.toThrow()
    expect(await prisma.task.findUnique({ where: { id: task.id } })).not.toBeNull()
  })
})

describe('audit trail in the database', () => {
  it('append numbers a chain 1, 2, 3 and verify_chain says ok', async () => {
    const key = chain()
    expect([await append(key), await append(key), await append(key)]).toEqual([1n, 2n, 3n])
    expect(await verify(key)).toEqual({ ok: true, brokenSeq: null })
  })

  it('two chains do not share seq', async () => {
    const a = chain()
    const b = chain()
    await append(a)
    await append(a)
    expect(await append(b)).toBe(1n)
    expect(await append(a)).toBe(3n)
  })

  it('20 concurrent appends on the same chain get seq 1..20 with no gap', async () => {
    const key = chain()
    const seqs = await Promise.all(Array.from({ length: 20 }, () => prisma.$transaction((tx) =>
      tx.$queryRaw<{ seq: bigint }[]>`
        SELECT audit.append(${key}, NULL, 'system', NULL, 'Sistema', NULL, NULL, NULL,
          'task.deleted', 'task', ${randomUUID()}, NULL, 'concorrente', NULL, NULL, NULL) AS seq`)))
    expect(seqs.map((r) => Number(r[0].seq)).sort((x, y) => x - y)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1))
    expect(await verify(key)).toEqual({ ok: true, brokenSeq: null })
  })

  it('UPDATE, DELETE and TRUNCATE are refused on the parent, on a monthly partition and on events_default', async () => {
    const key = chain()
    await append(key)
    // Row triggers only fire on rows: put one in events_default too (a date no monthly partition covers).
    await prisma.$executeRawUnsafe(`
      INSERT INTO audit.events (id, chain_key, seq, created_at, actor_type, action, entity_type, entity_id, summary, prev_hash, hash)
      VALUES (gen_random_uuid(), '${key}', 99, '2099-01-01T00:00:00Z', 'system', 'task.deleted', 'task', 'x', 'x', '\\x', '\\x')`)
    for (const table of ['audit.events', `audit.${monthPartition(0)}`, 'audit.events_default']) {
      await expect(prisma.$executeRawUnsafe(`UPDATE ${table} SET summary = 'x' WHERE chain_key = '${key}'`))
        .rejects.toThrow(/append-only/)
      await expect(prisma.$executeRawUnsafe(`DELETE FROM ${table} WHERE chain_key = '${key}'`))
        .rejects.toThrow(/append-only/)
      await expect(prisma.$executeRawUnsafe(`TRUNCATE ${table}`)).rejects.toThrow(/append-only/)
    }
  })

  it('chain heads cannot be deleted, truncated or moved by hand', async () => {
    const key = chain()
    await append(key)
    await expect(prisma.$executeRawUnsafe(`DELETE FROM audit.chain_heads WHERE chain_key = '${key}'`))
      .rejects.toThrow(/append-only/)
    await expect(prisma.$executeRawUnsafe('TRUNCATE audit.chain_heads')).rejects.toThrow(/append-only/)
    await expect(prisma.$executeRawUnsafe(`UPDATE audit.chain_heads SET seq = 0 WHERE chain_key = '${key}'`))
      .rejects.toThrow(/append-only/)
  })

  it('a row changed behind the trigger breaks the chain at its seq', async () => {
    const key = chain()
    await append(key)
    await append(key)
    await append(key)
    await tamper(`UPDATE audit.events SET summary = 'adulterado' WHERE chain_key = '${key}' AND seq = 2`)
    expect(await verify(key)).toEqual({ ok: false, brokenSeq: 2 })
  })

  it('a row removed from the middle behind the trigger is a gap at its seq', async () => {
    const key = chain()
    await append(key)
    await append(key)
    await append(key)
    await tamper(`DELETE FROM audit.events WHERE chain_key = '${key}' AND seq = 2`)
    expect(await verify(key)).toEqual({ ok: false, brokenSeq: 2 })
  })

  it('deleting the last rows behind the trigger is detected against chain_heads', async () => {
    const key = chain()
    await append(key)
    await append(key)
    await append(key)
    await tamper(`DELETE FROM audit.events WHERE chain_key = '${key}' AND seq >= 2`)
    expect(await verify(key)).toEqual({ ok: false, brokenSeq: 2 })
  })

  it('recomputing event_digest of a stored row gives its hash', async () => {
    const key = chain()
    await append(key)
    await append(key)
    const rows = await prisma.$queryRaw<{ same: boolean }[]>`
      SELECT audit.event_digest(e.prev_hash, e) = e.hash AS same FROM audit.events e WHERE e.chain_key = ${key}`
    expect(rows).toHaveLength(2)
    expect(rows.every((r) => r.same)).toBe(true)
  })

  it('partitions exist for this month and the next 3, plus default, each with a TRUNCATE trigger', async () => {
    const expected = [0, 1, 2, 3].map(monthPartition).concat('events_default')
    const rows = await prisma.$queryRaw<{ name: string; truncate_guarded: boolean }[]>`
      SELECT c.relname AS name,
             EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = c.oid AND t.tgname = 'events_no_truncate') AS truncate_guarded
        FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
       WHERE i.inhparent = 'audit.events'::regclass`
    for (const name of expected) {
      expect(rows.find((r) => r.name === name)).toEqual({ name, truncate_guarded: true })
    }
  })

  it('ensure_partitions is idempotent (second call returns 0)', async () => {
    await prisma.$queryRaw`SELECT audit.ensure_partitions(3)`
    const rows = await prisma.$queryRaw<{ created: number }[]>`SELECT audit.ensure_partitions(3) AS created`
    expect(rows[0].created).toBe(0)
  })

  // Every migration that defines the audit schema, in order: re-running only the first one would leave
  // the database with its older ensure_partitions.
  it('running the audit migrations again does not fail', async () => {
    const dir = join(__dirname, '../../../prisma/migrations')
    const names = readdirSync(dir)
      .filter((d) => d.endsWith('_audit_schema') || d.endsWith('_audit_partitions_lock_guard'))
      .sort()
    expect(names).toHaveLength(2)
    for (const name of names) {
      const sql = readFileSync(join(dir, name, 'migration.sql'), 'utf8')
      expect(sql).not.toContain('$migration$')
      await prisma.$executeRawUnsafe(`DO $outer$ BEGIN EXECUTE $migration$${sql}$migration$; END $outer$`)
    }
  })
})
