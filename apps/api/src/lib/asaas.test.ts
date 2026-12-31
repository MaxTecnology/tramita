import { describe, it, expect, vi } from 'vitest'
import { asaasHttp, updateSubscription } from '@/lib/asaas'

describe('asaas http client', () => {
  it('gives up after 15 s: a slow Asaas never holds an API request open', () => {
    expect(asaasHttp.defaults.timeout).toBe(15_000)
  })

  it('a new value goes to the next charges, never to those already issued', async () => {
    const put = vi.spyOn(asaasHttp, 'put').mockResolvedValue({ data: { id: 'sub_1', status: 'ACTIVE' } })
    await updateSubscription('sub_1', { value: 199.9, description: 'Assinatura Pro' })
    expect(put).toHaveBeenCalledWith('/subscriptions/sub_1', { value: 199.9, description: 'Assinatura Pro', updatePendingPayments: false })
    put.mockRestore()
  })
})
