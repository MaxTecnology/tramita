import type { ReactNode } from 'react'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { server } from '@/test/server'
import { addMonths, currentMonth, monthLabel } from '@/lib/recurring'
import type { BatchPreview, Client } from '@/types'
import { BatchDialog } from './BatchDialog'
import { ClientPicker } from './ClientPicker'
import { ClientRecurrences } from './ClientRecurrences'
import { MissingOccurrences } from './MissingOccurrences'
import { OfficeRuleCard } from './OfficeRuleCard'
import { useState } from 'react'

const API = 'http://localhost:3000/recurring-templates'
const confirmMock = vi.fn()
vi.mock('@/components/ui/app-dialogs', () => ({ askConfirm: (o: unknown) => confirmMock(o) }))

const EMPTY: BatchPreview = { toLink: 0, toCreate: 0, bornLate: 0, exists: 0, skipped: 0, blocked: 0, problems: [], bornLateItems: [] }
const [now, next] = [currentMonth(), addMonths(currentMonth(), 1)]
type Body = { months: string[]; link?: boolean; includeSkipped?: boolean; templateIds?: string[]; clientIds?: string[] }
let previews: Body[] = []
let created: Body[] = []
let skips: unknown[] = []

// The batch is running at the first look and done at the second
function mockBatches(preview: (b: Body) => Partial<BatchPreview>, result: object = {}) {
  let looks = 0
  server.use(
    http.post(`${API}/batches/preview`, async ({ request }) => { const b = (await request.json()) as Body; previews.push(b); return HttpResponse.json({ ...EMPTY, ...preview(b) }) }),
    http.post(`${API}/batches`, async ({ request }) => { created.push((await request.json()) as Body); return HttpResponse.json({ batchId: 'b1' }, { status: 202 }) }),
    http.get(`${API}/batches/b1`, () => {
      const base = { id: 'b1', createdAt: '2027-01-10T12:00:00Z', finishedAt: null, createdBy: 'Ana', total: 4, exists: 0, failures: [] }
      return HttpResponse.json(looks++ === 0
        ? { ...base, status: 'RUNNING', created: 1, failed: 0, pending: 3 }
        : { ...base, status: 'DONE', created: 3, failed: 1, pending: 0, failures: [{ templateTitle: 'DAS', clientName: 'Mercado', duePeriod: '2027-02', errorMessage: 'Sem responsável' }], ...result })
    }),
  )
}

const wrap = (ui: ReactNode) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter>{ui}</MemoryRouter></QueryClientProvider>,
)
beforeEach(() => {
  previews = []; created = []; skips = []
  confirmMock.mockReset().mockResolvedValue(true)
  server.use(http.post(`${API}/occurrences/skip`, async ({ request }) => { skips.push(await request.json()); return HttpResponse.json({ skipped: 2 }) }))
})

