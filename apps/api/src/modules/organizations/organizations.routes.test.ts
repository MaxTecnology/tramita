import { describe, it, expect, beforeEach, vi } from 'vitest'
import * as mailer from '@/lib/mailer'
import { prisma } from '@/lib/prisma'
import { app } from '@/test/setup'
import {
  createMasterUser,
  getAuthHeader,
  createTestPlan,
  createTestOrg,
  createTestUser,
  createTestClient,
} from '@/test/helpers'

let masterHeader: string

beforeEach(async () => {
  const { user, password } = await createMasterUser()
  masterHeader = await getAuthHeader(user.email, password)
})

describe('GET /master/organizations', () => {
  it('returns 403 for ORG_ADMIN', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const user = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const header = await getAuthHeader(user.email, 'Test@1234')

    const res = await app.inject({
      method: 'GET',
      url: '/master/organizations',
      headers: { authorization: header },
    })
    expect(res.statusCode).toBe(403)
  })

  it('returns list with subscription status and counts', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    await createTestUser(org.id)
    await createTestClient(org.id)

    const res = await app.inject({
      method: 'GET',
      url: '/master/organizations',
      headers: { authorization: masterHeader },
    })
    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body) as Array<{
      id: string
      subscriptionStatus: string
      clientsCount: number
      usersCount: number
    }>
    const testOrg = body.find((o) => o.id === org.id)
    expect(testOrg).toBeDefined()
    expect(testOrg?.subscriptionStatus).toBe('ACTIVE')
    expect(testOrg?.clientsCount).toBe(1)
    expect(testOrg?.usersCount).toBe(1)
  })
})

describe('GET /master/organizations/:id', () => {
  it('returns org details with subscriptionHistory array', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)

    const res = await app.inject({
      method: 'GET',
      url: `/master/organizations/${org.id}`,
      headers: { authorization: masterHeader },
    })
    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body)
    expect(body.id).toBe(org.id)
    expect(Array.isArray(body.subscriptionHistory)).toBe(true)
  })

  it('returns 404 for nonexistent org', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/master/organizations/nonexistent',
      headers: { authorization: masterHeader },
    })
    expect(res.statusCode).toBe(404)
  })
})

describe('PATCH /master/organizations/:id', () => {
  it('can suspend org', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)

    const res = await app.inject({
      method: 'PATCH',
      url: `/master/organizations/${org.id}`,
      headers: { authorization: masterHeader },
      payload: { subscriptionStatus: 'SUSPENDED' },
    })
    expect(res.statusCode).toBe(200)
    expect(JSON.parse(res.body).subscriptionStatus).toBe('SUSPENDED')
  })

  it('can reactivate suspended org', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    await prisma.organization.update({
      where: { id: org.id },
      data: { subscriptionStatus: 'SUSPENDED' },
    })

    const res = await app.inject({
      method: 'PATCH',
      url: `/master/organizations/${org.id}`,
      headers: { authorization: masterHeader },
      payload: { subscriptionStatus: 'ACTIVE' },
    })
    expect(res.statusCode).toBe(200)
    expect(JSON.parse(res.body).subscriptionStatus).toBe('ACTIVE')
  })

  it('can change plan', async () => {
    const oldPlan = await createTestPlan({ name: 'Starter' })
    const newPlan = await createTestPlan({ name: 'Pro', maxClients: 100 })
    const org = await createTestOrg(oldPlan.id)

    const res = await app.inject({
      method: 'PATCH',
      url: `/master/organizations/${org.id}`,
      headers: { authorization: masterHeader },
      payload: { planId: newPlan.id },
    })
    expect(res.statusCode).toBe(200)
    expect(JSON.parse(res.body).planId).toBe(newPlan.id)
  })

  it('returns 404 for nonexistent org', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: '/master/organizations/nonexistent',
      headers: { authorization: masterHeader },
      payload: { subscriptionStatus: 'ACTIVE' },
    })
    expect(res.statusCode).toBe(404)
  })
})

