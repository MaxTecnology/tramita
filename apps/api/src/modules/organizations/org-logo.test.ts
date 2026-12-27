import { beforeEach, describe, expect, it, vi } from 'vitest'
import { app } from '@/test/setup'
import { prisma } from '@/lib/prisma'
import * as b2 from '@/lib/b2'
import { multipartBody } from '@/test/multipart'
import { createTestClientUser, createTestOrg, createTestPlan, createTestUser, getAuthHeader } from '@/test/helpers'

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])
const upload = vi.spyOn(b2, 'uploadFile')
const remove = vi.spyOn(b2, 'deleteFile')

beforeEach(() => {
  upload.mockReset().mockResolvedValue(undefined)
  remove.mockReset().mockResolvedValue(undefined)
  vi.spyOn(b2, 'getSignedDownloadUrl').mockImplementation(async (key) => `https://signed.example/${key}`)
})

async function setup(name = 'Horizonte') {
  const org = await createTestOrg((await createTestPlan()).id)
  await prisma.organization.update({ where: { id: org.id }, data: { name } })
  const admin = await createTestUser(org.id, { role: 'ORG_ADMIN' })
  const { clientUser, password } = await createTestClientUser(org.id, { name: 'Ana' })
  return { org, admin: await getAuthHeader(admin.email, 'Test@1234'), client: await getAuthHeader(clientUser.email, password) }
}
const send = (auth: string, filename = 'logo.png', content = PNG) => {
  const mp = multipartBody({}, { filename, contentType: 'image/png', content })
  return app.inject({ method: 'POST', url: '/org/logo', headers: { authorization: auth, ...mp.headers }, payload: mp.body })
}
const get = async (url: string, auth: string) => (await app.inject({ method: 'GET', url, headers: { authorization: auth } })).json()

describe('logo do escritório', () => {
  it('the admin sends it, the client sees it in the portal; another office does not', async () => {
    const a = await setup()
    const b = await setup('Meridiano')
    expect(await get('/portal/office', a.client)).toEqual({ name: 'Horizonte', logoUrl: null })

    expect((await send(a.admin)).statusCode).toBe(201)

    const key = (await prisma.organization.findUniqueOrThrow({ where: { id: a.org.id } })).logoKey!
    expect(key).toMatch(new RegExp(`^org-logos/${a.org.slug}/.+\\.png$`))
    expect(upload).toHaveBeenCalledWith(key, expect.any(Buffer), 'image/png')
    const shown = { name: 'Horizonte', logoUrl: `https://signed.example/${key}` }
    expect(await get('/portal/office', a.client)).toEqual(shown)
    expect(await get('/org/logo', a.admin)).toEqual(shown)
    expect(await get('/portal/office', b.client)).toEqual({ name: 'Meridiano', logoUrl: null })
  })

  it('replacing removes the old file only after the new one is saved; removing goes back to the name', async () => {
    const { org, admin, client } = await setup()
    await send(admin)
    const first = (await prisma.organization.findUniqueOrThrow({ where: { id: org.id } })).logoKey
    await send(admin, 'novo.webp', Buffer.concat([Buffer.from('RIFF0000WEBP')]))
    const second = (await prisma.organization.findUniqueOrThrow({ where: { id: org.id } })).logoKey
    expect(second).not.toBe(first)
    expect(remove.mock.calls).toEqual([[first]])

    remove.mockRejectedValueOnce(new Error('storage down')) // the office is not held by the storage
    expect((await app.inject({ method: 'DELETE', url: '/org/logo', headers: { authorization: admin } })).statusCode).toBe(204)
    expect(await get('/portal/office', client)).toEqual({ name: 'Horizonte', logoUrl: null })
  })

  it.each([
    ['documento.pdf', Buffer.from('%PDF-1.4'), 422],
    ['logo.svg', Buffer.from('<svg/>'), 422],
    ['falso.png', Buffer.from('<html>'), 422],
    ['grande.png', Buffer.concat([PNG, Buffer.alloc(1024 * 1024)]), 413],
  ])('refuses %s and keeps what was there', async (filename, content, status) => {
    const { org, admin } = await setup()
    expect((await send(admin, filename, content)).statusCode).toBe(status)
    expect(upload).not.toHaveBeenCalled()
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: org.id } })).logoKey).toBeNull()
  })

  it('only the office admin changes it, and not with the subscription suspended', async () => {
    const { org, admin, client } = await setup()
    const manager = await createTestUser(org.id, { role: 'ORG_MANAGER' })
    expect((await send(await getAuthHeader(manager.email, 'Test@1234'))).statusCode).toBe(403)
    expect((await send(client)).statusCode).toBe(403)
    await prisma.organization.update({ where: { id: org.id }, data: { subscriptionStatus: 'SUSPENDED' } })
    expect((await send(admin)).statusCode).toBe(403)
    expect(upload).not.toHaveBeenCalled()
  })
})
