import { vi } from 'vitest'
import { UnrecoverableError } from 'bullmq'
import { app } from '@/test/setup'
import { prisma } from '@/lib/prisma'
import { addUserToDepartment, createTestClient, createTestClientUser, createTestUser } from '@/test/helpers'
import { clientRow, fill, office, template, upload, xlsx } from '@/test/client-import-helpers'
import { clientImportQueue, isFinalFailure, markImportFailed, processClientImport } from './client-import.queue'

type Office = Awaited<ReturnType<typeof office>>

const spyAdd = () => vi.spyOn(clientImportQueue, 'add').mockResolvedValue({} as never)
let add: ReturnType<typeof spyAdd>

beforeEach(() => {
  add = spyAdd()
})

afterEach(() => {
  vi.restoreAllMocks()
})

async function preview(o: Office, rows: Record<string, string>[]): Promise<string> {
  const wb = await template(o.auth)
  fill(wb, rows)
  const res = await upload(o.auth, await xlsx(wb))
  expect(res.statusCode).toBe(201)
  return res.json().id
}

function confirm(o: Office, id: string) {
  return app.inject({ method: 'POST', url: `/clients/import/${id}/confirm`, headers: { authorization: o.auth } })
}

async function confirmAndRun(o: Office, id: string) {
  expect((await confirm(o, id)).statusCode).toBe(200)
  await processClientImport({ importId: id, organizationId: o.org.id })
}

type ContactLookup = typeof prisma.clientUser.findFirst

// Wraps the worker's contact lookup. vi.spyOn on a Prisma delegate leaves the method undefined after
// restoreAllMocks (the delegate is a proxy), so the original is put back by hand.
function interceptContactLookup(wrap: (real: ContactLookup, args: Parameters<ContactLookup>[0]) => ReturnType<ContactLookup>): () => void {
  const delegate = prisma.clientUser
  const original = delegate.findFirst
  const real = original.bind(delegate) as ContactLookup
  delegate.findFirst = ((args: Parameters<ContactLookup>[0]) => wrap(real, args)) as ContactLookup
  return () => { delegate.findFirst = original }
}

type ImportLookup = typeof prisma.clientImport.findFirst

// Same as above, for the runner's first read of the import
function interceptImportLookup(wrap: (real: ImportLookup, args: Parameters<ImportLookup>[0]) => ReturnType<ImportLookup>): () => void {
  const delegate = prisma.clientImport
  const original = delegate.findFirst
  const real = original.bind(delegate) as ImportLookup
  delegate.findFirst = ((args: Parameters<ImportLookup>[0]) => wrap(real, args)) as ImportLookup
  return () => { delegate.findFirst = original }
}

const rowsOf = (importId: string) => prisma.clientImportRow.findMany({ where: { importId }, orderBy: { rowNumber: 'asc' } })

