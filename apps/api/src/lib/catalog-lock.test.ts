import { describe, it, expect, vi } from 'vitest'
import { prisma } from '@/lib/prisma'
import { AppError } from '@/errors/AppError'
import { lockOrgCatalog } from '@/lib/catalog-lock'
import { createTestOrg, createTestPlan } from '@/test/helpers'

// Holds the office catalog lock in its own transaction until release() is called
async function holdLock(organizationId: string) {
  let release!: () => void
  let locked = false
  const held = prisma.$transaction(async (tx) => {
    await lockOrgCatalog(tx, organizationId)
    locked = true
    await new Promise<void>((r) => { release = r })
  })
  await vi.waitFor(() => expect(locked).toBe(true))
  return { release: () => release(), held }
}

describe('lockOrgCatalog', () => {
  it('a second transaction waits for the office catalog lock', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const lock = await holdLock(org.id)
    let acquired = false
    const second = prisma.$transaction(async (tx) => { await lockOrgCatalog(tx, org.id); acquired = true })
    await new Promise((r) => setTimeout(r, 200))
    expect(acquired).toBe(false)
    lock.release(); await lock.held; await second
    expect(acquired).toBe(true)
  })

  it('different offices do not wait for each other', async () => {
    const plan = await createTestPlan()
    const orgA = await createTestOrg(plan.id)
    const orgB = await createTestOrg(plan.id)
    const lock = await holdLock(orgA.id)
    let acquired = false
    const second = prisma.$transaction(async (tx) => { await lockOrgCatalog(tx, orgB.id); acquired = true })
    await vi.waitFor(() => expect(acquired).toBe(true), { timeout: 200 })
    await second
    lock.release(); await lock.held
  })

  it('the wait limit does not leak into the rest of the transaction', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const [before, after] = await prisma.$transaction(async (tx) => {
      const [b] = await tx.$queryRaw<{ value: string }[]>`SELECT current_setting('lock_timeout') AS value`
      await lockOrgCatalog(tx, org.id)
      const [a] = await tx.$queryRaw<{ value: string }[]>`SELECT current_setting('lock_timeout') AS value`
      return [b?.value, a?.value]
    })
    expect(after).toBe(before)
  })

  it('gives up with a clear 409 when the lock is held longer than the lock timeout', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const lock = await holdLock(org.id)
    const second = prisma.$transaction(async (tx) => { await lockOrgCatalog(tx, org.id, '200ms') })
    const err = await second.catch((e: unknown) => e)
    lock.release(); await lock.held
    expect(err).toBeInstanceOf(AppError)
    expect(err).toMatchObject({
      statusCode: 409,
      message: 'Outra gravação de tarefas ou OS deste escritório está em andamento. Tente de novo em instantes.',
    })
  })
})
