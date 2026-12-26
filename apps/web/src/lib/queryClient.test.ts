import { afterEach, describe, expect, it, vi } from 'vitest'
import { MutationObserver, QueryObserver, onlineManager } from '@tanstack/react-query'
import { queryClient } from './queryClient'

afterEach(() => { onlineManager.setOnline(true); queryClient.clear() })

// By default a query made offline waits in silence: neither loading nor failed, so the screen looked empty
describe('without internet', () => {
  it('a query fails, so the screen can say so, and runs again when the connection returns', async () => {
    onlineManager.setOnline(false)
    const queryFn = vi.fn().mockRejectedValue(new Error('offline'))
    const observer = new QueryObserver(queryClient, { queryKey: ['x'], queryFn, retry: false })
    const stop = observer.subscribe(() => undefined)
    await vi.waitFor(() => expect(observer.getCurrentResult().isLoadingError).toBe(true))
    queryFn.mockResolvedValue('data')
    queryClient.mount()
    onlineManager.setOnline(true)
    await vi.waitFor(() => expect(observer.getCurrentResult().data).toBe('data'))
    queryClient.unmount()
    stop()
  })

  it('a save fails at once, instead of being kept and sent later', async () => {
    onlineManager.setOnline(false)
    const observer = new MutationObserver(queryClient, { mutationFn: () => Promise.reject(new Error('offline')) })
    const stop = observer.subscribe(() => undefined)
    observer.mutate().catch(() => undefined)
    await vi.waitFor(() => expect(observer.getCurrentResult().status).toBe('error'))
    stop()
  })
})
