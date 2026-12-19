import { vi } from 'vitest'
import { logger } from '@/lib/logger'
import { closeWithin } from './shutdown'

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('closeWithin', () => {
  it('closes everything (active jobs finish before the worker closes)', async () => {
    const a = vi.fn().mockResolvedValue(undefined)
    const b = vi.fn().mockResolvedValue(undefined)
    await closeWithin([a, b], 1_000)
    expect(a).toHaveBeenCalled()
    expect(b).toHaveBeenCalled()
  })

  it('a close that hangs does not hold the shutdown past the limit (Docker would kill it anyway)', async () => {
    vi.useFakeTimers()
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
    const closing = closeWithin([() => new Promise(() => {})], 25_000)
    await vi.advanceTimersByTimeAsync(25_000)
    await expect(closing).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalledWith({ timeoutMs: 25_000 }, 'shutdown did not finish in time')
  })

  it('one close failing does not stop the others', async () => {
    vi.spyOn(logger, 'error').mockImplementation(() => undefined)
    const after = vi.fn().mockResolvedValue(undefined)
    await closeWithin([() => Promise.reject(new Error('x')), after], 1_000)
    expect(after).toHaveBeenCalled()
  })
})