describe('POST /master/organizations', () => {
  it('returns 403 for ORG_ADMIN', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const user = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const header = await getAuthHeader(user.email, 'Test@1234')

    const res = await app.inject({
      method: 'POST',
      url: '/master/organizations',
      headers: { authorization: header },
      payload: {
        name: 'X', email: 'x@test.com', planId: plan.id,
        adminName: 'X Admin', createAsaasSubscription: false,
      },
    })
    expect(res.statusCode).toBe(403)
  })

  it('creates organization and returns temporaryPassword', async () => {
    const plan = await createTestPlan()

    const res = await app.inject({
      method: 'POST',
      url: '/master/organizations',
      headers: { authorization: masterHeader },
      payload: {
        name: 'Escritório Via Rota',
        email: `via-rota-${Date.now()}@test.com`,
        planId: plan.id,
        adminName: 'Admin Via Rota',
        createAsaasSubscription: false,
        access: 'password',
      },
    })
    expect(res.statusCode).toBe(201)
    const body = JSON.parse(res.body) as { temporaryPassword: string; organization: { subscriptionStatus: string } }
    expect(body.temporaryPassword).toHaveLength(12)
    expect(body.organization.subscriptionStatus).toBe('ACTIVE')
  })

  it('by default the admin gets an invite: no password in the answer, says where it went', async () => {
    const plan = await createTestPlan()
    vi.spyOn(mailer, 'sendEmail').mockResolvedValue()
    const res = await app.inject({
      method: 'POST', url: '/master/organizations', headers: { authorization: masterHeader },
      payload: { name: 'Escritório Convite', email: `rota-convite-${Date.now()}@test.com`, planId: plan.id, adminName: 'Ana', createAsaasSubscription: false },
    })
    expect(res.statusCode).toBe(201)
    expect(res.json()).not.toHaveProperty('temporaryPassword')
    expect(res.json().invite).toEqual({ email: true, whatsapp: false })
    vi.restoreAllMocks()
  })

  it('returns 400 when createAsaasSubscription is true without cnpj', async () => {
    const plan = await createTestPlan()

    const res = await app.inject({
      method: 'POST',
      url: '/master/organizations',
      headers: { authorization: masterHeader },
      payload: {
        name: 'Sem CNPJ',
        email: `semcnpj-${Date.now()}@test.com`,
        planId: plan.id,
        adminName: 'Admin',
        createAsaasSubscription: true,
      },
    })
    expect(res.statusCode).toBe(400)
  })
})

describe('POST /master/organizations/:orgId/users/:userId/reset-password', () => {
  it('returns 403 for ORG_ADMIN', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const header = await getAuthHeader(admin.email, 'Test@1234')

    const res = await app.inject({
      method: 'POST',
      url: `/master/organizations/${org.id}/users/${admin.id}/reset-password`,
      headers: { authorization: header },
    })
    expect(res.statusCode).toBe(403)
  })

  it('resets password for a user in any organization', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })

    const res = await app.inject({
      method: 'POST',
      url: `/master/organizations/${org.id}/users/${admin.id}/reset-password`,
      headers: { authorization: masterHeader },
    })
    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body) as { temporaryPassword: string }
    expect(body.temporaryPassword).toHaveLength(12)
  })

  it('returns 404 when userId does not belong to orgId', async () => {
    const plan = await createTestPlan()
    const orgA = await createTestOrg(plan.id)
    const orgB = await createTestOrg(plan.id)
    const userInB = await createTestUser(orgB.id, { role: 'ORG_ADMIN' })

    const res = await app.inject({
      method: 'POST',
      url: `/master/organizations/${orgA.id}/users/${userInB.id}/reset-password`,
      headers: { authorization: masterHeader },
    })
    expect(res.statusCode).toBe(404)
  })
})
