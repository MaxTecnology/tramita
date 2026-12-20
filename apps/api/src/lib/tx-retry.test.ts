import { describe, it, expect, vi } from 'vitest'
import { Prisma } from '@prisma/client'
import { AppError } from '@/errors/AppError'
import { retryOnDeadlock } from './tx-retry'

const deadlock = () => new Prisma.PrismaClientUnknownRequestError(
  'Error occurred during query execution: ConnectorError(... code: "40P01", message: "deadlock detected" ...)',
  { clientVersion: '6.19.3' },
)

describe('retryOnDeadlock', () => {
  it('runs again after a deadlock and returns the result', async () => {
    const run = vi.fn().mockRejectedValueOnce(deadlock()).mockResolvedValueOnce('ok')
    expect(await retryOnDeadlock(run)).toBe('ok')
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('a business error is not retried', async () => {
    const run = vi.fn().mockRejectedValue(new AppError(409, 'Essa tarefa já foi desconsiderada'))
    await expect(retryOnDeadlock(run)).rejects.toMatchObject({ statusCode: 409 })
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('an unknown Prisma error that is not a deadlock is not retried', async () => {
    const run = vi.fn().mockRejectedValue(new Prisma.PrismaClientUnknownRequestError('connection reset', { clientVersion: '6.19.3' }))
    await expect(retryOnDeadlock(run)).rejects.toThrow('connection reset')
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('gives up after 3 attempts and lets the deadlock through', async () => {
    const run = vi.fn().mockRejectedValue(deadlock())
    await expect(retryOnDeadlock(run)).rejects.toBeInstanceOf(Prisma.PrismaClientUnknownRequestError)
    expect(run).toHaveBeenCalledTimes(3)
  })
})
