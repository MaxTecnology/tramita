import { describe, it, expect, vi, afterEach } from 'vitest'
import { randomUUID } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'
import { ensureAuditPartitions, runAuditPartitions } from '@/workers/audit-partitions.cron'

const ROLLBACK = new Error('rollback')

// Runs fn in a transaction that is always rolled back: audit rows can never be deleted, so a test that
// writes one must never commit it.
async function inRolledBackTx<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  let result: T | undefined
  await prisma.$transaction(async (tx) => {
    result = await fn(tx)
    throw ROLLBACK
  }).catch((error: unknown) => { if (error !== ROLLBACK) throw error })
  return result as T
}

// A row in the default partition, as if the month had no partition when it was written.
async function strandEvent(tx: Prisma.TransactionClient) {
  await tx.$executeRaw`
    INSERT INTO audit.events_default (id, chain_key, seq, created_at, actor_type, action, entity_type, entity_id,
                                      summary, prev_hash, hash)
    VALUES (${randomUUID()}::uuid, '_test', 1, '2099-01-15T00:00:00Z', 'system', 'test.stranded', 'test', 'x',
            'stranded', '\\x00'::bytea, '\\x00'::bytea)`
}

describe('ensureAuditPartitions', () => {
  afterEach(() => { vi.restoreAllMocks() })

  it('returns 0 when the next 3 months already exist', async () => {
    await ensureAuditPartitions()
    expect((await ensureAuditPartitions()).created).toBe(0)
  })

  // The test database already holds stranded rows written on purpose by audit-db.test.ts (audit rows
  // are never deleted), so these count from a baseline instead of from zero.
  it('counts the events stranded in events_default', async () => {
    const before = (await ensureAuditPartitions()).stranded
    const { stranded } = await inRolledBackTx(async (tx) => {
      await strandEvent(tx)
      return ensureAuditPartitions(tx)
    })
    expect(stranded).toBe(before + 1)
  })

  it('logs an error when events are stranded in events_default', async () => {
    const before = (await ensureAuditPartitions()).stranded
    const error = vi.spyOn(logger, 'error')
    await inRolledBackTx(async (tx) => {
      await strandEvent(tx)
      await runAuditPartitions(tx)
    })
    expect(error).toHaveBeenCalledWith({ stranded: before + 1 }, 'audit events stranded in events_default')
  })

  // Creating a partition takes ACCESS EXCLUSIVE on audit.events: it must give up fast instead of queueing
  // every audited write behind it, and two workers must not run it at the same time.
  it('creating partitions waits at most 3s for a lock, without changing the caller\'s setting', async () => {
    const [fn] = await prisma.$queryRaw<{ config: string[] | null }[]>`
      SELECT proconfig AS config FROM pg_proc WHERE oid = 'audit.ensure_partitions(int)'::regprocedure`
    expect(fn.config).toContain('lock_timeout=3s')
  })

  it('creating partitions holds an advisory lock so two workers never run it at once', async () => {
    const held = await inRolledBackTx(async (tx) => {
      await tx.$queryRaw`SELECT audit.ensure_partitions(3)`
      const [row] = await tx.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM pg_locks
        WHERE locktype = 'advisory' AND pid = pg_backend_pid() AND objid = hashtext('audit.ensure_partitions')::oid`
      return row.n
    })
    expect(held).toBe(1)
  })

  // A second worker arriving while the first one creates partitions leaves at once with 0 (the first does
  // the work) instead of failing after the lock timeout
  it('a second caller while the lock is held returns 0 at once, without an error', async () => {
    const result = await inRolledBackTx(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('audit.ensure_partitions'))`
      const started = Date.now()
      const created = await ensureAuditPartitions() // another connection
      return { created: created.created, ms: Date.now() - started }
    })
    expect(result.created).toBe(0)
    expect(result.ms).toBeLessThan(1000)
  })
})
