import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { server } from '@/test/server'
import type { ClientImportView } from '@/types'
import ClientImport from './ClientImport'

const API = 'http://localhost:3000'
const toastSuccess = vi.fn()
const toastError = vi.fn()
vi.mock('sonner', () => ({ toast: { success: (m: string) => toastSuccess(m), error: (m: string) => toastError(m), info: (m: string) => toastSuccess(m) } }))

function view(overrides: Partial<ClientImportView> = {}): ClientImportView {
  return {
    id: 'imp1', fileName: 'clientes.xlsx', status: 'PREVIEW', createdAt: '2026-12-19T10:00:00.000Z', startedAt: null, finishedAt: null,
    totals: { total: 5, ready: 3, skipped: 1, error: 1, created: 0 },
    freeSlots: 50, canConfirm: true, blockReason: null,
    problems: [
      { rowNumber: 3, column: 'Contato do portal: e-mail', message: 'Contato já existe no portal: vai ganhar acesso a este cliente', level: 'warning' },
      { rowNumber: 4, column: 'Cidade', message: 'Cidade não encontrada em SE. Parecidas: Aracaju', level: 'error' },
    ],
    ...overrides,
  }
}

let posts: { url: string; body: unknown }[] = []
beforeEach(() => {
  posts = []
  toastSuccess.mockReset()
  toastError.mockReset()
  server.use(http.get(`${API}/clients/import`, () => HttpResponse.json([])))
})