describe('confirm', () => {
  it('confirm moves to QUEUED once; a second confirm is 409 and adds no second job', async () => {
    const o = await office()
    const id = await preview(o, [clientRow(o.admin.email)])

    const first = await confirm(o, id)
    expect(first.statusCode).toBe(200)
    expect(first.json()).toMatchObject({ id, status: 'QUEUED', canConfirm: false })
    expect(add).toHaveBeenCalledTimes(1)
    expect(add.mock.calls[0][1]).toEqual({ importId: id, organizationId: o.org.id })
    expect(add.mock.calls[0][2]).toMatchObject({ jobId: id, attempts: 3 })

    const second = await confirm(o, id)
    expect(second.statusCode).toBe(409)
    expect(second.json().message).toBe('Esta importação já foi confirmada ou a prévia venceu.')
    expect(add).toHaveBeenCalledTimes(1)
  })

  it('the queue failing on confirm → 503 and the import is back to PREVIEW, confirmable again', async () => {
    const o = await office()
    const id = await preview(o, [clientRow(o.admin.email)])
    add.mockRejectedValueOnce(new Error('redis down'))

    const failed = await confirm(o, id)
    expect(failed.statusCode).toBe(503)
    expect(failed.json().message).toBe('Não foi possível pôr a importação na fila agora. Tente confirmar de novo em instantes.')
    expect((await prisma.clientImport.findUniqueOrThrow({ where: { id } })).status).toBe('PREVIEW')

    expect((await confirm(o, id)).statusCode).toBe(200)
  })

  it('a preview older than 24h cannot be confirmed (409)', async () => {
    const o = await office()
    const id = await preview(o, [clientRow(o.admin.email)])
    await prisma.clientImport.update({ where: { id }, data: { createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000) } })

    const res = await confirm(o, id)
    expect(res.statusCode).toBe(409)
    expect(add).not.toHaveBeenCalled()
  })

  it('no free slot at confirm time → 422 and stays PREVIEW', async () => {
    const o = await office(1)
    const id = await preview(o, [clientRow(o.admin.email)])
    await createTestClient(o.org.id)

    const res = await confirm(o, id)
    expect(res.statusCode).toBe(422)
    expect(res.json().message).toBe('O plano permite mais 0 clientes; a planilha tem 1 prontos. Nada será importado.')
    expect((await prisma.clientImport.findUniqueOrThrow({ where: { id } })).status).toBe('PREVIEW')
  })

  it('another office cannot confirm the import (404)', async () => {
    const o = await office()
    const id = await preview(o, [clientRow(o.admin.email)])
    const other = await office()
    expect((await confirm(other, id)).statusCode).toBe(404)
  })
})