describe('BatchDialog', () => {
  const MONTHLY = [{ periodicity: 'MONTHLY' as const, dueMonthAnchor: 1 }]
  const linking = <BatchDialog title="Vincular" target={{ templateIds: ['t1'], clientIds: ['c1', 'c2'], link: true }} templates={MONTHLY} onClose={() => {}} />

  it('this month and the next come ticked; the preview says what happens before anything is created', async () => {
    mockBatches((b) => ({ toLink: 2, toCreate: b.months.length * 2, bornLate: 1, blocked: 1, problems: [{ templateId: 't1', templateTitle: 'DAS', clientId: 'c3', clientName: 'Bar', reason: 'Fora dos locais' }], bornLateItems: [{ templateTitle: 'DAS', clientName: 'Padaria', dueDate: '2027-01-10T00:00:00.000Z' }] }))
    wrap(linking)
    expect(screen.getByRole('checkbox', { name: monthLabel(now) })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: monthLabel(next) })).toBeChecked()
    expect(await screen.findByRole('button', { name: 'Vincular e gerar 4 tarefas' })).toBeEnabled()
    expect(screen.getByText('DAS, Bar: Fora dos locais')).toBeInTheDocument()
    expect(screen.getByText('DAS, Padaria: venceu em 10/01/2027')).toBeInTheDocument()
    expect(created).toEqual([])
    await userEvent.click(screen.getByRole('checkbox', { name: monthLabel(now) }))
    await userEvent.click(await screen.findByRole('button', { name: 'Vincular e gerar 2 tarefas' }))
    await waitFor(() => expect(created).toEqual([expect.objectContaining({ months: [next], link: true, clientIds: ['c1', 'c2'] })]))
  })

  it('shows the progress and then the result with each failure', async () => {
    mockBatches(() => ({ toCreate: 4 }))
    wrap(linking)
    await userEvent.click(await screen.findByRole('button', { name: 'Gerar 4 tarefas' }))
    expect(await screen.findByText('Gerando: 1 de 4')).toBeInTheDocument()
    expect(screen.getByRole('progressbar', { name: 'Tarefas geradas' })).toHaveAttribute('aria-valuenow', '1')
    expect(await screen.findByText('3 tarefas criadas, 1 falhou', {}, { timeout: 4000 })).toBeInTheDocument()
    expect(screen.getByText('DAS, Mercado, vencimento 02/2027')).toBeInTheDocument()
    expect(screen.getByText('Sem responsável')).toBeInTheDocument()
  })

  it('linking with no month only links', async () => {
    mockBatches((b) => ({ toLink: 2, toCreate: b.months.length }))
    wrap(linking)
    for (const m of [now, next]) await userEvent.click(screen.getByRole('checkbox', { name: monthLabel(m) }))
    await userEvent.click(await screen.findByRole('button', { name: 'Vincular sem gerar agora' }))
    await waitFor(() => expect(created[0]?.months).toEqual([]))
  })

  it('without linking, a month is required; what was skipped comes back only when asked', async () => {
    mockBatches((b) => ({ toCreate: b.includeSkipped ? 1 : 0, skipped: 1 }))
    wrap(<BatchDialog title="Gerar" target={{}} templates={MONTHLY} months={['2027-01']} onClose={() => {}} />)
    const again = await screen.findByRole('checkbox', { name: /Gerar também 1 que foi dispensada ou excluída antes/ })
    expect(screen.getByRole('button', { name: 'Nada a gerar' })).toBeDisabled()
    await userEvent.click(again)
    expect(await screen.findByRole('button', { name: 'Gerar 1 tarefa' })).toBeEnabled()
    await userEvent.click(screen.getByRole('checkbox', { name: 'janeiro de 2027' }))
    expect(screen.getByText('Marque ao menos um mês.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Nada a gerar' })).toBeDisabled()
  })

  it('the reason of a refused preview shows, and nothing can be confirmed', async () => {
    server.use(http.post(`${API}/batches/preview`, () => HttpResponse.json({ message: 'São mais de 10.000 tarefas de uma vez.' }, { status: 422 })))
    wrap(linking)
    expect(await screen.findByRole('alert')).toHaveTextContent('São mais de 10.000 tarefas de uma vez.')
    expect(screen.getByRole('button', { name: 'Nada a gerar' })).toBeDisabled()
  })
})

describe('ClientPicker', () => {
  const c = (id: string, name: string, estado: string, cidade: string) => ({ id, name, codigo: id, estado, cidade }) as Client
  const CLIENTS = [c('1', 'Padaria São João', 'SP', 'Campinas'), c('2', 'Mercado', 'SP', 'Santos'), c('3', 'Oficina', 'BA', 'Salvador')]
  function Picker() {
    const [selected, setSelected] = useState(new Set<string>())
    return <><ClientPicker clients={CLIENTS} selected={selected} onChange={setSelected} blockedReason={(x) => (x.id === '2' ? 'Não é atendido pelo departamento Fiscal' : null)} /><p>marcados: {[...selected].join()}</p></>
  }

  it('select all takes only who can be chosen, among the ones the filter shows', async () => {
    wrap(<Picker />)
    expect(screen.getByRole('checkbox', { name: /Mercado/ })).toBeDisabled()
    expect(screen.getByText('Não é atendido pelo departamento Fiscal')).toBeInTheDocument()
    await userEvent.selectOptions(screen.getByLabelText('Estado'), 'SP')
    await userEvent.click(screen.getByRole('checkbox', { name: 'Selecionar todos (1)' }))
    expect(screen.getByText('marcados: 1')).toBeInTheDocument()
    await userEvent.selectOptions(screen.getByLabelText('Cidade'), 'Santos')
    expect(screen.queryByText(/Padaria/)).not.toBeInTheDocument()
  })

  it('search ignores accents and keeps what was already ticked', async () => {
    wrap(<Picker />)
    await userEvent.click(screen.getByRole('checkbox', { name: /Oficina/ }))
    await userEvent.type(screen.getByLabelText('Buscar cliente para vincular'), 'sao joao')
    expect(screen.queryByText(/Oficina/)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('checkbox', { name: /Padaria/ }))
    expect(screen.getByText('marcados: 3,1')).toBeInTheDocument()
  })
})