function renderPage(path = '/app/clients/import') {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/app/clients/import" element={<ClientImport />} />
          <Route path="/app/settings/client-users" element={<p>acessos ao portal</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

async function uploadSheet() {
  const file = new File(['xlsx'], 'clientes.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  await userEvent.upload(await screen.findByLabelText('Planilha preenchida (.xlsx)'), file)
  await userEvent.click(screen.getByRole('button', { name: 'Enviar planilha' }))
}

describe('Importar clientes', () => {
  it('shows the preview totals, the block reason and disables "Importar N clientes"', async () => {
    const blocked = view({ canConfirm: false, freeSlots: 2, blockReason: 'O plano permite mais 2 clientes; a planilha tem 3 prontos. Nada será importado.' })
    server.use(http.post(`${API}/clients/import`, () => HttpResponse.json(blocked, { status: 201 })))
    renderPage()

    await uploadSheet()

    const totals = await screen.findByRole('list', { name: 'Resumo da prévia' })
    expect(within(totals).getByText('Prontos').parentElement).toHaveTextContent('3')
    expect(within(totals).getByText('Ignorados (já existem)').parentElement).toHaveTextContent('1')
    expect(within(totals).getByText('Com erro').parentElement).toHaveTextContent('1')
    expect(screen.getByText('O plano permite mais 2 clientes; a planilha tem 3 prontos. Nada será importado.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Importar 3 clientes' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Baixar linhas com erro' })).toBeInTheDocument()
  })

  it('filters problems to errors only', async () => {
    server.use(http.get(`${API}/clients/import/imp1`, () => HttpResponse.json(view())))
    renderPage('/app/clients/import?id=imp1')

    const table = await screen.findByRole('table', { name: 'Problemas encontrados' })
    expect(within(table).getByText('Contato já existe no portal: vai ganhar acesso a este cliente')).toBeInTheDocument()
    await userEvent.click(screen.getByLabelText('Só erros'))
    expect(within(table).queryByText('Contato já existe no portal: vai ganhar acesso a este cliente')).not.toBeInTheDocument()
    expect(within(table).getByText('Cidade não encontrada em SE. Parecidas: Aracaju')).toBeInTheDocument()
  })

  it('confirming shows progress "120 de 300" and then the summary with "Enviar convites"', async () => {
    const totals = { total: 300, ready: 300, skipped: 0, error: 0, created: 0 }
    let current = view({ totals, problems: [] })
    server.use(
      http.get(`${API}/clients/import`, () => HttpResponse.json([
        { id: 'imp1', fileName: 'clientes.xlsx', status: current.status, createdAt: current.createdAt, createdByName: 'Ana', totals: current.totals },
      ])),
      http.get(`${API}/clients/import/imp1`, () => HttpResponse.json(current)),
      http.post(`${API}/clients/import/imp1/confirm`, () => {
        current = view({ status: 'RUNNING', canConfirm: false, totals: { ...totals, created: 120 }, problems: [] })
        return HttpResponse.json(current)
      }),
    )
    renderPage('/app/clients/import?id=imp1')

    await userEvent.click(await screen.findByRole('button', { name: 'Importar 300 clientes' }))
    expect(await screen.findByText('120 de 300')).toBeInTheDocument()
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '120')

    current = view({ status: 'DONE', canConfirm: false, totals: { ...totals, created: 298, error: 2 }, problems: [] })
    expect(await screen.findByText('298 clientes criados, 2 com erro', {}, { timeout: 4000 })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Enviar convites' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Ver clientes' })).toHaveAttribute('href', '/app/clients')
    // The history follows the import it shows: no stale "Importando" once it finished
    const history = screen.getByRole('list', { name: 'Importações anteriores' })
    await waitFor(() => expect(within(history).getByText('Concluída')).toBeInTheDocument())
  })

  it('a 409 on confirm (double click, or another tab confirmed first) reloads the import instead of showing an error', async () => {
    const totals = { total: 3, ready: 3, skipped: 0, error: 0, created: 0 }
    let current = view({ totals, problems: [] })
    server.use(
      http.get(`${API}/clients/import/imp1`, () => HttpResponse.json(current)),
      http.post(`${API}/clients/import/imp1/confirm`, () => {
        current = view({ status: 'RUNNING', canConfirm: false, totals: { ...totals, created: 1 }, problems: [] })
        return HttpResponse.json({ message: 'Esta importação já foi confirmada ou a prévia venceu.' }, { status: 409 })
      }),
    )
    renderPage('/app/clients/import?id=imp1')

    await userEvent.click(await screen.findByRole('button', { name: 'Importar 3 clientes' }))

    expect(await screen.findByText('1 de 3')).toBeInTheDocument()
    expect(toastError).not.toHaveBeenCalled()
  })

  it('"Enviar convites" starts the batch of that import and leads to its progress', async () => {
    server.use(
      http.get(`${API}/clients/import/imp1`, () => HttpResponse.json(view({ status: 'DONE', canConfirm: false, totals: { total: 3, ready: 3, skipped: 0, error: 0, created: 3 }, problems: [] }))),
      http.post(`${API}/client-users/invites/runs`, async ({ request }) => {
        posts.push({ url: request.url, body: await request.json() })
        return HttpResponse.json({ created: true, added: 3, run: { id: 'r1', status: 'RUNNING' } }, { status: 201 })
      }),
    )
    renderPage('/app/clients/import?id=imp1')
    await userEvent.click(await screen.findByRole('button', { name: 'Enviar convites' }))

    expect(await screen.findByText('acessos ao portal')).toBeInTheDocument()
    expect(toastSuccess).toHaveBeenCalledWith('3 convites serão enviados')
    expect(posts).toEqual([{ url: `${API}/client-users/invites/runs`, body: { importId: 'imp1' } }])
  })

  it('"Enviar convites" with nobody left says so and stays', async () => {
    server.use(
      http.get(`${API}/clients/import/imp1`, () => HttpResponse.json(view({ status: 'DONE', canConfirm: false, totals: { total: 3, ready: 3, skipped: 0, error: 0, created: 3 }, problems: [] }))),
      http.post(`${API}/client-users/invites/runs`, () => HttpResponse.json({ created: false, added: 0, run: null })),
    )
    renderPage('/app/clients/import?id=imp1')
    await userEvent.click(await screen.findByRole('button', { name: 'Enviar convites' }))
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('Nenhum contato novo para convidar'))
    expect(screen.queryByText('acessos ao portal')).not.toBeInTheDocument()
  })

  it('the template 409 shows the guidance with links to Departments and Users', async () => {
    const message = 'Cadastre ao menos um departamento com alguém da equipe antes de baixar o modelo (Configurações › Departamentos e Usuários).'
    server.use(http.get(`${API}/clients/import/template`, () => HttpResponse.json({ message }, { status: 409 })))
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: 'Baixar modelo' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(message)
    expect(within(alert).getByRole('link', { name: 'Departamentos' })).toHaveAttribute('href', '/app/settings/departments')
    expect(within(alert).getByRole('link', { name: 'Usuários' })).toHaveAttribute('href', '/app/users')
  })

  it('the history opens an import', async () => {
    server.use(
      http.get(`${API}/clients/import`, () => HttpResponse.json([
        { id: 'imp1', fileName: 'clientes.xlsx', status: 'DONE', createdAt: '2026-12-19T10:00:00.000Z', createdByName: 'Ana', totals: { total: 3, ready: 3, skipped: 0, error: 0, created: 3 } },
      ])),
      http.get(`${API}/clients/import/imp1`, () => HttpResponse.json(view({ status: 'DONE', canConfirm: false, totals: { total: 3, ready: 3, skipped: 0, error: 0, created: 3 }, problems: [] }))),
    )
    renderPage()

    const history = await screen.findByRole('list', { name: 'Importações anteriores' })
    expect(within(history).getByText('Concluída')).toBeInTheDocument()
    expect(within(history).getByText('Ana')).toBeInTheDocument()
    await userEvent.click(within(history).getByRole('button', { name: 'clientes.xlsx' }))
    expect(await screen.findByText('3 clientes criados, 0 com erro')).toBeInTheDocument()
  })
})
