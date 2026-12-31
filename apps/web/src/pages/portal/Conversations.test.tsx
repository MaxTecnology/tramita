import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { server } from '@/test/server'
import PortalConversations from './Conversations'

vi.mock('./Layout', () => ({ usePortalClient: () => ({ clientId: 'c1', clients: [{ id: 'c1', name: 'Padaria Central' }] }) }))

const API = 'http://localhost:3000'
const msg = { content: 'Segue a guia', authorName: 'Marina', fromClient: false, createdAt: '2026-12-27T12:00:00.000Z' }
const items = [
  { kind: 'task', id: 't1', title: 'Fechamento fiscal', departmentName: 'Fiscal', competence: '2026-12', process: null, unread: 2, link: '/portal/send?competence=2026-12&task=t1', lastMessage: msg },
  { kind: 'request', id: 'r1', title: 'Certidão', departmentName: 'Societário', competence: null, process: null, unread: 0, link: '/portal/requests?request=r1', lastMessage: { ...msg, content: 'Qual o motivo?', authorName: 'Paulo' } },
]
const State = () => <p data-testid="state">{JSON.stringify(useLocation().state)}</p>
let read: { url: string; body: unknown }[] = []
let asked: string[] = []
let qc: QueryClient

function show(entry: string | { pathname: string; search: string; state: unknown } = '/portal/conversations', list: object[] = items) {
  read = []; asked = []
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  localStorage.setItem('user', JSON.stringify({ id: 'u1', name: 'Ana', role: 'CLIENT', organizationId: 'o1', orgName: 'Horizonte' }))
  server.use(
    http.get(`${API}/portal/conversations`, ({ request }) => { asked.push(new URL(request.url).search); return HttpResponse.json({ items: list, hasMore: false }) }),
    http.get(`${API}/tasks/:id/comments`, () => HttpResponse.json([{ id: 'm1', content: 'Segue a guia', authorType: 'USER', user: { id: 's', name: 'Marina' }, client: null, createdAt: msg.createdAt, deletedAt: null }])),
    http.get(`${API}/requests/:id/comments`, () => HttpResponse.json([])),
    http.post(`${API}/notifications/:what`, async ({ request, params }) => { read.push({ url: String(params.what), body: await request.json() }); return HttpResponse.json({ count: 1 }) }),
  )
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[entry]}><Routes><Route path="/portal/conversations" element={<><PortalConversations /><State /></>} /></Routes></MemoryRouter>
    </QueryClientProvider>,
  )
}
beforeEach(() => localStorage.clear())

