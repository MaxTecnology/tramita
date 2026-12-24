import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it } from 'vitest'
import { server } from '@/test/server'
import RecurringTemplateManage from './RecurringTemplateManage'

const API = 'http://localhost:3000'

const template = (onlyListedLocations: boolean) => ({
  id: 't1', title: 'ICMS', departmentId: 'dp', department: { id: 'dp', name: 'Fiscal' }, periodicity: 'MONTHLY', priority: 'MEDIUM',
  dueDayOfPeriod: 20, dueBusinessDayRoll: 'NONE', dueMonthAnchor: 1, competenceMonthOffset: 1, targetOffsetDays: 0, targetBusinessDayRoll: 'NONE',
  extraLeadMonths: 0, autoCompleteOnAllActivitiesDone: false, notifyViaWhatsapp: false, notifyViaEmail: false,
  visibleToClient: true, isActive: true, documentRequests: [], documentDeliveries: [],
  dueScope: 'STATE', onlyListedLocations,
  dueRules: [{ id: 'r1', uf: 'SE', ibgeCityCode: null, dueDayOfPeriod: 15, dueBusinessDayRoll: 'NONE', municipality: null }],
})

const assignments = [
  { id: 'a1', templateId: 't1', clientId: 'c1', isActive: true, client: { id: 'c1', name: 'Padaria', codigo: '1', estado: 'SE', cidade: 'Aracaju', ibgeCityCode: 2800308 } },
  { id: 'a2', templateId: 't1', clientId: 'c2', isActive: true, client: { id: 'c2', name: 'Mercado', codigo: '2', estado: 'AL', cidade: 'Maceió', ibgeCityCode: 2704302 } },
]

const clients = [
  { id: 'c3', name: 'Oficina', codigo: '3', estado: 'SE', cidade: 'Lagarto', ibgeCityCode: 2803500, servedDepartmentIds: ['dp'] },
  { id: 'c4', name: 'Farmácia', codigo: '4', estado: 'BA', cidade: 'Salvador', ibgeCityCode: 2927408, servedDepartmentIds: ['dp'] },
]

function renderManage(onlyListed: boolean) {
  server.use(
    http.get(`${API}/recurring-templates/t1`, () => HttpResponse.json(template(onlyListed))),
    http.get(`${API}/recurring-templates/t1/assignments`, () => HttpResponse.json(assignments)),
    http.get(`${API}/recurring-templates/t1/generation-log`, () => HttpResponse.json([])),
    http.get(`${API}/recurring-templates/failed-generations`, () => HttpResponse.json([])),
    http.get(`${API}/clients`, () => HttpResponse.json(clients)),
  )
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/app/settings/recurring-templates/t1/manage']}>
        <Routes>
          <Route path="/app/settings/recurring-templates/:id/manage" element={<RecurringTemplateManage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => server.resetHandlers())

describe('vínculos de recorrência com vencimento por localidade', () => {
  it('each linked client shows its state and city', async () => {
    renderManage(false)
    expect(await screen.findByText('Aracaju (SE)')).toBeInTheDocument()
    expect(screen.getByText('Maceió (AL)')).toBeInTheDocument()
  })

  it('with "only listed places", select all picks only the clients inside them', async () => {
    renderManage(true)
    await screen.findByText('Aracaju (SE)')
    await userEvent.click(screen.getByRole('button', { name: 'Selecionar todos' }))
    expect(screen.getByRole('button', { name: /Gerar selecionados \(1\)/ })).toBeInTheDocument()
    expect(screen.getByText('Fora dos locais')).toBeInTheDocument()
  })

  it('without it, select all picks everyone', async () => {
    renderManage(false)
    await screen.findByText('Aracaju (SE)')
    await userEvent.click(screen.getByRole('button', { name: 'Selecionar todos' }))
    expect(screen.getByRole('button', { name: /Gerar selecionados \(2\)/ })).toBeInTheDocument()
  })

  it('a client outside the listed places, or not served by the department, cannot be ticked and says why', async () => {
    clients.push({ id: 'c5', name: 'Bar', codigo: '5', estado: 'SE', cidade: 'Aracaju', ibgeCityCode: 2800308, servedDepartmentIds: ['outro'] })
    renderManage(true)
    expect(await screen.findByRole('checkbox', { name: /Farmácia.*Fora dos locais da recorrência/ })).toBeDisabled()
    expect(screen.getByRole('checkbox', { name: /Bar.*Não é atendido pelo departamento Fiscal/ })).toBeDisabled()
    clients.pop()
  })

  it('links several clients in one go', async () => {
    const previews: unknown[] = []
    renderManage(false)
    server.use(http.post(`${API}/recurring-templates/batches/preview`, async ({ request }) => {
      previews.push(await request.json())
      return HttpResponse.json({ toLink: 2, toCreate: 4, bornLate: 0, exists: 0, skipped: 0, blocked: 0, problems: [], bornLateItems: [] })
    }))
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Selecionar todos (2)' }))
    await userEvent.click(screen.getByRole('button', { name: 'Vincular e gerar (2)' }))
    expect(await screen.findByRole('button', { name: 'Vincular e gerar 4 tarefas' })).toBeInTheDocument()
    expect(previews[0]).toMatchObject({ templateIds: ['t1'], clientIds: ['c3', 'c4'], link: true })
  })

  it('each client shows the due day it will get: its place rule or the default', async () => {
    renderManage(false)
    const padaria = (await screen.findByText('Aracaju (SE)')).closest('div') as HTMLElement
    expect(within(padaria.parentElement as HTMLElement).getByText('Dia 15 (exceção SE)')).toBeInTheDocument()
    const mercado = screen.getByText('Maceió (AL)').closest('div') as HTMLElement
    expect(within(mercado.parentElement as HTMLElement).getByText('Dia 20 (padrão)')).toBeInTheDocument()
  })

  it('weekly: a week counts in the month it is due, and a failure shows before what was created', async () => {
    renderManage(false)
    const now = new Date()
    const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
    const log = (id: string, status: string, over: object = {}) => ({ id, templateId: 't1', clientId: assignments[0].clientId, competence: '2020-01-06T00:00:00.000Z', duePeriod: `2020-W0${id}`, dueMonth: month, status, taskId: null, errorMessage: null, createdAt: '2020-01-01T00:00:00.000Z', ...over })
    server.use(
      http.get(`${API}/recurring-templates/t1`, () => HttpResponse.json({ ...template(false), periodicity: 'WEEKLY', dueDayOfPeriod: 5 })),
      http.get(`${API}/recurring-templates/t1/generation-log`, () => HttpResponse.json([log('1', 'SUCCESS'), log('2', 'FAILED'), log('3', 'SKIPPED', { clientId: 'other' })])),
    )
    expect(await screen.findByText('Falhou')).toBeInTheDocument()
  })
})