describe('processClientImport', () => {
  it('a job for an import still in PREVIEW writes nothing', async () => {
    const o = await office()
    const id = await preview(o, [clientRow(o.admin.email)])

    await processClientImport({ importId: id, organizationId: o.org.id })

    expect(await prisma.client.count({ where: { organizationId: o.org.id } })).toBe(0)
    expect((await prisma.clientImport.findUniqueOrThrow({ where: { id } })).status).toBe('PREVIEW')
  })

  it('a job whose organizationId is not the import owner writes nothing', async () => {
    const o = await office()
    const id = await preview(o, [clientRow(o.admin.email)])
    expect((await confirm(o, id)).statusCode).toBe(200)
    const other = await office()

    await processClientImport({ importId: id, organizationId: other.org.id })

    expect(await prisma.client.count({ where: { organizationId: { in: [o.org.id, other.org.id] } } })).toBe(0)
    expect((await prisma.clientImport.findUniqueOrThrow({ where: { id } })).status).toBe('QUEUED')
  })

  it('creates every READY row, contacts without invite: passwordSetAt null and no password link', async () => {
    const o = await office()
    const id = await preview(o, [clientRow(o.admin.email), clientRow(o.admin.email), clientRow(o.admin.email, { Cidade: 'Aracaj' })])

    await confirmAndRun(o, id)

    const clients = await prisma.client.findMany({ where: { organizationId: o.org.id }, include: { clientAssignments: true } })
    expect(clients).toHaveLength(2)
    expect(clients[0].clientAssignments).toEqual([expect.objectContaining({ departmentId: o.fiscal.id, userId: o.admin.id })])
    const contacts = await prisma.clientUser.findMany({ where: { organizationId: o.org.id } })
    expect(contacts).toHaveLength(2)
    expect(contacts.every((c) => c.passwordSetAt === null)).toBe(true)
    expect(await prisma.passwordLink.count({ where: { clientUserId: { in: contacts.map((c) => c.id) } } })).toBe(0)
    expect(await prisma.clientUserAccess.count({ where: { clientUserId: { in: contacts.map((c) => c.id) } } })).toBe(2)

    const done = await prisma.clientImport.findUniqueOrThrow({ where: { id } })
    expect(done).toMatchObject({ status: 'DONE', createdCount: 2, errorRows: 1 })
    expect(done.startedAt).not.toBeNull()
    expect(done.finishedAt).not.toBeNull()
    const rows = await rowsOf(id)
    expect(rows.map((r) => r.status)).toEqual(['CREATED', 'CREATED', 'ERROR'])
    expect(rows.slice(0, 2).map((r) => r.clientId).sort()).toEqual(clients.map((c) => c.id).sort())
    expect(rows[2].clientId).toBeNull()
  })

  it('same e-mail in two rows → one portal user with access to both clients', async () => {
    const o = await office()
    const email = `shared-${Date.now()}@cliente.com`
    const id = await preview(o, [
      clientRow(o.admin.email, { 'Contato do portal: e-mail': email, 'Contato do portal: nome': 'Joana' }),
      clientRow(o.admin.email, { 'Contato do portal: e-mail': email, 'Contato do portal: nome': 'Joana' }),
    ])

    await confirmAndRun(o, id)

    const contacts = await prisma.clientUser.findMany({ where: { organizationId: o.org.id } })
    expect(contacts).toHaveLength(1)
    expect(await prisma.clientUserAccess.count({ where: { clientUserId: contacts[0].id } })).toBe(2)
  })

  it('an existing active portal user is reused, not duplicated', async () => {
    const o = await office()
    const { clientUser } = await createTestClientUser(o.org.id, { email: `existente-${Date.now()}@cliente.com` })
    const id = await preview(o, [clientRow(o.admin.email, { 'Contato do portal: e-mail': clientUser.email.toUpperCase() })])

    await confirmAndRun(o, id)

    expect(await prisma.clientUser.count({ where: { organizationId: o.org.id } })).toBe(1)
    const client = await prisma.client.findFirstOrThrow({ where: { organizationId: o.org.id } })
    expect(await prisma.clientUserAccess.count({ where: { clientUserId: clientUser.id, clientId: client.id } })).toBe(1)
    expect((await prisma.clientUser.findUniqueOrThrow({ where: { id: clientUser.id } })).passwordSetAt).not.toBeNull()
  })

  it('running twice creates nothing twice (rows CREATED are skipped)', async () => {
    const o = await office()
    const id = await preview(o, [clientRow(o.admin.email), clientRow(o.admin.email)])
    await confirmAndRun(o, id)
    // A retry of the same job after a crash finds the import RUNNING
    await prisma.clientImport.update({ where: { id }, data: { status: 'RUNNING' } })

    await processClientImport({ importId: id, organizationId: o.org.id })

    expect(await prisma.client.count({ where: { organizationId: o.org.id } })).toBe(2)
    expect(await prisma.clientImport.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'DONE', createdCount: 2, errorRows: 0 })
  })

  it('a client created by hand with the same code after the preview → that row ERROR, the rest CREATED', async () => {
    const o = await office()
    const taken = clientRow(o.admin.email)
    const id = await preview(o, [clientRow(o.admin.email), taken])
    await createTestClient(o.org.id, { codigo: taken['Código'] })

    await confirmAndRun(o, id)

    const rows = await rowsOf(id)
    expect(rows.map((r) => r.status)).toEqual(['CREATED', 'ERROR'])
    expect(rows[1].problems).toEqual([{ column: null, message: 'Já existe um cliente com este código nesta organização', level: 'error' }])
  })

  it('responsible deactivated after the preview → only that row ERROR', async () => {
    const o = await office()
    const bia = await createTestUser(o.org.id, { role: 'ORG_MEMBER', name: 'Bia', email: `bia-${o.org.id}@x.com` })
    await addUserToDepartment(bia.id, o.fiscal.id)
    const id = await preview(o, [
      clientRow(o.admin.email),
      clientRow(o.admin.email, { 'Fiscal: responsável': `Bia (${bia.email})` }),
    ])
    await prisma.user.update({ where: { id: bia.id }, data: { isActive: false } })

    await confirmAndRun(o, id)

    const rows = await rowsOf(id)
    expect(rows.map((r) => r.status)).toEqual(['CREATED', 'ERROR'])
    expect(await prisma.client.count({ where: { organizationId: o.org.id } })).toBe(1)
  })

  it('the plan runs out mid-job → remaining rows ERROR with the plan message, status DONE', async () => {
    const o = await office(3)
    const id = await preview(o, [clientRow(o.admin.email), clientRow(o.admin.email), clientRow(o.admin.email)])
    expect((await confirm(o, id)).statusCode).toBe(200)
    await createTestClient(o.org.id)
    await createTestClient(o.org.id)

    await processClientImport({ importId: id, organizationId: o.org.id })

    const rows = await rowsOf(id)
    expect(rows.map((r) => r.status)).toEqual(['CREATED', 'ERROR', 'ERROR'])
    for (const row of rows.slice(1)) {
      expect(row.problems).toEqual([{ column: null, message: 'Limite do plano atingido: este cliente não foi importado.', level: 'error' }])
    }
    expect(await prisma.clientImport.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'DONE', createdCount: 1, errorRows: 2 })
  })

  it('markImportFailed sets FAILED and keeps the created rows', async () => {
    const o = await office()
    const id = await preview(o, [clientRow(o.admin.email), clientRow(o.admin.email)])
    await confirmAndRun(o, id)
    await prisma.clientImport.update({ where: { id }, data: { status: 'RUNNING', finishedAt: null } })

    await markImportFailed(id)

    const failed = await prisma.clientImport.findUniqueOrThrow({ where: { id } })
    expect(failed).toMatchObject({ status: 'FAILED', createdCount: 2 })
    expect(failed.finishedAt).not.toBeNull()
    expect((await rowsOf(id)).map((r) => r.status)).toEqual(['CREATED', 'CREATED'])
  })

  it('markImportFailed turns the rows never processed into ERROR, so they reach the errors file', async () => {
    const o = await office()
    const id = await preview(o, [clientRow(o.admin.email), clientRow(o.admin.email)])
    expect((await confirm(o, id)).statusCode).toBe(200)
    await prisma.clientImport.update({ where: { id }, data: { status: 'RUNNING' } })

    await markImportFailed(id)

    expect(await prisma.clientImport.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'FAILED', createdCount: 0, errorRows: 2 })
    const rows = await rowsOf(id)
    expect(rows.map((r) => r.status)).toEqual(['ERROR', 'ERROR'])
    expect(rows[0].problems).toEqual([{ column: null, message: 'Importação interrompida: esta linha não foi importada.', level: 'error' }])
  })

  it('markImportFailed on an import already DONE changes nothing', async () => {
    const o = await office()
    const id = await preview(o, [clientRow(o.admin.email)])
    await confirmAndRun(o, id)

    await markImportFailed(id)

    expect((await prisma.clientImport.findUniqueOrThrow({ where: { id } })).status).toBe('DONE')
    expect((await rowsOf(id)).map((r) => r.status)).toEqual(['CREATED'])
  })

  it('an unexpected error on one row: retried while attempts remain; on the last attempt only that row is ERROR', async () => {
    const o = await office()
    const id = await preview(o, [clientRow(o.admin.email), clientRow(o.admin.email), clientRow(o.admin.email)])
    expect((await confirm(o, id)).statusCode).toBe(200)
    let calls = 0
    // The first row's contact lookup always blows up (a poison row); the others work
    const restore = interceptContactLookup((real, args) => {
      calls++
      if (calls === 1 || calls === 2) return Promise.reject(new Error('boom')) as ReturnType<ContactLookup>
      return real(args)
    })
    try {
      await expect(processClientImport({ importId: id, organizationId: o.org.id })).rejects.toThrow('boom')
      expect((await rowsOf(id)).map((r) => r.status)).toEqual(['READY', 'READY', 'READY'])

      await processClientImport({ importId: id, organizationId: o.org.id }, { lastAttempt: true })
    } finally {
      restore()
    }

    const rows = await rowsOf(id)
    expect(rows.map((r) => r.status)).toEqual(['ERROR', 'CREATED', 'CREATED'])
    expect(rows[0].problems).toEqual([{ column: null, message: 'Não foi possível importar esta linha. Envie-a de novo mais tarde.', level: 'error' }])
    expect(await prisma.clientImport.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'DONE', createdCount: 2, errorRows: 1 })
  })
})

