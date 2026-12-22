import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { server } from '@/test/server'
import type { TemplateImportView } from '@/types'
import TemplateImport from './TemplateImport'

const API = 'http://localhost:3000'
const toastSuccess = vi.fn()
const toastError = vi.fn()
vi.mock('sonner', () => ({ toast: { success: (m: string) => toastSuccess(m), error: (m: string) => toastError(m), info: (m: string) => toastSuccess(m) } }))

function view(overrides: Partial<TemplateImportView> = {}): TemplateImportView {
  return {
    id: 'imp1', fileName: 'tarefas.xlsx', status: 'PREVIEW', createdAt: '2026-12-21T10:00:00.000Z', confirmedAt: null,
    createdBy: 'Ana Admin', confirmedBy: null,
    counts: { recurringToCreate: 2, osToCreate: 1, skipped: 1, errors: 0 },
    canConfirm: true,
    preview: {
      rows: [
        { sheet: 'Recorrentes', rowNumber: 2, name: 'ICMS', outcome: 'create' },
        { sheet: 'Recorrentes', rowNumber: 3, name: 'DAS', outcome: 'create' },
        { sheet: 'Recorrentes', rowNumber: 4, name: 'Folha', outcome: 'skip' },
        { sheet: 'OS', rowNumber: 2, name: 'Abertura de empresa', outcome: 'create' },
      ],
      problems: [{ sheet: 'Recorrentes', rowNumber: 4, column: 'Nome*', message: 'Já existe uma tarefa ou OS com este nome: será pulada.', level: 'warning' }],
      next: {
        2: [
          { place: 'São Paulo/SP', noTask: false, dueDate: '2027-01-11', competence: '2026-12', createdOn: '2027-01-01', target: null, bornLate: false },
          { place: 'demais locais', noTask: true },
        ],
        3: [{ place: null, noTask: false, dueDate: '2027-01-20', competence: '2026-12', createdOn: '2027-01-01', target: null, bornLate: false }],
      },
    },
    result: null,
    ...overrides,
  }
}

const withError = () => view({
  counts: { recurringToCreate: 1, osToCreate: 1, skipped: 0, errors: 1 },
  canConfirm: false,
  preview: {
    ...view().preview,
    rows: [
      { sheet: 'Recorrentes', rowNumber: 2, name: 'ICMS', outcome: 'create' },
      { sheet: 'Recorrentes', rowNumber: 3, name: 'DAS', outcome: 'error' },
      { sheet: 'OS', rowNumber: 2, name: 'Abertura de empresa', outcome: 'create' },
    ],
    problems: [{ sheet: 'Recorrentes', rowNumber: 3, column: 'Cliente vê (Sim)', message: 'Use Sim ou Não.', level: 'error' }],
  },
})

beforeEach(() => {
  toastSuccess.mockReset()
  toastError.mockReset()
  server.use(http.get(`${API}/template-imports`, () => HttpResponse.json([])))
})

function renderPage(path = '/app/settings/template-import') {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}><TemplateImport /></MemoryRouter>
    </QueryClientProvider>,
  )
}

