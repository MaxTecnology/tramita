import { afterEach, describe, it, expect, vi } from 'vitest'
import { app } from '@/test/setup'
import { prisma } from '@/lib/prisma'
import { openSecret, sealSecret } from '@/lib/encryption'
import { createTestPlan, createTestOrg, createTestUser, getAuthHeader } from '@/test/helpers'

afterEach(() => { vi.unstubAllEnvs() })

describe('PATCH /notifications/config', () => {
  it('persiste taskBlocked: false e o GET subsequente confirma', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const user = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const auth = await getAuthHeader(user.email, 'Test@1234')

    const patchRes = await app.inject({
      method: 'PATCH',
      url: '/notifications/config',
      headers: { authorization: auth },
      payload: { taskBlocked: false },
    })
    expect(patchRes.statusCode).toBe(200)

    const getRes = await app.inject({
      method: 'GET',
      url: '/notifications/config',
      headers: { authorization: auth },
    })
    expect(getRes.statusCode).toBe(200)
    expect(JSON.parse(getRes.body).taskBlocked).toBe(false)
  })

  it('persiste recurringGenerationFailed e documentRejected (campos adicionados pra nivelar todos os eventos ao mesmo controle)', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const user = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const auth = await getAuthHeader(user.email, 'Test@1234')

    const patchRes = await app.inject({
      method: 'PATCH',
      url: '/notifications/config',
      headers: { authorization: auth },
      payload: { recurringGenerationFailed: false, documentRejected: false },
    })
    expect(patchRes.statusCode).toBe(200)

    const getRes = await app.inject({
      method: 'GET',
      url: '/notifications/config',
      headers: { authorization: auth },
    })
    expect(getRes.statusCode).toBe(200)
    const body = JSON.parse(getRes.body)
    expect(body.recurringGenerationFailed).toBe(false)
    expect(body.documentRejected).toBe(false)
  })

  it('persiste thresholds de SLA e o GET subsequente confirma', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const user = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const auth = await getAuthHeader(user.email, 'Test@1234')

    const patchRes = await app.inject({
      method: 'PATCH',
      url: '/notifications/config',
      headers: { authorization: auth },
      payload: { slaTargetWarningDays: 5, slaDueCriticalDays: 2, slaDigestEnabled: false },
    })
    expect(patchRes.statusCode).toBe(200)

    const getRes = await app.inject({
      method: 'GET',
      url: '/notifications/config',
      headers: { authorization: auth },
    })
    expect(getRes.statusCode).toBe(200)
    const body = JSON.parse(getRes.body)
    expect(body.slaTargetWarningDays).toBe(5)
    expect(body.slaDueCriticalDays).toBe(2)
    expect(body.slaDigestEnabled).toBe(false)
  })

  it('persiste lateClosureThresholdDays e o GET subsequente confirma', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const user = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const auth = await getAuthHeader(user.email, 'Test@1234')

    const patchRes = await app.inject({
      method: 'PATCH',
      url: '/notifications/config',
      headers: { authorization: auth },
      payload: { lateClosureThresholdDays: 5 },
    })
    expect(patchRes.statusCode).toBe(200)

    const getRes = await app.inject({ method: 'GET', url: '/notifications/config', headers: { authorization: auth } })
    expect(JSON.parse(getRes.body).lateClosureThresholdDays).toBe(5)
  })

  it('removes the saved WhatsApp token with null; a save without the field keeps it', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const user = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const auth = await getAuthHeader(user.email, 'Test@1234')
    const save = (payload: Record<string, unknown>) =>
      app.inject({ method: 'PATCH', url: '/notifications/config', headers: { authorization: auth }, payload })
    const preview = async () =>
      JSON.parse((await app.inject({ method: 'GET', url: '/notifications/config', headers: { authorization: auth } })).body).maximizebotTokenPreview

    await save({ maximizebotToken: 'Bearer token-de-teste-123456' })
    await save({ taskMoved: false })
    expect(await preview()).toContain('Bearer')

    expect((await save({ maximizebotToken: null })).statusCode).toBe(200)
    expect(await preview()).toBeNull()
  })

  it('never answers the token, not even to whoever saves it', async () => {
    const org = await createTestOrg((await createTestPlan()).id)
    const auth = await getAuthHeader((await createTestUser(org.id, { role: 'ORG_ADMIN' })).email, 'Test@1234')
    const save = (payload: Record<string, unknown>) =>
      app.inject({ method: 'PATCH', url: '/notifications/config', headers: { authorization: auth }, payload })
    const token = 'Bearer token-de-teste-123456'
    for (const res of [await save({ maximizebotToken: token }), await save({ taskMoved: false })]) {
      expect(res.statusCode).toBe(200)
      expect(res.body).not.toContain(token)
      expect(JSON.parse(res.body)).not.toHaveProperty('maximizebotToken')
      expect(JSON.parse(res.body).maximizebotTokenPreview).toContain('Bearer')
    }
  })

  it('a blank token keeps the saved one, and spaces around it are dropped', async () => {
    const org = await createTestOrg((await createTestPlan()).id)
    const auth = await getAuthHeader((await createTestUser(org.id, { role: 'ORG_ADMIN' })).email, 'Test@1234')
    for (const maximizebotToken of ['  Bearer token-de-teste  ', '   ', '']) {
      await app.inject({ method: 'PATCH', url: '/notifications/config', headers: { authorization: auth }, payload: { maximizebotToken } })
      const row = await prisma.notificationConfig.findUnique({ where: { organizationId: org.id } })
      expect(row?.maximizebotToken).not.toContain('token-de-teste')
      expect(openSecret(row!.maximizebotToken!)).toBe('Bearer token-de-teste')
    }
  })

  it('an office that never saved anything gets the defaults, even with two first reads at once', async () => {
    const org = await createTestOrg((await createTestPlan()).id)
    const auth = await getAuthHeader((await createTestUser(org.id, { role: 'ORG_ADMIN' })).email, 'Test@1234')
    const read = () => app.inject({ method: 'GET', url: '/notifications/config', headers: { authorization: auth } })
    for (const res of await Promise.all([read(), read(), read()])) {
      expect(res.statusCode).toBe(200)
      expect(JSON.parse(res.body)).toMatchObject({ emailEnabled: true, taskMoved: true, taskCreated: false, maximizebotTokenPreview: null })
    }
  })

  it('without a valid key the token is refused, never saved in plain text; the other settings still save', async () => {
    const org = await createTestOrg((await createTestPlan()).id)
    const auth = await getAuthHeader((await createTestUser(org.id, { role: 'ORG_ADMIN' })).email, 'Test@1234')
    vi.stubEnv('ENCRYPTION_KEY', '')
    const save = (payload: Record<string, unknown>) =>
      app.inject({ method: 'PATCH', url: '/notifications/config', headers: { authorization: auth }, payload })
    expect((await save({ maximizebotToken: 'Bearer token-de-teste' })).statusCode).toBe(503)
    expect((await prisma.notificationConfig.findUnique({ where: { organizationId: org.id } }))?.maximizebotToken ?? null).toBeNull()
    expect((await save({ taskMoved: false })).statusCode).toBe(200)
  })

  it('a token this key cannot open does not break the screen: it still shows there is one', async () => {
    const org = await createTestOrg((await createTestPlan()).id)
    const auth = await getAuthHeader((await createTestUser(org.id, { role: 'ORG_ADMIN' })).email, 'Test@1234')
    await prisma.notificationConfig.create({ data: { organizationId: org.id, maximizebotToken: sealSecret('Bearer x') } })
    vi.stubEnv('ENCRYPTION_KEY', '1'.repeat(64))
    const res = await app.inject({ method: 'GET', url: '/notifications/config', headers: { authorization: auth } })
    expect(res.statusCode).toBe(200)
    expect(JSON.parse(res.body).maximizebotTokenPreview).toBe('••••••••')
  })

  it('the preview of a short token gives nothing away', async () => {
    const org = await createTestOrg((await createTestPlan()).id)
    const auth = await getAuthHeader((await createTestUser(org.id, { role: 'ORG_ADMIN' })).email, 'Test@1234')
    const res = await app.inject({ method: 'PATCH', url: '/notifications/config', headers: { authorization: auth }, payload: { maximizebotToken: 'Bearer abc1234' } })
    expect(JSON.parse(res.body).maximizebotTokenPreview).toBe('••••••••')
  })

  it('a token too long is refused in Portuguese', async () => {
    const org = await createTestOrg((await createTestPlan()).id)
    const auth = await getAuthHeader((await createTestUser(org.id, { role: 'ORG_ADMIN' })).email, 'Test@1234')
    const res = await app.inject({ method: 'PATCH', url: '/notifications/config', headers: { authorization: auth }, payload: { maximizebotToken: 'x'.repeat(2001) } })
    expect(res.statusCode).toBe(400)
    expect(res.body).toContain('Token muito longo')
  })
})
