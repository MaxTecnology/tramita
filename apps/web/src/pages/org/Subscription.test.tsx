import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Toaster } from 'sonner'
import { beforeEach, expect, it } from 'vitest'
import { AppDialogs } from '@/components/ui/app-dialogs'
import { server } from '@/test/server'
import Subscription from './Subscription'

const API = 'http://localhost:3000'
const plan = (id: string, name: string, maxClients: number, priceMonthly: number) => ({ id, name, maxClients, priceMonthly })
const CURRENT = plan('p2', 'Pro', 50, 197)

let asked: unknown[]
beforeEach(() => { asked = [] })
async function show(over: object = {}, answer: () => Response = () => new HttpResponse(null, { status: 204 })) {
  localStorage.setItem('user', JSON.stringify({ id: 'u1', name: 'Ana', role: 'ORG_ADMIN', organizationId: 'o1', orgName: 'Horizonte' }))
  localStorage.setItem('accessToken', 'x')
  server.use(
    http.get(`${API}/org/subscription`, () => HttpResponse.json({ subscriptionStatus: 'ACTIVE', trialEndsAt: null, gracePeriodEndsAt: null, billingMode: 'ASAAS', asaasSubscriptionId: 'sub_1', plan: CURRENT, clientsCount: 20, subscriptionHistory: [], ...over })),
    http.get(`${API}/organizations/plans`, () => HttpResponse.json([plan('p1', 'Starter', 10, 97), CURRENT, plan('p3', 'Max', 200, 397)])),
    http.post(`${API}/org/subscription/change-plan`, async ({ request }) => { asked.push(await request.json()); return answer() }),
  )
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><Subscription /><AppDialogs /><Toaster /></MemoryRouter>
    </QueryClientProvider>,
  )
}
const open = async () => userEvent.click(await screen.findByRole('button', { name: 'Trocar plano' }))
const choose = async (name: string) => {
  await open()
  await userEvent.click(await screen.findByRole('button', { name: `Selecionar o plano ${name}` }))
}

it('says the new value and from when, and only changes after the confirmation', async () => {
  await show()
  await choose('Max')
  const dialog = await screen.findByRole('dialog')
  expect(dialog).toHaveTextContent(/397,00/)
  expect(dialog).toHaveTextContent('A cobrança deste mês não muda')
  expect(dialog).toHaveTextContent('Se houver diferença neste mês, ela é combinada à parte com a AutoHubs.')
  expect(asked).toEqual([])
  await userEvent.click(within(dialog).getByRole('button', { name: 'Trocar plano' }))
  await waitFor(() => expect(asked).toEqual([{ planId: 'p3' }]))
})

it('a smaller plan has no difference to arrange', async () => {
  await show({ clientsCount: 5 })
  await choose('Starter')
  const dialog = await screen.findByRole('dialog')
  expect(dialog).toHaveTextContent(/97,00/)
  expect(dialog).not.toHaveTextContent('diferença')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
})

it('by direct agreement the office does not change the plan by itself', async () => {
  await show({ billingMode: 'MANUAL' })
  expect(await screen.findByText('Seu plano é combinado com a AutoHubs. Para trocar, fale com a AutoHubs.')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Trocar plano' })).toBeNull()
})

it('without a subscription in Asaas, says that the value is arranged with AutoHubs; giving up changes nothing', async () => {
  await show({ asaasSubscriptionId: null })
  await choose('Max')
  const dialog = await screen.findByRole('dialog')
  expect(dialog).toHaveTextContent('O valor é combinado com a AutoHubs.')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(asked).toEqual([])
})

it('a plan smaller than the active clients cannot be chosen, and says why', async () => {
  await show()
  await open()
  expect(await screen.findByRole('button', { name: 'Selecionar o plano Starter' })).toBeDisabled()
  expect(screen.getByText('Seu escritório tem 20 clientes ativos.')).toBeInTheDocument()
})

it('a refusal shows its reason', async () => {
  await show({}, () => HttpResponse.json({ message: 'Não foi possível mudar o valor da cobrança.' }, { status: 502 }))
  await choose('Max')
  await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Trocar plano' }))
  expect(await screen.findByText('Não foi possível mudar o valor da cobrança.')).toBeInTheDocument()
})