describe('MissingOccurrences', () => {
  const item = (clientId: string, clientName: string, over = {}) => ({ templateId: 't1', templateTitle: 'DAS', clientId, clientName, duePeriod: '2027-01', dueMonth: '2027-01-01T00:00:00.000Z', ...over })
  const mockMissing = (items: object[]) => server.use(http.get(`${API}/missing`, () => HttpResponse.json(items)))

  it('one line per recurrence and month; skipping asks first and sends every client of it', async () => {
    mockMissing([item('c1', 'Padaria'), item('c2', 'Mercado'), item('c1', 'Padaria', { duePeriod: '2027-02', dueMonth: '2027-02-01T00:00:00.000Z' })])
    wrap(<MissingOccurrences canAct />)
    expect(await screen.findByText('Faltam 3 tarefas recorrentes')).toBeInTheDocument()
    expect(screen.getByText('Padaria, Mercado')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Dispensar DAS de janeiro de 2027' }))
    await waitFor(() => expect(skips).toEqual([{ templateId: 't1', items: [{ clientId: 'c1', duePeriod: '2027-01' }, { clientId: 'c2', duePeriod: '2027-01' }] }]))
    expect(confirmMock).toHaveBeenCalledWith(expect.objectContaining({ title: 'Dispensar 2 gerações?' }))
  })

  it('a group bigger than one request is skipped in blocks', async () => {
    mockMissing(Array.from({ length: 2_001 }, (_, i) => item(`c${i}`, `Cliente ${i}`)))
    wrap(<MissingOccurrences canAct />)
    await userEvent.click(await screen.findByRole('button', { name: 'Dispensar DAS de janeiro de 2027' }))
    await waitFor(() => expect(skips.map((s) => (s as { items: unknown[] }).items.length)).toEqual([2_000, 1]))
  })

  it('"Gerar" opens the preview of exactly those, and the result stays when the line is gone', async () => {
    mockMissing([item('c1', 'Padaria')])
    mockBatches(() => ({ toCreate: 1 }))
    wrap(<MissingOccurrences canAct />)
    await userEvent.click(await screen.findByRole('button', { name: 'Gerar DAS de janeiro de 2027' }))
    await waitFor(() => expect(previews[0]).toMatchObject({ templateIds: ['t1'], clientIds: ['c1'], months: ['2027-01'] }))
    mockMissing([])
    await userEvent.click(await screen.findByRole('button', { name: 'Gerar 1 tarefa' }))
    expect(await screen.findByText('3 tarefas criadas, 1 falhou', {}, { timeout: 4000 })).toBeInTheDocument()
    expect(screen.queryByText(/^Falta/)).not.toBeInTheDocument()
  })

  it('a manager sees what is missing, without the actions; nothing missing, nothing shown', async () => {
    mockMissing([item('c1', 'Padaria')])
    const { unmount } = wrap(<MissingOccurrences canAct={false} />)
    expect(await screen.findByText('Falta 1 tarefa recorrente')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Gerar/ })).not.toBeInTheDocument()
    unmount()
    mockMissing([])
    const { container } = wrap(<MissingOccurrences canAct />)
    await new Promise((r) => setTimeout(r, 50))
    expect(container).toBeEmptyDOMElement()
  })
})

