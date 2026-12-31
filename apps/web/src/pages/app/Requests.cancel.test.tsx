import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, expect, it, vi } from 'vitest'
import { server } from '@/test/server'
import Requests from './Requests'

const API = 'http://localhost:3000'
const toastError = vi.fn()
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: (m: string) => toastError(m), warning: vi.fn(), info: vi.fn() } }))

const approvedRequest = {
  id: 'r1', title: 'Recálculo DAS', description: null, status: 'APPROVED', rejectionReason: null, taskId: 't1', boardId: 'b1',
  departmentId: 'd1', cancelledByType: null, cancellationReason: null, createdAt: '2026-11-15T12:00:00.000Z',
  client: { id: 'c1', name: 'ACME' }, department: { id: 'd1', name: 'Fiscal' }, comments: [], attachments: [],
  osModelId: null, processTemplateId: null, competence: null,
}

function renderPage(cancelAnswer: { status: number; message: string }, role = 'ORG_ADMIN') {
  localStorage.setItem('user', JSON.stringify({ id: 'u1', name: 'Bruna', role, organizationId: 'o1' }))
  server.use(
    http.get(`${API}/users/me`, () => HttpResponse.json({ id: 'u1', role, departments: [], seesDepartmentWork: true })),
    http.get(`${API}/requests`, () => HttpResponse.json([approvedRequest])),
    http.get(`${API}/os-models`, () => HttpResponse.json([])),
    http.post(`${API}/requests/r1/cancel`, () => HttpResponse.json({ message: cancelAnswer.message }, { status: cancelAnswer.status })),
  )
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><Requests /></MemoryRouter>
    </QueryClientProvider>,
  )
}

async function cancel() {
  await userEvent.click(await screen.findByRole('button', { name: 'Cancelar solicitação' }))
  await userEvent.type(screen.getByLabelText('Motivo (obrigatório)'), 'Cliente desistiu')
  await userEvent.click(screen.getByRole('button', { name: 'Confirmar cancelamento' }))
}

beforeEach(() => { localStorage.clear(); toastError.mockReset() })

it('cancelling twice (the task is already disregarded) says so, closes the dialog and refreshes the list', async () => {
  renderPage({ status: 409, message: 'Essa tarefa já foi desconsiderada' })
  await cancel()
  await waitFor(() => expect(toastError).toHaveBeenCalledWith('Essa tarefa já foi desconsiderada'))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Cancelar solicitação aprovada' })).not.toBeInTheDocument())
})

it('a task with history keeps the message the API gives', async () => {
  renderPage({ status: 409, message: 'Essa tarefa já teve movimentação — não pode ser cancelada por este caminho' })
  await cancel()
  await waitFor(() => expect(toastError).toHaveBeenCalledWith('Essa tarefa já teve movimentação — não pode ser cancelada por este caminho'))
})

it('any 409 closes the dialog, whatever the wording: the screen does not depend on the API text', async () => {
  renderPage({ status: 409, message: 'Texto reescrito pela API' })
  await cancel()
  await waitFor(() => expect(toastError).toHaveBeenCalledWith('Texto reescrito pela API'))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Cancelar solicitação aprovada' })).not.toBeInTheDocument())
})

it('an unexpected error keeps the dialog open to try again', async () => {
  renderPage({ status: 500, message: 'Erro interno do servidor' })
  await cancel()
  await waitFor(() => expect(toastError).toHaveBeenCalledWith('Erro interno do servidor'))
  expect(screen.getByRole('dialog', { name: 'Cancelar solicitação aprovada' })).toBeInTheDocument()
})

it('a collaborator does not see the button: only an admin or manager can cancel an approved request', async () => {
  renderPage({ status: 403, message: 'Sem permissão' }, 'ORG_MEMBER')
  expect(await screen.findByText('Recálculo DAS')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Cancelar solicitação' })).not.toBeInTheDocument()
})

it('a manager sees the button', async () => {
  renderPage({ status: 409, message: 'x' }, 'ORG_MANAGER')
  expect(await screen.findByRole('button', { name: 'Cancelar solicitação' })).toBeInTheDocument()
})
