import axios from 'axios'

export const asaasHttp = axios.create({
  timeout: 15_000,
  baseURL: process.env.ASAAS_BASE_URL ?? 'https://api.asaas.com/v3',
  headers: { access_token: process.env.ASAAS_API_KEY ?? '' },
})

export interface AsaasCustomer {
  id: string
  name: string
  email: string
}

export interface AsaasSubscription {
  id: string
  status: string
}

export async function createCustomer(data: {
  name: string
  email: string
  cpfCnpj?: string
}): Promise<AsaasCustomer> {
  const res = await asaasHttp.post<AsaasCustomer>('/customers', data)
  return res.data
}

export async function createSubscription(data: {
  customer: string
  billingType: 'BOLETO' | 'CREDIT_CARD' | 'PIX'
  value: number
  cycle: 'MONTHLY'
  description?: string
}): Promise<AsaasSubscription> {
  const res = await asaasHttp.post<AsaasSubscription>('/subscriptions', data)
  return res.data
}

export async function getSubscription(subscriptionId: string): Promise<AsaasSubscription & { value: number; description: string | null }> {
  const res = await asaasHttp.get<AsaasSubscription & { value: number; description: string | null }>(`/subscriptions/${subscriptionId}`)
  return res.data
}

// Only for the charges still to be issued; those already issued are changed one by one (updateChargeValue)
export async function updateSubscription(subscriptionId: string, data: { value: number; description: string }): Promise<AsaasSubscription> {
  const res = await asaasHttp.put<AsaasSubscription>(`/subscriptions/${subscriptionId}`, { ...data, updatePendingPayments: false })
  return res.data
}

export interface AsaasCharge { id: string; value: number; dueDate: string; billingType: string }

export async function listPendingCharges(subscriptionId: string): Promise<{ charges: AsaasCharge[]; hasMore: boolean }> {
  const res = await asaasHttp.get<{ data: AsaasCharge[]; hasMore?: boolean }>(`/subscriptions/${subscriptionId}/payments`, { params: { status: 'PENDING' } })
  return { charges: res.data.data, hasMore: res.data.hasMore === true }
}

// Asaas asks for the way of paying and the due date even when only the value changes
export async function updateChargeValue({ id, billingType, dueDate }: AsaasCharge, value: number): Promise<void> {
  await asaasHttp.put(`/payments/${id}`, { billingType, dueDate, value })
}

export async function cancelSubscription(subscriptionId: string): Promise<void> {
  await asaasHttp.delete(`/subscriptions/${subscriptionId}`)
}

// Reasons the billing gave for refusing a call ("code: description"), for logs and the user message
export function asaasErrorReasons(err: unknown): string[] {
  if (!axios.isAxiosError(err)) return []
  const data: unknown = err.response?.data
  if (!data || typeof data !== 'object' || !('errors' in data) || !Array.isArray(data.errors)) return []
  return data.errors
    .filter((e): e is { code?: unknown; description?: unknown } => !!e && typeof e === 'object')
    .map((e) => `${String(e.code ?? 'erro')}: ${String(e.description ?? '')}`)
}