describe('OfficeRuleCard', () => {
  let saved: unknown[] = []
  beforeEach(() => {
    saved = []
    server.use(
      http.get(`${API}/generation-rule`, () => HttpResponse.json({ day: 20 })),
      http.post(`${API}/generation-rule/preview`, () => HttpResponse.json({ months: ['2027-02'], tasks: 38, firstUnopenedMonth: '2027-02' })),
      http.put(`${API}/generation-rule`, async ({ request }) => { saved.push(await request.json()); return HttpResponse.json({ day: 5 }) }),
    )
  })

  it('changing the day says which months open and how many tasks are born, before saving', async () => {
    wrap(<OfficeRuleCard />)
    expect(screen.queryByRole('button', { name: 'Salvar' })).not.toBeInTheDocument()
    await userEvent.selectOptions(await screen.findByLabelText('Todo dia'), '5')
    await userEvent.click(screen.getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(saved).toEqual([{ day: 5 }]))
    expect(confirmMock).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Gerar todo dia 5?', description: '38 tarefas nascem na próxima conferência (todo dia, às 6h), com vencimento em fevereiro de 2027.',
    }))
  })

  it('until the rule arrives, no day is shown: 20 would read as the saved one', async () => {
    server.use(http.get(`${API}/generation-rule`, async () => { await delay('infinite'); return new HttpResponse() }))
    wrap(<OfficeRuleCard />)
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryByLabelText('Todo dia')).toBeNull()
  })

  it('giving up saves nothing', async () => {
    confirmMock.mockResolvedValue(false)
    wrap(<OfficeRuleCard />)
    await userEvent.selectOptions(await screen.findByLabelText('Todo dia'), '5')
    await userEvent.click(screen.getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(confirmMock).toHaveBeenCalled())
    expect(saved).toEqual([])
  })
})

describe('ClientRecurrences', () => {
  const rec = (id: string, title: string, over = {}) => ({ id, title, periodicity: 'MONTHLY', dueMonthAnchor: 1, department: { id: 'd', name: 'Fiscal' }, linked: false, startMonth: null, served: true, inPlace: true, ...over })
  beforeEach(() => server.use(http.get(`${API}/by-client/c1`, () => HttpResponse.json([
    rec('t1', 'DAS', { linked: true, startMonth: '2027-01' }), rec('t2', 'ICMS'), rec('t3', 'Folha', { served: false, department: { id: 'p', name: 'Pessoal' } }), rec('t4', 'ISS', { inPlace: false }), rec('t5', 'IRPJ'),
  ]))))

  it('links several recurrences to the client at once', async () => {
    mockBatches(() => ({ toLink: 2, toCreate: 4 }))
    wrap(<ClientRecurrences clientId="c1" clientName="Padaria" isActive />)
    expect(await screen.findByText('Vinculada desde 01/2027')).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: /Folha/ })).toBeDisabled()
    expect(screen.getByText('O departamento Pessoal não atende este cliente')).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: /ISS/ })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'Marcar as 2 não vinculadas' }))
    await userEvent.click(screen.getByRole('button', { name: 'Vincular e gerar (2)' }))
    const dialog = await screen.findByRole('dialog', { name: 'Tarefas recorrentes de Padaria' })
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Vincular e gerar 4 tarefas' }))
    await waitFor(() => expect(created[0]).toMatchObject({ clientIds: ['c1'], templateIds: ['t2', 't5'], link: true }))
  })

  it('a linked one only creates months; a deactivated client gets nothing', async () => {
    const { unmount } = wrap(<ClientRecurrences clientId="c1" clientName="Padaria" isActive />)
    await userEvent.click(await screen.findByRole('checkbox', { name: /DAS/ }))
    expect(screen.getByRole('button', { name: 'Gerar meses (1)' })).toBeEnabled()
    unmount()
    wrap(<ClientRecurrences clientId="c1" clientName="Padaria" isActive={false} />)
    expect(await screen.findByText(/Cliente desativado não recebe tarefa recorrente/)).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: /DAS/ })).toBeDisabled()
  })
})