describe('acompanhar a importação (polling a cada 2 s)', () => {
  it('while QUEUED/RUNNING the view carries totals only, no row problems; once DONE the problems come back', async () => {
    const o = await office()
    const id = await preview(o, [clientRow(o.admin.email), clientRow(o.admin.email, { UF: 'XX' })])
    const get = async () => (await app.inject({ method: 'GET', url: `/clients/import/${id}`, headers: { authorization: o.auth } })).json()
    expect((await get()).problems.length).toBeGreaterThan(0)

    expect((await confirm(o, id)).statusCode).toBe(200)
    expect(await get()).toMatchObject({ status: 'QUEUED', problems: [], totals: { ready: 1, error: 1 } })

    await processClientImport({ importId: id, organizationId: o.org.id })
    const done = await get()
    expect(done.status).toBe('DONE')
    expect(done.problems.length).toBeGreaterThan(0)
  })
})

describe('assinatura suspensa ou cancelada durante a importação', () => {
  it('a job that starts after the subscription was suspended creates nothing; the rows go to the errors file', async () => {
    const o = await office()
    const id = await preview(o, [clientRow(o.admin.email), clientRow(o.admin.email)])
    expect((await confirm(o, id)).statusCode).toBe(200)
    await prisma.organization.update({ where: { id: o.org.id }, data: { subscriptionStatus: 'SUSPENDED' } })

    await processClientImport({ importId: id, organizationId: o.org.id })

    expect(await prisma.client.count({ where: { organizationId: o.org.id } })).toBe(0)
    const rows = await rowsOf(id)
    expect(rows.map((r) => r.status)).toEqual(['ERROR', 'ERROR'])
    expect(rows[0].problems).toEqual([{ column: null, message: 'Assinatura suspensa ou cancelada: este cliente não foi importado.', level: 'error' }])
    expect(await prisma.clientImport.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'DONE', createdCount: 0, errorRows: 2 })
  })

  it('a grace period still running does not stop it', async () => {
    const o = await office()
    const id = await preview(o, [clientRow(o.admin.email)])
    expect((await confirm(o, id)).statusCode).toBe(200)
    await prisma.organization.update({ where: { id: o.org.id }, data: { subscriptionStatus: 'GRACE_PERIOD', gracePeriodEndsAt: new Date(Date.now() + 86_400_000) } })

    await processClientImport({ importId: id, organizationId: o.org.id })

    expect((await rowsOf(id)).map((r) => r.status)).toEqual(['CREATED'])
  })
})

