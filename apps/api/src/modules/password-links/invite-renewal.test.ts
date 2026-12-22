import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { app } from '@/test/setup'
import { prisma } from '@/lib/prisma'
import { redis } from '@/lib/redis'
import * as mailer from '@/lib/mailer'
import * as maximizebot from '@/lib/maximizebot'
import { createTestClientUser, createTestOrg, createTestPlan } from '@/test/helpers'
import { hashToken, sendInvite } from './password-links.service'
import { inviteRenewalQueue, processInviteRenewal } from './invite-renewal.queue'

let mails: { to: string; text: string }[] = []
let queued: { tokenHash: string }[] = []
beforeEach(() => {
  mails = []; queued = []
  vi.spyOn(mailer, 'sendEmail').mockImplementation(async (to: string, _s: string, text: string) => { mails.push({ to, text }) })
  vi.spyOn(maximizebot, 'sendWhatsApp').mockResolvedValue(undefined as never)
  vi.spyOn(inviteRenewalQueue, 'add').mockImplementation(async (_name, data) => { queued.push(data as { tokenHash: string }); return undefined as never })
})
afterEach(() => { vi.restoreAllMocks() })

const tokenIn = (text: string) => /token=([A-Za-z0-9_-]+)/.exec(text)?.[1] ?? ''
const renew = (token: string) => app.inject({ method: 'POST', url: '/auth/password/token/renew', payload: { token } })
const work = async (data: { tokenHash: string }) => { const job = { data, updateData: async (d: typeof data) => { job.data = d } }; await processInviteRenewal(job); return job }

async function invitee() {
  const org = await createTestOrg((await createTestPlan()).id)
  await prisma.notificationConfig.create({ data: { organizationId: org.id, whatsappEnabled: true, maximizebotToken: 'Bearer t' } })
  const { clientUser } = await createTestClientUser(org.id, { neverSetPassword: true })
  await prisma.clientUser.update({ where: { id: clientUser.id }, data: { phone: '11999998888' } })
  await sendInvite({ clientUserId: clientUser.id })
  const token = tokenIn(mails[0].text)
  mails = []
  vi.mocked(maximizebot.sendWhatsApp).mockClear()
  return { clientUser, token }
}
const expire = (clientUserId: string) => prisma.passwordLink.updateMany({ where: { clientUserId }, data: { expiresAt: new Date(Date.now() - 1000) } })

describe('receber um novo link do convite', () => {
  it('an expired invite gives a new working link, by e-mail only, to the registered address', async () => {
    const { clientUser, token } = await invitee()
    await expire(clientUser.id)
    const res = await renew(token)
    expect(res.statusCode).toBe(202)
    expect(queued).toEqual([{ tokenHash: hashToken(token) }]) // never the token itself
    await work(queued[0])
    expect(mails.map((m) => m.to)).toEqual([clientUser.email])
    expect(maximizebot.sendWhatsApp).not.toHaveBeenCalled()
    const look = await app.inject({ method: 'POST', url: '/auth/password/token/inspect', payload: { token: tokenIn(mails[0].text) } })
    expect(look.statusCode).toBe(200)
  })

  it('same answer and no e-mail for a used, replaced, made-up or reset link, an inactive person or one with a password', async () => {
    const answers: string[] = []
    const refused = async (token: string) => {
      const res = await renew(token)
      answers.push(`${res.statusCode} ${res.body}`)
      const data = queued.pop()
      if (data) await work(data)
    }
    await refused('made-up')
    await refused('')
    const cases: ((id: string) => Promise<unknown>)[] = [
      (id) => prisma.passwordLink.updateMany({ where: { clientUserId: id }, data: { usedAt: new Date() } }),
      (id) => prisma.passwordLink.updateMany({ where: { clientUserId: id }, data: { kind: 'RESET' } }),
      (id) => prisma.clientUser.update({ where: { id }, data: { isActive: false } }),
      (id) => prisma.clientUser.update({ where: { id }, data: { passwordSetAt: new Date() } }),
    ]
    for (const spoil of cases) {
      const { clientUser, token } = await invitee()
      await spoil(clientUser.id)
      await refused(token)
    }
    const replaced = await invitee()
    await sendInvite({ clientUserId: replaced.clientUser.id })
    mails = []
    await refused(replaced.token)
    expect(new Set(answers).size).toBe(1)
    expect(mails).toEqual([])
  })

  it('at most once a minute per person', async () => {
    const { clientUser, token } = await invitee()
    await work({ tokenHash: hashToken(token) })
    const second = tokenIn(mails[0].text)
    await work({ tokenHash: hashToken(second) })
    expect(mails).toHaveLength(1)
    await redis.del(`invite-resend:${clientUser.id}`)
    await work({ tokenHash: hashToken(second) })
    expect(mails).toHaveLength(2)
  })

  it('a failed e-mail is tried again, although the old link is gone', async () => {
    const { clientUser, token } = await invitee()
    vi.mocked(mailer.sendEmail).mockRejectedValueOnce(new Error('down'))
    const job = { data: { tokenHash: hashToken(token) }, updateData: async (d: { tokenHash: string }) => { job.data = d } }
    await expect(processInviteRenewal(job)).rejects.toThrow()
    await processInviteRenewal(job)
    expect(mails.map((m) => m.to)).toEqual([clientUser.email])
  })
})
