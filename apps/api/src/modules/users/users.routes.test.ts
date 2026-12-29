import { describe, it, expect } from 'vitest'
import { app } from '@/test/setup'
import { createTestPlan, createTestOrg, createTestUser, getAuthHeader } from '@/test/helpers'

describe('PATCH /users/me', () => {
  it('the phone is saved the way WhatsApp takes it, and one that is not a phone is refused', async () => {
    const org = await createTestOrg((await createTestPlan()).id)
    const user = await createTestUser(org.id)
    const authorization = await getAuthHeader(user.email, 'Test@1234')
    const patch = (phone: string) => app.inject({ method: 'PATCH', url: '/users/me', headers: { authorization }, payload: { phone } })
    expect((await patch('(82) 99999-1234')).json()).toMatchObject({ phone: '5582999991234' })
    expect((await patch('12345678')).statusCode).toBe(400)
  })
})

describe('GET /users/me — Fastify addHook retroactivity regression', () => {
  it('ORG_MEMBER can read own profile (GET /me) even though later routes require ORG_ADMIN', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const member = await createTestUser(org.id, { role: 'ORG_MEMBER' })
    const header = await getAuthHeader(member.email, 'Test@1234')

    const res = await app.inject({
      method: 'GET',
      url: '/users/me',
      headers: { authorization: header },
    })
    expect(res.statusCode).toBe(200)
  })
})

describe('GET /users — ORG_ADMIN only, but not accidentally over-restricted', () => {
  it('returns 403 for ORG_MEMBER', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const member = await createTestUser(org.id, { role: 'ORG_MEMBER' })
    const header = await getAuthHeader(member.email, 'Test@1234')

    const res = await app.inject({
      method: 'GET',
      url: '/users',
      headers: { authorization: header },
    })
    expect(res.statusCode).toBe(403)
  })

  it('returns 200 for ORG_ADMIN', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const header = await getAuthHeader(admin.email, 'Test@1234')

    const res = await app.inject({
      method: 'GET',
      url: '/users',
      headers: { authorization: header },
    })
    expect(res.statusCode).toBe(200)
  })
})

describe('POST /users/:id/reset-password', () => {
  it('returns 403 for ORG_MEMBER', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const member = await createTestUser(org.id, { role: 'ORG_MEMBER' })
    const target = await createTestUser(org.id, { role: 'ORG_MEMBER' })
    const header = await getAuthHeader(member.email, 'Test@1234')

    const res = await app.inject({
      method: 'POST',
      url: `/users/${target.id}/reset-password`,
      headers: { authorization: header },
    })
    expect(res.statusCode).toBe(403)
  })

  it('resets password for a team member within the same org', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const target = await createTestUser(org.id, { role: 'ORG_MEMBER' })
    const header = await getAuthHeader(admin.email, 'Test@1234')

    const res = await app.inject({
      method: 'POST',
      url: `/users/${target.id}/reset-password`,
      headers: { authorization: header },
    })
    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body) as { temporaryPassword: string }
    expect(body.temporaryPassword).toHaveLength(12)
  })

  it('returns 404 when target user belongs to another org', async () => {
    const plan = await createTestPlan()
    const orgA = await createTestOrg(plan.id)
    const orgB = await createTestOrg(plan.id)
    const admin = await createTestUser(orgA.id, { role: 'ORG_ADMIN' })
    const target = await createTestUser(orgB.id, { role: 'ORG_MEMBER' })
    const header = await getAuthHeader(admin.email, 'Test@1234')

    const res = await app.inject({
      method: 'POST',
      url: `/users/${target.id}/reset-password`,
      headers: { authorization: header },
    })
    expect(res.statusCode).toBe(404)
  })

  it('returns 404 when ORG_ADMIN tries to reset another ORG_ADMIN in the same org', async () => {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const target = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const header = await getAuthHeader(admin.email, 'Test@1234')

    const res = await app.inject({
      method: 'POST',
      url: `/users/${target.id}/reset-password`,
      headers: { authorization: header },
    })
    expect(res.statusCode).toBe(404)
  })
})

describe('carteira e transferência de responsabilidades', () => {
  async function setup() {
    const plan = await createTestPlan()
    const org = await createTestOrg(plan.id)
    const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
    const member = await createTestUser(org.id, { role: 'ORG_MEMBER' })
    return {
      admin, member,
      adminAuth: await getAuthHeader(admin.email, 'Test@1234'),
      memberAuth: await getAuthHeader(member.email, 'Test@1234'),
    }
  }

  it('GET /users/:id/portfolio é só pra ORG_ADMIN', async () => {
    const { member, adminAuth, memberAuth } = await setup()

    const asMember = await app.inject({ method: 'GET', url: `/users/${member.id}/portfolio`, headers: { authorization: memberAuth } })
    const asAdmin = await app.inject({ method: 'GET', url: `/users/${member.id}/portfolio`, headers: { authorization: adminAuth } })

    expect(asMember.statusCode).toBe(403)
    expect(asAdmin.statusCode).toBe(200)
    expect(asAdmin.json()).toEqual([])
  })

  it('POST /users/:id/transfer valida o corpo', async () => {
    const { member, adminAuth } = await setup()

    const res = await app.inject({
      method: 'POST', url: `/users/${member.id}/transfer`, headers: { authorization: adminAuth },
      payload: { clientIds: [] },
    })

    expect(res.statusCode).toBe(400)
    expect(res.json().message).toBe('Escolha o colaborador de destino')
  })
})