describe('retenção das linhas (LGPD): só as linhas com erro guardam o que foi digitado', () => {
  it('when the import ends, CREATED and SKIPPED rows lose the typed cells and the normalized data; ERROR rows keep them for the errors file', async () => {
    const o = await office()
    const existing = await createTestClient(o.org.id, { codigo: `EX-${o.org.id.slice(-6)}` })
    const taken = clientRow(o.admin.email)
    const id = await preview(o, [clientRow(o.admin.email), clientRow(o.admin.email, { 'Código': existing.codigo }), taken])
    await createTestClient(o.org.id, { codigo: taken['Código'] })

    await confirmAndRun(o, id)

    const rows = await rowsOf(id)
    expect(rows.map((r) => r.status)).toEqual(['CREATED', 'SKIPPED', 'ERROR'])
    for (const row of rows.slice(0, 2)) expect(row).toMatchObject({ original: {}, data: null })
    expect(rows[1].problems).not.toEqual([])
    expect(rows[2].original).toMatchObject({ 'Código': taken['Código'] })
    expect((await app.inject({ method: 'GET', url: `/clients/import/${id}/errors.xlsx`, headers: { authorization: o.auth } })).statusCode).toBe(200)
  })

  it('an import marked FAILED also clears the rows that were created', async () => {
    const o = await office()
    const id = await preview(o, [clientRow(o.admin.email)])
    await confirmAndRun(o, id)
    await prisma.clientImport.update({ where: { id }, data: { status: 'RUNNING', finishedAt: null } })
    await prisma.clientImportRow.updateMany({ where: { importId: id }, data: { original: { 'Código': 'X' } } })

    await markImportFailed(id)

    expect((await rowsOf(id))[0]).toMatchObject({ status: 'CREATED', original: {}, data: null })
  })
})