async function uploadSheet() {
  const file = new File(['xlsx'], 'tarefas.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  await userEvent.upload(await screen.findByLabelText('Planilha preenchida (.xlsx)'), file)
  await userEvent.click(screen.getByRole('button', { name: 'Enviar planilha' }))
}

describe('Importar tarefas e OS', () => {
  it('a preview with an error disables the button and says sheet, row and column of the problem', async () => {
    server.use(http.post(`${API}/template-imports`, () => HttpResponse.json(withError(), { status: 201 })))
    renderPage()

    await uploadSheet()

    const problems = await screen.findByRole('list', { name: 'Problemas encontrados' })
    expect(within(problems).getByText('Recorrentes · linha 3 · Cliente vê (Sim): Use Sim ou Não.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Importar 1 tarefa e 1 OS' })).toBeDisabled()
  })

  it('a clean preview shows the counters, the confirm label and the next date of each task', async () => {
    server.use(http.get(`${API}/template-imports/imp1`, () => HttpResponse.json(view())))
    renderPage('/app/settings/template-import?id=imp1')

    const totals = await screen.findByRole('list', { name: 'Resumo da prévia' })
    expect(within(totals).getByText('Tarefas a criar').parentElement).toHaveTextContent('2')
    expect(within(totals).getByText('OS a criar').parentElement).toHaveTextContent('1')
    expect(within(totals).getByText('Puladas (já existem)').parentElement).toHaveTextContent('1')
    expect(within(totals).getByText('Com erro').parentElement).toHaveTextContent('0')
    expect(screen.getByRole('button', { name: 'Importar 2 tarefas e 1 OS' })).toBeEnabled()
    expect(screen.getByText('São Paulo/SP: vence 11/01/2027 · competência 12/2026 · criada em 01/01/2027')).toBeInTheDocument()
    expect(screen.getByText('demais locais: sem tarefa')).toBeInTheDocument()
    expect(screen.getByText('vence 20/01/2027 · competência 12/2026 · criada em 01/01/2027')).toBeInTheDocument()
  })

  it('a 409 on confirm reloads the import and shows the API message', async () => {
    const changed = view({
      counts: { recurringToCreate: 1, osToCreate: 1, skipped: 2, errors: 0 },
      preview: { ...view().preview, rows: [...view().preview.rows.slice(0, 1), { sheet: 'Recorrentes', rowNumber: 3, name: 'DAS', outcome: 'skip' }, ...view().preview.rows.slice(2)] },
    })
    let reads = 0
    server.use(
      http.get(`${API}/template-imports/imp1`, () => { reads += 1; return HttpResponse.json(reads === 1 ? view() : changed) }),
      http.post(`${API}/template-imports/imp1/confirm`, () =>
        HttpResponse.json({ message: 'Algo mudou desde a prévia. Confira a prévia atualizada antes de importar.' }, { status: 409 })),
    )
    renderPage('/app/settings/template-import?id=imp1')

    await userEvent.click(await screen.findByRole('button', { name: 'Importar 2 tarefas e 1 OS' }))

    await waitFor(() => expect(toastError).toHaveBeenCalledWith('Algo mudou desde a prévia. Confira a prévia atualizada antes de importar.'))
    expect(await screen.findByRole('button', { name: 'Importar 1 tarefa e 1 OS' })).toBeInTheDocument()
  })

  it('an imported view links to what was created', async () => {
    const imported = view({
      status: 'IMPORTED', canConfirm: false, confirmedAt: '2026-12-21T11:00:00.000Z', confirmedBy: 'Ana Admin',
      result: { recurring: [{ id: 'rt1', name: 'ICMS' }], os: [{ id: 'os1', name: 'Abertura de empresa' }] },
    })
    server.use(http.get(`${API}/template-imports/imp1`, () => HttpResponse.json(imported)))
    renderPage('/app/settings/template-import?id=imp1')

    expect(await screen.findByRole('link', { name: 'ICMS' })).toHaveAttribute('href', '/app/settings/recurring-templates/rt1/manage')
    expect(screen.getByRole('link', { name: 'Abertura de empresa' })).toHaveAttribute('href', '/app/settings/os-models/os1/edit')
    expect(screen.queryByRole('button', { name: /^Importar/ })).not.toBeInTheDocument()
  })

  it('an expired preview asks for the spreadsheet again', async () => {
    server.use(http.get(`${API}/template-imports/imp1`, () => HttpResponse.json(view({ status: 'EXPIRED', canConfirm: false }))))
    renderPage('/app/settings/template-import?id=imp1')

    expect(await screen.findByText('A prévia expirou. Envie a planilha de novo.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Importar/ })).not.toBeInTheDocument()
  })

  it('the history opens an earlier import', async () => {
    const { preview: _p, result: _r, canConfirm: _c, ...summary } = view()
    server.use(
      http.get(`${API}/template-imports`, () => HttpResponse.json([summary])),
      http.get(`${API}/template-imports/imp1`, () => HttpResponse.json(view())),
    )
    renderPage()

    const history = await screen.findByRole('list', { name: 'Importações anteriores' })
    await userEvent.click(within(history).getByRole('button', { name: 'tarefas.xlsx' }))
    expect(await screen.findByRole('list', { name: 'Resumo da prévia' })).toBeInTheDocument()
  })
})
