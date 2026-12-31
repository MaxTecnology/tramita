import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Toaster } from 'sonner'
import { expect, it } from 'vitest'
import { AppDialogs } from '@/components/ui/app-dialogs'
import { server } from '@/test/server'
import MasterOrganizationDetail from './OrganizationDetail'

const API = 'http://localhost:3000'

function renderDetail(billingMode: 'ASAAS' | 'MANUAL', chargesUpdated: boolean | null = null) {
  let patched: unknown = null
  server.use(
    http.get(`${API}/master/organizations/o1`, () => HttpResponse.json({
      id: 'o1', name: 'Contábil X', email: 'x@x.com', planId: 'p1', planName: 'Pro', subscriptionStatus: 'ACTIVE', clientsCount: 1, usersCount: 1, users: [],
      billingMode, hasAsaasSubscription: billingMode === 'ASAAS', manualNextDueDate: billingMode === 'MANUAL' ? '2099-12-10T00:00:00.000Z' : null,
    })),
    http.get(`${API}/master/plans`, () => HttpResponse.json([
      { id: 'p1', name: 'Pro', maxClients: 50, priceMonthly: '500', isActive: true },
      { id: 'p2', name: 'Max', maxClients: 200, priceMonthly: '1000', isActive: true },
      { id: 'p3', name: 'Antigo', maxClients: 5, priceMonthly: '50', isActive: false },
    ])),
    http.patch(`${API}/master/organizations/o1`, async ({ request }) => { patched = await request.json(); return HttpResponse.json({ chargesUpdated }) }),
  )
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/master/organizations/o1']}>
        <AppDialogs /><Toaster />
        <Routes><Route path="/master/organizations/:id" element={<MasterOrganizationDetail />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return { patched: () => patched }
}

it('a direct agreement moves its next due date', async () => {
  const { patched } = renderDetail('MANUAL')
  const input = await screen.findByLabelText('Próximo vencimento do acerto')
  expect(input).toHaveValue('2099-12-10')
  await userEvent.clear(input)
  await userEvent.type(input, '2100-01-10')
  await userEvent.click(screen.getByRole('button', { name: 'Salvar vencimento' }))
  await waitFor(() => expect(patched()).toEqual({ manualNextDueDate: '2100-01-10' }))
})

it('an Asaas office has no manual due date to edit', async () => {
  renderDetail('ASAAS')
  expect(await screen.findByText('Asaas')).toBeInTheDocument()
  expect(screen.queryByLabelText('Próximo vencimento do acerto')).not.toBeInTheDocument()
})

it.each([
  ['ASAAS' as const, /a partir do mês que vem o valor no Asaas é R\$\s1\.000,00/],
  ['MANUAL' as const, /combine o valor com o escritório/],
])('AutoHubs changes the plan (%s) after confirming what happens to the charge', async (mode, charge) => {
  const { patched } = renderDetail(mode)
  const select = await screen.findByLabelText('Trocar plano')
  await screen.findByRole('option', { name: /Max/ })
  expect(within(select).queryByRole('option', { name: /Pro|Antigo/ })).toBeNull()
  await userEvent.selectOptions(select, 'p2')
  await userEvent.click(screen.getByRole('button', { name: 'Trocar plano' }))
  const dialog = await screen.findByRole('dialog')
  expect(dialog).toHaveTextContent(charge)
  expect(patched()).toBeNull()
  await userEvent.click(within(dialog).getByRole('button', { name: 'Trocar plano' }))
  await waitFor(() => expect(patched()).toEqual({ planId: 'p2' }))
})

it('a charge that could not be changed is said on the screen', async () => {
  renderDetail('ASAAS', false)
  await screen.findByRole('option', { name: /Max/ })
  await userEvent.selectOptions(screen.getByLabelText('Trocar plano'), 'p2')
  await userEvent.click(screen.getByRole('button', { name: 'Trocar plano' }))
  await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Trocar plano' }))
  expect(await screen.findByText(/Confira no Asaas/)).toBeInTheDocument()
})