describe('a stalled job that comes back after the import was marked FAILED', () => {
  it('creates nothing more and does not turn FAILED into DONE', async () => {
    const o = await office()
    const id = await preview(o, [clientRow(o.admin.email), clientRow(o.admin.email)])
    expect((await confirm(o, id)).statusCode).toBe(200)
    let failed = false
    // While the old job is busy on the first row, BullMQ gives up on it and the import is marked FAILED
    const restore = interceptContactLookup((real, args) => {
      if (failed) return real(args)
      failed = true
      return markImportFailed(id).then(() => real(args)) as ReturnType<ContactLookup>
    })
    try {
      await processClientImport({ importId: id, organizationId: o.org.id })
    } finally {
      restore()
    }

    expect(await prisma.clientImport.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'FAILED', createdCount: 0, errorRows: 2 })
    expect((await rowsOf(id)).map((r) => r.status)).toEqual(['ERROR', 'ERROR'])
    expect(await prisma.client.count({ where: { organizationId: o.org.id } })).toBe(0)
  })
})

describe('two jobs of the same import at once (a stalled job delivered again while the first still runs)', () => {
  it('a row another job already handled is skipped; this job goes on and closes the import as DONE', async () => {
    const o = await office()
    const id = await preview(o, [clientRow(o.admin.email), clientRow(o.admin.email)])
    expect((await confirm(o, id)).statusCode).toBe(200)
    const [first] = await rowsOf(id)
    let handled = false
    // While this job looks up the first row's contact, the other job finishes that row
    const restore = interceptContactLookup((real, args) => {
      if (handled) return real(args)
      handled = true
      return prisma.clientImportRow.update({ where: { id: first.id }, data: { status: 'ERROR' } }).then(() => real(args)) as ReturnType<ContactLookup>
    })
    try {
      await processClientImport({ importId: id, organizationId: o.org.id })
    } finally {
      restore()
    }

    expect((await rowsOf(id)).map((r) => r.status)).toEqual(['ERROR', 'CREATED'])
    expect(await prisma.clientImport.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'DONE', createdCount: 1, errorRows: 1 })
    expect(await prisma.client.count({ where: { organizationId: o.org.id } })).toBe(1)
  })

  it('an import marked FAILED right after the job read it is not brought back to RUNNING/DONE', async () => {
    const o = await office()
    const id = await preview(o, [clientRow(o.admin.email)])
    expect((await confirm(o, id)).statusCode).toBe(200)
    let first = true
    const restore = interceptImportLookup((real, args) => {
      if (!first) return real(args)
      first = false
      return real(args).then(async (found) => {
        await markImportFailed(id)
        return found
      }) as ReturnType<ImportLookup>
    })
    try {
      await processClientImport({ importId: id, organizationId: o.org.id })
    } finally {
      restore()
    }

    expect((await prisma.clientImport.findUniqueOrThrow({ where: { id } })).status).toBe('FAILED')
    expect(await prisma.client.count({ where: { organizationId: o.org.id } })).toBe(0)
  })
})

describe('isFinalFailure', () => {
  const job = (attemptsMade: number) => ({ attemptsMade, opts: { attempts: 3 } })

  it('final only after the last attempt, or when BullMQ will not retry (stalled too often)', () => {
    expect(isFinalFailure(job(1), new Error('boom'))).toBe(false)
    expect(isFinalFailure(job(3), new Error('boom'))).toBe(true)
    expect(isFinalFailure(job(1), new UnrecoverableError('job stalled more than allowable limit'))).toBe(true)
    expect(isFinalFailure(undefined, new Error('boom'))).toBe(false)
  })
})
