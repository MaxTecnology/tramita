import { vi } from 'vitest'
import { logger } from '@/lib/logger'
import { closeWithin, onShutdownSignal } from './shutdown'

const SIGNALS = ['SIGTERM', 'SIGINT'] as const
let before: Map<string, Function[]>

beforeEach(() => {
  before = new Map(SIGNALS.map((s) => [s, process.listeners(s)]))
})

afterEach(() => {
  // Drop only the handlers a test added (vitest has its own)
  for (const s of SIGNALS) {
    for (const l of process.listeners(s)) if (!before.get(s)?.includes(l)) process.removeListener(s, l)
  }
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('closeWithin', () => {
  it('closes everything (active jobs finish before the worker closes)', async () => {
    const a = vi.fn().mockResolvedValue(undefined)
    const b = vi.fn().mockResolvedValue(undefined)
    await expect(closeWithin([a, b], 1_000)).resolves.toBe('done')
    expect(a).toHaveBeenCalled()
    expect(b).toHaveBeenCalled()
  })

  it('a close that hangs does not hold the shutdown past the limit (Docker would kill it anyway)', async () => {
    vi.useFakeTimers()
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
    const closing = closeWithin([() => new Promise(() => {})], 25_000)
    await vi.advanceTimersByTimeAsync(25_000)
    await expect(closing).resolves.toBe('expired')
    expect(warn).toHaveBeenCalledWith({ timeoutMs: 25_000 }, 'shutdown did not finish in time')
  })

  it('one close failing does not stop the others', async () => {
    vi.spyOn(logger, 'error').mockImplementation(() => undefined)
    const after = vi.fn().mockResolvedValue(undefined)
    await closeWithin([() => Promise.reject(new Error('x')), after], 1_000)
    expect(after).toHaveBeenCalled()
  })
})

describe('onShutdownSignal', () => {
  function setup(outcome: 'done' | 'expired') {
    vi.spyOn(logger, 'info').mockImplementation(() => undefined)
    vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
    vi.spyOn(logger, 'flush').mockImplementation((cb?: (err?: Error) => void) => cb?.())
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never)
    const shutdown = vi.fn().mockResolvedValue(outcome)
    onShutdownSignal(shutdown)
    return { exit, shutdown }
  }

  it('a clean shutdown exits 0', async () => {
    const { exit, shutdown } = setup('done')
    process.emit('SIGTERM')
    await vi.waitFor(() => expect(exit).toHaveBeenCalled())
    expect(shutdown).toHaveBeenCalledTimes(1)
    expect(exit).toHaveBeenCalledWith(0)
  })

  it('a shutdown that ran out of time exits 1 (the deploy log shows it was not clean)', async () => {
    const { exit } = setup('expired')
    process.emit('SIGTERM')
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1))
  })

  it('a second signal while draining (Ctrl+C twice, Docker resending) does not kill the drain or run it again', async () => {
    const { exit, shutdown } = setup('done')
    process.emit('SIGTERM')
    process.emit('SIGINT')
    process.emit('SIGTERM')
    await vi.waitFor(() => expect(exit).toHaveBeenCalled())
    expect(shutdown).toHaveBeenCalledTimes(1)
    expect(process.listenerCount('SIGTERM')).toBeGreaterThan(before.get('SIGTERM')?.length ?? 0)
  })
})
