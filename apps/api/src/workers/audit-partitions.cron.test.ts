import { describe, it, expect } from 'vitest'
import { ensureAuditPartitions } from '@/workers/audit-partitions.cron'

describe('ensureAuditPartitions', () => {
  it('returns 0 when the next 3 months already exist', async () => {
    await ensureAuditPartitions()
    expect(await ensureAuditPartitions()).toBe(0)
  })
})
