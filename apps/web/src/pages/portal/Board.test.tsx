import { render, screen, waitFor } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { server } from '@/test/server'
import PortalBoard from './Board'

vi.mock('./Layout', () => ({ usePortalClient: () => ({ clientId: 'c1', clients: [{ id: 'c1', name: 'Padaria Central' }] }) }))
vi.mock('@/hooks/useBoardStream', () => ({ useBoardStream: () => undefined }))

const API = 'http://localhost:3000'
const now = '2026-12-27T12:00:00.000Z'

let read: unknown[] = []
function show(search: string, over: object = {}) {
  read = []
  server.use(
    http.get(`${API}/boards/b1`, () => HttpResponse.json({
      id: 'b1', title: 'Abertura de empresa', clientId: 'c1', dueDate: null,
      columns: [{ id: 'k1', title: 'Em andamento', position: 0, tasks: [{ id: 't1', title: 'Contrato social', description: null, priority: 'MEDIUM', status: 'OPEN', position: 0, columnId: 'k1', dueDate: null, createdAt: now, updatedAt: now, departmentId: 'd1', competence: null, visibleToClient: true, ...over }] }],
    })),
    http.get(`${API}/portal/tasks/t1/documents`, () => HttpResponse.json({ requirements: [], deliverables: [], approvals: [] })),
    http.post(`${API}/notifications/read-by-task`, async ({ request }) => { read.push(await request.json()); return HttpResponse.json({ count: 1 }) }),
    http.get(`${API}/tasks/t1/comments`, () => HttpResponse.json([])),
  )
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[`/portal/board/b1${search}`]}><Routes><Route path="/portal/board/:boardId" element={<PortalBoard />} /></Routes></MemoryRouter>
    </QueryClientProvider>,
  )
}

it('what waits for the client opens where it is answered', async () => {
  show('?task=t1&tab=documents')
  expect(await screen.findByRole('tab', { name: 'Documentos' })).toHaveAttribute('aria-selected', 'true')
  expect(read).toEqual([])
})

it('a link of a message still opens the comments', async () => {
  show('?task=t1')
  expect(await screen.findByRole('tab', { name: 'Comentários' })).toHaveAttribute('aria-selected', 'true')
  await waitFor(() => expect(read).toEqual([{ taskId: 't1' }]))
})

it('a task that waits for another one says so, in the stage and when opened, without office words', async () => {
  show('', { osModelId: 'm1', releasedAt: null })
  const card = await screen.findByRole('button', { name: 'Abrir tarefa: Contrato social' })
  expect(card).toHaveTextContent('Aguardando outra etapa')
  await userEvent.click(card)
  const dialog = await screen.findByRole('dialog')
  expect(dialog).toHaveTextContent('Aguardando outra etapa')
  expect(dialog).not.toHaveTextContent(/outra OS/)
})

it('released, or finished without being released: the usual situation', async () => {
  show('', { osModelId: 'm1', releasedAt: now, status: 'STARTED' })
  expect(await screen.findByRole('button', { name: 'Abrir tarefa: Contrato social' })).toHaveTextContent('Em andamento')
  expect(screen.queryByText('Aguardando outra etapa')).toBeNull()
})
