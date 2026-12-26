import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { expect, it, vi } from 'vitest'
import { server } from '@/test/server'
import RecurringTemplateForm from './RecurringTemplateForm'

const API = 'http://localhost:3000'
const confirmMock = vi.fn()
vi.mock('@/components/ui/app-dialogs', () => ({ askConfirm: (o: unknown) => confirmMock(o) }))

function renderForm() {
  let saved: Record<string, unknown> | null = null
  server.use(
    http.get(`${API}/departments`, () => HttpResponse.json([{ id: 'dp', name: 'Pessoal' }])),
    http.get(`${API}/document-reader/obrigacoes`, () => HttpResponse.json([])),
    http.get(`${API}/recurring-templates/generation-rule`, () => HttpResponse.json({ day: 20 })),
    http.post(`${API}/recurring-templates`, async ({ request }) => { saved = (await request.json()) as Record<string, unknown>; return HttpResponse.json({ id: 't1' }) }),
  )
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/app/settings/recurring-templates/new']}>
        <Routes>
          <Route path="/app/settings/recurring-templates/new" element={<RecurringTemplateForm />} />
          <Route path="/app/settings/recurring-templates" element={<p>lista de templates</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return { saved: () => saved }
}

it('organizes the form in sections and explains the calendar in a sentence', async () => {
  renderForm()
  for (const title of ['Identificação', 'Calendário', 'Documentos', 'Comportamento']) {
    expect(await screen.findByRole('heading', { name: new RegExp(title) })).toBeInTheDocument()
  }
  expect(await screen.findByText(/Todo mês, vence no dia 10, referente ao mês anterior\./)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('radio', { name: 'Trimestral' }))
  expect(screen.getByText(/A cada trimestre/)).toBeInTheDocument()
  expect(screen.getByText('Próximas gerações')).toBeInTheDocument()
})

it('saves the team instructions with the template', async () => {
  const { saved } = renderForm()
  await userEvent.type(await screen.findByLabelText('Título'), 'Folha de pagamento')
  await userEvent.selectOptions(screen.getByLabelText('Departamento'), 'dp')
  await userEvent.type(screen.getByLabelText('Instruções para a equipe'), 'Conferir horas extras antes de fechar')
  await userEvent.click(screen.getByRole('button', { name: 'Salvar template' }))
  await waitFor(() => expect(screen.getByText('lista de templates')).toBeInTheDocument())
  expect(saved()).toMatchObject({ title: 'Folha de pagamento', departmentId: 'dp', description: 'Conferir horas extras antes de fechar', periodicity: 'MONTHLY' })
})

it('adds several documents in a row and marks a delivery as a payment guide', async () => {
  const { saved } = renderForm()
  await userEvent.type(await screen.findByLabelText('Título'), 'Folha')
  await userEvent.selectOptions(screen.getByLabelText('Departamento'), 'dp')
  const deliveries = screen.getByRole('textbox', { name: 'A entregar ao cliente' })
  await userEvent.type(deliveries, 'Holerites{Enter}')
  await userEvent.type(deliveries, 'Guia FGTS{Enter}')
  expect(screen.getByText('Holerites')).toBeInTheDocument()
  expect(screen.getByText('Guia FGTS')).toBeInTheDocument()
  const guides = screen.getAllByRole('button', { name: 'guia' })
  await userEvent.click(guides[1])
  expect(guides[1]).toHaveAttribute('aria-pressed', 'true')
  await userEvent.click(screen.getByRole('button', { name: 'Salvar template' }))
  await waitFor(() => expect(saved()).not.toBeNull())
  expect(saved()!.documentDeliveries).toEqual([{ name: 'Holerites' }, { name: 'Guia FGTS', requiresPayment: true }])
})

it('marks which delivered document the robot handles (obligation per document)', async () => {
  const { saved } = renderForm()
  server.use(http.get(`${API}/document-reader/obrigacoes`, () => HttpResponse.json([{ id: 'ob-das', code: 'DAS', name: 'DAS' }, { id: 'ob-fgts', code: 'FGTS', name: 'FGTS' }])))
  await userEvent.type(await screen.findByLabelText('Título'), 'Simples')
  await userEvent.selectOptions(screen.getByLabelText('Departamento'), 'dp')
  const deliveries = screen.getByRole('textbox', { name: 'A entregar ao cliente' })
  await userEvent.type(deliveries, 'Extrato{Enter}')
  await userEvent.type(deliveries, 'Guia DAS{Enter}')
  await userEvent.selectOptions(await screen.findByLabelText('Robô de Guia DAS'), 'ob-das')
  expect(screen.queryByText(/Avançado: obrigação do robô/)).not.toBeInTheDocument()
  expect(screen.getByText('1 com robô')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Salvar template' }))
  await waitFor(() => expect(saved()).not.toBeNull())
  expect(saved()!.documentDeliveries).toEqual([{ name: 'Extrato' }, { name: 'Guia DAS', obligationTypeId: 'ob-das' }])
  expect(saved()).not.toHaveProperty('obligationTypeId')
})

it('previews the target with last year\'s holidays too (a target before a January due date falls in December)', async () => {
  const asked: { from: string | null; to: string | null }[] = []
  server.use(http.get(`${API}/holidays/days`, ({ request }) => {
    const url = new URL(request.url)
    asked.push({ from: url.searchParams.get('from'), to: url.searchParams.get('to') })
    return HttpResponse.json([])
  }))
  renderForm()
  const year = new Date().getFullYear()
  await waitFor(() => expect(asked).toContainEqual({ from: String(year - 1), to: String(year + 3) }))
})

it('creation follows the office day; only the extra lead is chosen here', async () => {
  const { saved } = renderForm()
  server.use(http.get(`${API}/recurring-templates/generation-rule`, () => HttpResponse.json({ day: 12 })))
  expect(await screen.findByText(/A tarefa é criada no dia 12 do mês anterior ao vencimento\./)).toBeInTheDocument()
  expect(screen.queryByLabelText('Criar a tarefa no dia')).not.toBeInTheDocument()
  await userEvent.selectOptions(screen.getByLabelText('Gerar com mais antecedência'), '2')
  expect(screen.getByText(/A tarefa é criada no dia 12, 3 meses antes do vencimento\./)).toBeInTheDocument()
  await userEvent.type(screen.getByLabelText('Título'), 'DEFIS')
  await userEvent.selectOptions(screen.getByLabelText('Departamento'), 'dp')
  await userEvent.click(screen.getByRole('button', { name: 'Salvar template' }))
  await waitFor(() => expect(saved()).toMatchObject({ extraLeadMonths: 2 }))
  expect(saved()).not.toHaveProperty('generationDayOfPeriod')
})

it('changing the periodicity of a saved one says from which month it counts, before saving', async () => {
  let patched: Record<string, unknown> | null = null
  confirmMock.mockResolvedValueOnce(false).mockResolvedValue(true)
  server.use(
    http.get(`${API}/departments`, () => HttpResponse.json([{ id: 'dp', name: 'Pessoal' }])),
    http.get(`${API}/recurring-templates/t1`, () => HttpResponse.json({
      id: 't1', title: 'IRPJ', description: null, departmentId: 'dp', department: { id: 'dp', name: 'Pessoal' }, periodicity: 'MONTHLY', priority: 'MEDIUM',
      dueDayOfPeriod: 10, dueBusinessDayRoll: 'NONE', dueMonthAnchor: 1, competenceMonthOffset: 1, targetOffsetDays: 0, targetBusinessDayRoll: 'NONE', extraLeadMonths: 0,
      autoCompleteOnAllActivitiesDone: false, notifyViaWhatsapp: false, notifyViaEmail: false, visibleToClient: true, isActive: true,
      documentRequests: [], documentDeliveries: [], dueScope: 'FEDERAL', onlyListedLocations: false, dueRules: [],
    })),
    http.post(`${API}/recurring-templates/generation-rule/preview`, () => HttpResponse.json({ months: [], tasks: 0, firstUnopenedMonth: '2027-03' })),
    http.patch(`${API}/recurring-templates/t1`, async ({ request }) => { patched = (await request.json()) as Record<string, unknown>; return HttpResponse.json({}) }),
  )
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/t1']}><Routes><Route path="/:id" element={<RecurringTemplateForm />} /><Route path="*" element={<p>lista</p>} /></Routes></MemoryRouter>
    </QueryClientProvider>,
  )
  await userEvent.click(await screen.findByRole('radio', { name: 'Trimestral' }))
  await userEvent.click(screen.getByRole('button', { name: 'Salvar template' }))
  await waitFor(() => expect(confirmMock).toHaveBeenCalledWith(expect.objectContaining({ description: expect.stringContaining('a partir de março de 2027') })))
  expect(patched).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: 'Salvar template' }))
  await waitFor(() => expect(patched).toMatchObject({ periodicity: 'QUARTERLY' }))
})
