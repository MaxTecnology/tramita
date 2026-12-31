import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { expect, it } from 'vitest'
import { server } from '@/test/server'
import DashboardMetrics from './DashboardMetrics'

const API = 'http://localhost:3000'
const FISCAL = { id: 'd1', name: 'Fiscal' }
const FOLHA = { id: 'd2', name: 'Folha' }

async function departmentsOffered(role: string) {
  localStorage.setItem('user', JSON.stringify({ id: 'u1', name: 'Ana', role, organizationId: 'o1', orgName: 'Horizonte' }))
  localStorage.setItem('accessToken', 'x')
  server.use(
    http.get(`${API}/users/me`, () => HttpResponse.json({ id: 'u1', role, departments: [FISCAL], seesDepartmentWork: true })),
    http.get(`${API}/departments`, () => HttpResponse.json([FISCAL, FOLHA])),
    http.get(`${API}/dashboard/team-members`, () => HttpResponse.json([])),
    http.get(`${API}/dashboard/productivity`, () => HttpResponse.json({ period: { from: '', to: '' }, byPerson: [], byDepartment: [] })),
    http.get(`${API}/dashboard/os`, () => HttpResponse.json({ delaysByReason: [], pendingReasons: 0, byModel: [] })),
    http.get(`${API}/dashboard/metrics`, () => new HttpResponse(null, { status: 500 })),
  )
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><DashboardMetrics /></MemoryRouter>
    </QueryClientProvider>,
  )
  await userEvent.click(await screen.findByRole('button', { name: 'Produtividade' }))
  const select = await screen.findByLabelText('Departamento')
  await within(select).findByRole('option', { name: 'Fiscal' })
  return () => within(select).getAllByRole('option').map((o) => o.textContent)
}

it('the manager filters by their own departments', async () => {
  const offered = await departmentsOffered('ORG_MANAGER')
  await waitFor(() => expect(offered()).toEqual(['Todos', 'Fiscal']))
})

it('the admin, by all', async () => {
  const offered = await departmentsOffered('ORG_ADMIN')
  await waitFor(() => expect(offered()).toEqual(['Todos', 'Fiscal', 'Folha']))
})