describe('Conversas do portal', () => {
  it('opens a task conversation, marks it as read and links to where it belongs', async () => {
    show()
    await userEvent.click(await screen.findByRole('link', { name: /Fechamento fiscal/ }))
    expect(await screen.findByRole('heading', { name: 'Fechamento fiscal' })).toBeInTheDocument()
    expect(await screen.findByPlaceholderText('Adicionar comentário...')).toBeInTheDocument()
    await waitFor(() => expect(read).toEqual([{ url: 'read-by-task', body: { taskId: 't1' } }]))
    expect(screen.getByRole('link', { name: 'Ver documentos pedidos' })).toHaveAttribute('href', items[0].link)
  })

  it('a request conversation is read by request', async () => {
    show('/portal/conversations?request=r1', [items[0], { ...items[1], unread: 1 }])
    expect(await screen.findByRole('heading', { name: 'Certidão' })).toBeInTheDocument()
    await waitFor(() => expect(read).toEqual([{ url: 'read-by-request', body: { requestId: 'r1' } }]))
    expect(screen.getByRole('link', { name: 'Ver solicitação' })).toHaveAttribute('href', items[1].link)
  })

  it('filters the unread ones', async () => {
    show()
    await userEvent.click(await screen.findByRole('radio', { name: 'Não lidas, 1' }))
    expect(within(screen.getByRole('list', { name: 'Conversas' })).getAllByRole('link')).toHaveLength(1)
  })

  it('reading the last unread one brings the whole list back', async () => {
    show()
    await userEvent.click(await screen.findByRole('radio', { name: 'Não lidas, 1' }))
    server.use(http.get(`${API}/portal/conversations`, () => HttpResponse.json({ items: items.map((i) => ({ ...i, unread: 0 })), hasMore: false })))
    await userEvent.click(screen.getByRole('link', { name: /Fechamento fiscal/ }))
    await waitFor(() => expect(within(screen.getByRole('list', { name: 'Conversas' })).getAllByRole('link')).toHaveLength(2))
  })

  it('a conversation chosen in the list stays open when its only message is removed', async () => {
    show()
    await userEvent.click(await screen.findByRole('link', { name: /Certidão/ }))
    server.use(
      http.get(`${API}/portal/conversations`, ({ request }) => HttpResponse.json({ items: new URL(request.url).searchParams.get('requestId') === 'r1' ? [items[0], { ...items[1], lastMessage: null }] : [items[0]], hasMore: false })),
      http.get(`${API}/requests/:id/comments`, () => HttpResponse.json([{ id: 'm9', content: 'Minha', authorType: 'CLIENT', user: null, client: { id: 'c1', name: 'Padaria Central' }, createdAt: msg.createdAt, deletedAt: null }])),
      http.delete(`${API}/:any*`, () => HttpResponse.json({})),
    )
    // What was being written survives the reload
    await userEvent.type(await screen.findByPlaceholderText('Adicionar comentário...'), 'Outra')
    qc.invalidateQueries()
    await waitFor(() => expect(screen.getByText('Nenhuma mensagem ainda')).toBeInTheDocument())
    expect(screen.getByRole('heading', { name: 'Certidão' })).toBeInTheDocument()
    expect(screen.getByPlaceholderText('Adicionar comentário...')).toHaveValue('Outra')
  })

  it('removing a message refreshes the list beside it', async () => {
    show('/portal/conversations?task=t1')
    server.use(
      http.get(`${API}/tasks/:id/comments`, () => HttpResponse.json([{ id: 'm9', content: 'Minha', authorType: 'CLIENT', user: null, client: { id: 'c1', name: 'Padaria Central' }, createdAt: msg.createdAt, deletedAt: null }])),
      http.delete(`${API}/comments/m9`, () => HttpResponse.json({})),
    )
    await screen.findByText('Minha')
    await waitFor(() => expect(asked.length).toBeGreaterThan(1)) // the reload after marking as read
    const before = asked.length
    await userEvent.click(screen.getByRole('button', { name: /Remover/ }))
    const confirm = screen.queryByRole('dialog')
    if (confirm) await userEvent.click(within(confirm).getByRole('button', { name: /Remover/ }))
    await waitFor(() => expect(asked.length).toBeGreaterThan(before))
  })

  it('"Pedir guia atualizada" arrives with the conversation asked for and the message ready to send', async () => {
    show({ pathname: '/portal/conversations', search: '?task=t7', state: { draft: 'Pode enviar a guia atualizada?' } }, [{ ...items[0], id: 't7', lastMessage: null, unread: 0 }])
    expect(await screen.findByPlaceholderText('Adicionar comentário...')).toHaveValue('Pode enviar a guia atualizada?')
    expect(asked[0]).toContain('taskId=t7')
    // Reloading the page must not write it again
    expect(screen.getByTestId('state')).toHaveTextContent('null')
  })

  it('a message already sent is not written again when the person comes back to that conversation', async () => {
    show({ pathname: '/portal/conversations', search: '?task=t1', state: { draft: 'Pode enviar a guia atualizada?' } })
    server.use(http.post(`${API}/tasks/t1/comments`, () => HttpResponse.json({})))
    await waitFor(() => expect(screen.getByPlaceholderText('Adicionar comentário...')).toHaveValue('Pode enviar a guia atualizada?'))
    await userEvent.click(screen.getByRole('button', { name: 'Enviar' }))
    await waitFor(() => expect(screen.getByPlaceholderText('Adicionar comentário...')).toHaveValue(''))
    // Another company: this conversation leaves the screen and comes back, with the same address
    server.use(http.get(`${API}/portal/conversations`, () => HttpResponse.json({ items: [], hasMore: false })))
    await qc.refetchQueries({ queryKey: ['portal-conversations'] })
    await screen.findByText('Conversa não encontrada.')
    server.use(http.get(`${API}/portal/conversations`, () => HttpResponse.json({ items, hasMore: false })))
    await qc.refetchQueries({ queryKey: ['portal-conversations'] })
    expect(await screen.findByPlaceholderText('Adicionar comentário...')).toHaveValue('')
  })

  it('a conversation that is not there says so and keeps the list', async () => {
    show('/portal/conversations?task=gone')
    expect(await screen.findByText('Conversa não encontrada.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Certidão/ })).toBeInTheDocument()
  })
})
