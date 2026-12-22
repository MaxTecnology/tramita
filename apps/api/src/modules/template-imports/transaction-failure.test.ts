import { afterAll, describe, expect, it } from 'vitest'
import { Prisma, PrismaClient } from '@prisma/client'
import { transactionFailure } from './template-imports.service'

// The real errors of this Prisma version (the mapping reads their text): a client with one connection,
// so a second transaction cannot start while the first holds it
const url = new URL(process.env.DATABASE_URL ?? '')
url.searchParams.set('connection_limit', '1')
const single = new PrismaClient({ datasourceUrl: url.toString() })
afterAll(async () => { await single.$disconnect() })

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function caught(fn: () => Promise<unknown>): Promise<unknown> {
  try {
    await fn()
  } catch (err) {
    return err
  }
  throw new Error('expected an error')
}

describe('transactionFailure (real Prisma errors)', () => {
  it('a transaction that ran out of time: 422, split the sheet', async () => {
    const err = await caught(() => single.$transaction(async (tx) => { await sleep(300); await tx.$queryRaw`SELECT 1` }, { timeout: 100 }))
    expect(transactionFailure(err)).toMatchObject({ statusCode: 422, message: expect.stringContaining('Divida a planilha') })
  })

  it('a transaction that could not start (no free connection): 503, try again', async () => {
    let release!: () => void
    const holding = single.$transaction(async () => { await new Promise<void>((r) => { release = r }) }, { timeout: 10_000 })
    await sleep(200)
    const err = await caught(() => single.$transaction(async (tx) => tx.$queryRaw`SELECT 1`, { maxWait: 200 }))
    release()
    await holding
    expect(transactionFailure(err)).toMatchObject({ statusCode: 503, message: expect.stringContaining('Tente de novo em instantes') })
  })

  it('any other P2028 is not blamed on the size of the sheet', () => {
    const err = new Prisma.PrismaClientKnownRequestError('Transaction API error: Transaction not found.', { code: 'P2028', clientVersion: 'test' })
    expect(transactionFailure(err)).toMatchObject({ statusCode: 503, message: 'Não foi possível concluir a importação e nada foi gravado. Tente de novo.' })
  })

  it('anything else is not mapped', () => {
    expect(transactionFailure(new Error('x'))).toBeNull()
    expect(transactionFailure(new Prisma.PrismaClientKnownRequestError('x', { code: 'P2002', clientVersion: 'test' }))).toBeNull()
  })
})
