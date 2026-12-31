import { describe, it, expect, vi } from 'vitest'
import { asaasHttp, listPendingCharges, updateChargeValue, updateSubscription } from '@/lib/asaas'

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

  it('reads the pending charges of a subscription and changes the value of one, keeping its due date and way of paying', async () => {
    const charge = { id: 'pay_1', value: 500, dueDate: '2027-01-20', billingType: 'BOLETO' }
    const get = vi.spyOn(asaasHttp, 'get').mockResolvedValue({ data: { data: [charge], hasMore: false } })
    const put = vi.spyOn(asaasHttp, 'put').mockResolvedValue({ data: {} })
    expect(await listPendingCharges('sub_1')).toEqual({ charges: [charge], hasMore: false })
    expect(get).toHaveBeenCalledWith('/subscriptions/sub_1/payments', { params: { status: 'PENDING' } })
    await updateChargeValue(charge, 1000)
    expect(put).toHaveBeenCalledWith('/payments/pay_1', { billingType: 'BOLETO', dueDate: '2027-01-20', value: 1000 })
    get.mockRestore()
    put.mockRestore()
  })
})
