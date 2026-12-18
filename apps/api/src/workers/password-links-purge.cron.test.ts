import { describe, expect, it } from 'vitest'
import { prisma } from '@/lib/prisma'
import { createTestPlan, createTestOrg, createTestUser } from '@/test/helpers'
import { purgeOldPasswordLinks } from './password-links-purge.cron'

const DAY = 24 * 60 * 60 * 1000

describe('limpeza dos links de senha', () => {
  it('removes links used over 30 days ago and links expired over 7 days ago; keeps open and recent ones', async () => {
    const org = await createTestOrg((await createTestPlan()).id)
    const user = await createTestUser(org.id)
    const now = new Date('2026-12-18T06:00:00Z')
    const at = (days: number) => new Date(now.getTime() - days * DAY)
    const link = (tokenHash: string, data: { expiresAt: Date; usedAt?: Date }) =>
      prisma.passwordLink.create({ data: { userId: user.id, kind: 'RESET', tokenHash, ...data } })

    await link('used-old', { expiresAt: at(40), usedAt: at(31) })
    await link('used-recent', { expiresAt: at(5), usedAt: at(10) })
    await link('expired-old', { expiresAt: at(8) })
    await link('expired-recent', { expiresAt: at(2) })
    await link('open', { expiresAt: new Date(now.getTime() + DAY) })

    expect(await purgeOldPasswordLinks(now)).toBe(2)
    const left = (await prisma.passwordLink.findMany({ select: { tokenHash: true } })).map((l) => l.tokenHash).sort()
    expect(left).toEqual(['expired-recent', 'open', 'used-recent'])
  })
})
