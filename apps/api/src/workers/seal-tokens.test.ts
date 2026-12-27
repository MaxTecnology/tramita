import { afterEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'
import { isSealed, openSecret, sealSecret } from '@/lib/encryption'
import { createTestOrg, createTestPlan } from '@/test/helpers'
import { sealSavedTokens } from './seal-tokens'

const tokenOf = async (organizationId: string) =>
  (await prisma.notificationConfig.findUniqueOrThrow({ where: { organizationId } })).maximizebotToken

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks() })

describe('sealSavedTokens', () => {
  it('encrypts what was saved in plain text, once, and leaves who has no token alone', async () => {
    const plan = await createTestPlan()
    const [a, b] = [await createTestOrg(plan.id), await createTestOrg(plan.id)]
    await prisma.notificationConfig.create({ data: { organizationId: a.id, maximizebotToken: 'Bearer antigo' } })
    await prisma.notificationConfig.create({ data: { organizationId: b.id } })
    expect(await sealSavedTokens()).toBe(1)
    const sealed = await tokenOf(a.id)
    expect(isSealed(sealed!)).toBe(true)
    expect(openSecret(sealed!)).toBe('Bearer antigo')
    expect(await tokenOf(b.id)).toBeNull()
    expect(await sealSavedTokens()).toBe(0)
    expect(await tokenOf(a.id)).toBe(sealed)
  })

  it('without the key nothing is lost and the worker still starts', async () => {
    const org = await createTestOrg((await createTestPlan()).id)
    await prisma.notificationConfig.create({ data: { organizationId: org.id, maximizebotToken: 'Bearer antigo' } })
    vi.stubEnv('ENCRYPTION_KEY', '')
    expect(await sealSavedTokens()).toBe(0)
    expect(await tokenOf(org.id)).toBe('Bearer antigo')
  })

  it('says so when the key is missing or is not the one the tokens were saved with', async () => {
    const org = await createTestOrg((await createTestPlan()).id)
    await prisma.notificationConfig.create({ data: { organizationId: org.id, maximizebotToken: sealSecret('Bearer x') } })
    const error = vi.spyOn(logger, 'error').mockImplementation(() => undefined)
    await sealSavedTokens()
    expect(error.mock.calls).toEqual([])
    vi.stubEnv('ENCRYPTION_KEY', '1'.repeat(64))
    await sealSavedTokens()
    vi.stubEnv('ENCRYPTION_KEY', '')
    await sealSavedTokens()
    expect(error).toHaveBeenCalledTimes(2)
    expect(error).toHaveBeenLastCalledWith({ unreadable: 1 }, expect.stringContaining('ENCRYPTION_KEY is missing or'))
  })

  // Last in the file: undoing a spy on a Prisma model leaves the method broken for the next test
  it('a token the office changes meanwhile is not overwritten by the old one', async () => {
    const org = await createTestOrg((await createTestPlan()).id)
    await prisma.notificationConfig.create({ data: { organizationId: org.id, maximizebotToken: 'Bearer antigo' } })
    const read = vi.spyOn(prisma.notificationConfig, 'findMany')
    const rows = await prisma.notificationConfig.findMany({ where: { organizationId: org.id } })
    read.mockResolvedValueOnce(rows)
    await prisma.notificationConfig.update({ where: { organizationId: org.id }, data: { maximizebotToken: 'Bearer novo' } })
    expect(await sealSavedTokens()).toBe(0)
    expect(openSecret((await tokenOf(org.id))!)).toBe('Bearer novo')
  })
})
