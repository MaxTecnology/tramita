import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse, delay } from 'msw'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Toaster } from 'sonner'
import { beforeEach, expect, it } from 'vitest'
import { server } from '@/test/server'
import Requests from './Requests'

const API = 'http://localhost:3000'
let approved: unknown = null
const request = (extra: object) => ({
  id: 'r1', title: 'Recálculo DAS', description: null, status: 'PENDING', rejectionReason: null, taskId: null, boardId: null,
  departmentId: 'd1', cancelledByType: null, cancellationReason: null, createdAt: '2026-11-15T12:00:00.000Z',
  client: { id: 'c1', name: 'ACME' }, department: { id: 'd1', name: 'Fiscal' }, comments: [], attachments: [],
  osModelId: null, processTemplateId: null, competence: null, ...extra,
})

function renderPage(...reqs: object[]) {
  approved = null
  localStorage.setItem('user', JSON.stringify({ id: 'u1', name: 'Bruna', role: 'ORG_ADMIN', organizationId: 'o1' }))
  server.use(
    http.get(`${API}/users/me`, () => HttpResponse.json({ id: 'u1', role: 'ORG_ADMIN', departments: [], seesDepartmentWork: true })),
    http.get(`${API}/requests`, () => HttpResponse.json(reqs.map(request))),
    http.get(`${API}/os-models`, () => HttpResponse.json([{ id: 'm1', name: 'Recálculo DAS' }, { id: 'm2', name: 'Certidão' }])),
    http.post(`${API}/requests/r1/approve`, async ({ request: r }) => { approved = await r.json(); return HttpResponse.json({}) }),
  )
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><Requests /></MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => localStorage.clear())

it('a request for an OS opens as that OS by default', async () => {
  renderPage({ osModelId: 'm1', competence: '2025-03-01T00:00:00.000Z' })
  await userEvent.click(await screen.findByRole('button', { name: 'Aprovar' }))
  expect(screen.getByRole('button', { name: 'Abrir como OS' })).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByLabelText('Modelo de OS')).toHaveValue('m1')
  await userEvent.click(screen.getAllByRole('button', { name: 'Aprovar' }).at(-1)!)
  await waitFor(() => expect(approved).toEqual({ mode: 'OS', osModelId: 'm1' }))
})

it('a free request can be opened as an OS chosen by the office', async () => {
  renderPage({})
  await userEvent.click(await screen.findByRole('button', { name: 'Aprovar' }))
  await userEvent.click(screen.getByRole('button', { name: 'Abrir como OS' }))
  await userEvent.selectOptions(screen.getByLabelText('Modelo de OS'), 'm2')
  await userEvent.click(screen.getAllByRole('button', { name: 'Aprovar' }).at(-1)!)
  await waitFor(() => expect(approved).toEqual({ mode: 'OS', osModelId: 'm2' }))
})

it('a request for a process model says the process opens from that model', async () => {
  renderPage({ title: 'Abertura de empresa', processTemplateId: 'p1', processTemplate: { id: 'p1', name: 'Abertura de empresa' } })
  await userEvent.click(await screen.findByRole('button', { name: 'Aprovar' }))
  expect(screen.getByText(/Será aberto o processo do modelo "Abertura de empresa"/)).toBeInTheDocument()
  expect(screen.queryByText(/3 colunas padrão/)).not.toBeInTheDocument()
})

it('a free request still says the new process gets the default columns', async () => {
  renderPage({})
  await userEvent.click(await screen.findByRole('button', { name: 'Aprovar' }))
  expect(screen.getByText(/3 colunas padrão/)).toBeInTheDocument()
})

it('the office sees and downloads the files the client attached', async () => {
  renderPage({ attachments: [{ id: 'a1', filename: 'contrato-social.pdf', mimeType: 'application/pdf', size: 5120, createdAt: '2026-11-15T12:00:00.000Z', url: 'https://signed.example/cs' }] })
  expect(await screen.findByRole('link', { name: /contrato-social\.pdf/ })).toHaveAttribute('href', 'https://signed.example/cs')
  expect(screen.queryByText('Anexar arquivo')).not.toBeInTheDocument()
})

it('standard header; each request says when it arrived', async () => {
  renderPage({})
  expect(await screen.findByRole('heading', { name: 'Solicitações' })).toBeInTheDocument()
  expect(screen.getByRole('radio', { name: 'Pendentes' })).toHaveAttribute('aria-checked', 'true')
  expect(await screen.findByText(/Recebida em 15\/11\/2026/)).toBeInTheDocument()
  expect(screen.getByLabelText('Buscar solicitações')).toBeInTheDocument()
})

it('counts in Portuguese and keeps the page while another situation loads', async () => {
  renderPage({})
  server.use(http.get(`${API}/requests`, async ({ request: req }) => {
    const status = new URL(req.url).searchParams.get('status')
    if (status === 'APPROVED') { await delay(300); return HttpResponse.json([]) }
    return HttpResponse.json([request({}), request({ id: 'r2', title: 'Outra' })])
  }))
  await userEvent.click(await screen.findByRole('radio', { name: 'Todas' }))
  expect(await screen.findByText('2 solicitações')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('radio', { name: 'Aprovadas' }))
  expect(screen.getByRole('heading', { name: 'Solicitações' })).toBeInTheDocument()
  expect(screen.getByRole('radio', { name: 'Aprovadas' })).toHaveAttribute('aria-checked', 'true')
  expect(screen.getByLabelText('Recebidas até')).toBeInTheDocument()
})

it('"Recebidas até" includes the whole last day, up to its last second', async () => {
  const lastSecond = new Date(2026, 10, 15, 23, 59, 59, 500).toISOString()
  renderPage({ title: 'Pedido da meia-noite', createdAt: lastSecond })
  await screen.findByText('Pedido da meia-noite')
  const until = screen.getByLabelText('Recebidas até')
  await userEvent.type(until, '2026-11-15')
  expect(screen.getByText('Pedido da meia-noite')).toBeInTheDocument()
})

it('someone else is already evaluating it: says so, closes and reads the list again', async () => {
  renderPage({})
  let reads = 0
  const message = 'Esta solicitação está sendo avaliada ou já mudou de situação. Atualize a tela.'
  server.use(
    http.get(`${API}/requests`, () => { reads++; return HttpResponse.json([request({})]) }),
    http.post(`${API}/requests/r1/approve`, () => HttpResponse.json({ message }, { status: 409 })),
  )
  render(<Toaster />)
  await userEvent.click(await screen.findByRole('button', { name: 'Aprovar' }))
  const before = reads
  await userEvent.click(screen.getAllByRole('button', { name: 'Aprovar' }).at(-1)!)
  expect(await screen.findByText(message)).toBeInTheDocument()
  await waitFor(() => expect(reads).toBeGreaterThan(before))
  expect(screen.getAllByRole('button', { name: 'Aprovar' })).toHaveLength(1)
})

it.each([
  ['Rejeitar', 'Motivo (opcional)'],
  ['Pedir mais informação', 'O que você precisa saber?'],
])('%s: what was typed for one client does not show up for the next', async (button, field) => {
  renderPage({}, { id: 'r2', title: 'Certidão', client: { id: 'c2', name: 'Mercado Sol' } })
  await waitFor(() => expect(screen.getAllByRole('button', { name: button })).toHaveLength(2))
  await userEvent.click(screen.getAllByRole('button', { name: button })[0])
  await userEvent.type(screen.getByLabelText(field), 'Só para a ACME')
  await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
  await userEvent.click(screen.getAllByRole('button', { name: button })[1])
  expect(screen.getByLabelText(field)).toHaveValue('')
})
