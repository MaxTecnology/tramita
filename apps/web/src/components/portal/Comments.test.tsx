import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { server } from '@/test/server'
import { Comments } from '@/components/portal/Comments'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const existingComments = [
  {
    id: 'c1',
    content: 'Processo iniciado',
    authorType: 'USER',
    user: { id: 'u1', name: 'João Escrit.' },
    client: null,
    createdAt: '2024-01-01T10:00:00.000Z',
  },
]

function wrapper({ children }: { children: React.ReactNode }) {
  return (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      {children}
    </QueryClientProvider>
  )
}

it('lista comentários existentes com nome do autor', async () => {
  server.use(
    http.get('http://localhost:3000/tasks/task-1/comments', () =>
      HttpResponse.json(existingComments),
    ),
  )
  render(<Comments entityType="task" entityId="task-1" currentUserId="cl1" role="CLIENT" />, { wrapper })
  await waitFor(() => expect(screen.getByText('Processo iniciado')).toBeInTheDocument())
  expect(screen.getByText('João Escrit.')).toBeInTheDocument()
})

it('submits POST /tasks/:taskId/comments com content correto', async () => {
  let capturedBody: unknown
  server.use(
    http.get('http://localhost:3000/tasks/task-1/comments', () => HttpResponse.json([])),
    http.post('http://localhost:3000/tasks/task-1/comments', async ({ request }) => {
      capturedBody = await request.json()
      return HttpResponse.json({
        id: 'c2',
        content: 'Meu comentário',
        authorType: 'CLIENT',
        user: null,
        client: { id: 'cl1', name: 'Empresa ABC' },
        createdAt: new Date().toISOString(),
      })
    }),
  )

  render(<Comments entityType="task" entityId="task-1" currentUserId="cl1" role="CLIENT" />, { wrapper })
  await waitFor(() => screen.getByPlaceholderText('Adicionar comentário...'))

  const textarea = screen.getByPlaceholderText('Adicionar comentário...')
  await userEvent.type(textarea, 'Meu comentário')
  await userEvent.click(screen.getByRole('button', { name: 'Enviar' }))

  await waitFor(() => {
    expect(capturedBody).toMatchObject({ content: 'Meu comentário' })
  })
})

it('entityType="request" lê e grava em /requests/:id/comments', async () => {
  let capturedBody: unknown
  server.use(
    http.get('http://localhost:3000/requests/req-1/comments', () => HttpResponse.json([])),
    http.post('http://localhost:3000/requests/req-1/comments', async ({ request }) => {
      capturedBody = await request.json()
      return HttpResponse.json({
        id: 'rc1',
        content: 'Follow-up',
        authorType: 'CLIENT',
        user: null,
        client: { id: 'cl1', name: 'Empresa ABC' },
        createdAt: new Date().toISOString(),
      })
    }),
  )

  render(<Comments entityType="request" entityId="req-1" currentUserId="cl1" role="CLIENT" />, { wrapper })
  await waitFor(() => screen.getByPlaceholderText('Adicionar comentário...'))

  const textarea = screen.getByPlaceholderText('Adicionar comentário...')
  await userEvent.type(textarea, 'Follow-up')
  await userEvent.click(screen.getByRole('button', { name: 'Enviar' }))

  await waitFor(() => {
    expect(capturedBody).toMatchObject({ content: 'Follow-up' })
  })
})

describe('reading the office messages', () => {
  const API = 'http://localhost:3000'
  function open(role: 'CLIENT' | 'ORG_ADMIN', counts: number[]) {
    const read: unknown[] = []
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const refreshed = vi.spyOn(queryClient, 'invalidateQueries')
    server.use(
      http.get(`${API}/tasks/task-1/comments`, () => HttpResponse.json(existingComments)),
      http.post(`${API}/notifications/read-by-task`, async ({ request }) => { read.push(await request.json()); return HttpResponse.json({ count: counts.shift() ?? 0 }) }),
    )
    render(<QueryClientProvider client={queryClient}><Comments entityType="task" entityId="task-1" currentUserId="cl1" role={role} /></QueryClientProvider>)
    const counters = () => refreshed.mock.calls.filter(([f]) => f?.queryKey?.[0] === 'portal-conversations').length
    return { read, queryClient, counters }
  }

  it('is done when the conversation opens and again whenever it is reloaded, even with no new line', async () => {
    // The message can reach the screen before its notice exists: the reload the notice asks for reads it
    const { read, queryClient, counters } = open('CLIENT', [0, 1])
    await screen.findByText('Processo iniciado')
    await waitFor(() => expect(read).toEqual([{ taskId: 'task-1' }]))
    expect(counters()).toBe(0) // nothing was unread: no counter to refresh
    await queryClient.refetchQueries({ queryKey: ['comments'] })
    await waitFor(() => expect(read).toHaveLength(2))
    await waitFor(() => expect(counters()).toBe(1))
  })

  it('waits for the tab to be seen: a message that arrives with it hidden stays unread', async () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    const { read } = open('CLIENT', [1])
    await screen.findByText('Processo iniciado')
    await new Promise((r) => setTimeout(r, 50))
    expect(read).toEqual([])
    hidden.mockReturnValue(false)
    document.dispatchEvent(new Event('visibilitychange'))
    await waitFor(() => expect(read).toEqual([{ taskId: 'task-1' }]))
    document.dispatchEvent(new Event('visibilitychange')) // seen again, nothing new: not repeated
    await new Promise((r) => setTimeout(r, 50))
    expect(read).toHaveLength(1)
    hidden.mockRestore()
  })

  it('is only for the client: the office has its own bell', async () => {
    const { read } = open('ORG_ADMIN', [])
    await screen.findByText('Processo iniciado')
    await new Promise((r) => setTimeout(r, 50))
    expect(read).toEqual([])
  })
})
