import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { server } from '@/test/server'
import PortalHomePage from './Home'

vi.mock('./Layout', () => ({ usePortalClient: () => ({ clientId: 'c1', clients: [{ id: 'c1', name: 'Padaria Central' }] }) }))

const API = 'http://localhost:3000'
const day = (offset: number) => {
  const d = new Date()
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate() + offset)).toISOString()
}
const item = (o: object) => ({ kind: 'guide', id: 'x', title: 'X', taskTitle: 'Fechamento', dueDate: null, amount: null, rejectionReason: null, link: '/portal/documents/x', ...o })
const todo = [
  item({ id: 'g1', title: 'DAS', dueDate: day(-3), amount: '1284.6', link: '/portal/documents/g1' }),
  item({ kind: 'document', id: 'd1', title: 'Extrato', dueDate: day(1), link: '/portal/send?competence=2026-12&task=t1' }),
  item({ kind: 'document', id: 'd2', title: 'Notas', dueDate: day(1), rejectionReason: 'Foto cortada', link: '/portal/board/b1?task=t2' }),
  item({ kind: 'approval', id: 'a1', title: 'Resumo da folha', link: '/portal/send?competence=2026-12&task=t3' }),
]
const conversation = { kind: 'task', id: 't1', title: 'Fechamento', departmentName: 'Fiscal', competence: '2026-12', process: null, unread: 2, link: '/x', lastMessage: { content: 'Segue a guia', authorName: 'Marina', fromClient: false, createdAt: day(0) } }
const board = { id: 'b1', title: 'Alteração contratual', dueDate: null, columns: [{ id: 'k1', title: 'Junta', position: 0, tasks: [{ id: 't', status: 'OPEN', columnId: 'k1' }] }, { id: 'k2', title: 'Fim', position: 1, tasks: [] }] }

function show(over: object = {}, others: { conversations?: object[]; boards?: object[] } = {}) {
  server.use(
    http.get(`${API}/portal/home`, () => HttpResponse.json({ todo, newDocuments: [{ id: 'p1', title: 'Balancete', createdAt: day(0) }], ...over })),
    http.get(`${API}/portal/conversations`, () => HttpResponse.json({ items: others.conversations ?? [conversation, { ...conversation, id: 't9', title: 'Já lida', unread: 0 }], hasMore: false })),
    http.get(`${API}/boards`, ({ request }) => HttpResponse.json(new URL(request.url).searchParams.get('clientId') === 'c1' ? others.boards ?? [board] : [])),
  )
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><PortalHomePage /></MemoryRouter>
    </QueryClientProvider>,
  )
}
beforeEach(() => localStorage.clear())

describe('Início do portal', () => {
  it('lists everything that waits for the client, each opening its own place', async () => {
    show()
    expect(await screen.findByRole('heading', { name: '4 itens esperam você' })).toBeInTheDocument()
    const rows = within(screen.getByRole('list', { name: 'O que fazer' })).getAllByRole('link')
    expect(rows.map((r) => r.getAttribute('href'))).toEqual(todo.map((t) => t.link))
    expect(rows[0]).toHaveTextContent(/Guia vencida, R\$\s1\.284,60/)
    expect(rows[1]).toHaveTextContent('enviar até amanhã')
    expect(rows[2]).toHaveTextContent('Recusado: Foto cortada')
    expect(rows[3]).toHaveTextContent('falta sua aprovação')
  })

  it('filters by kind, with the count of each', async () => {
    show()
    await userEvent.click(await screen.findByRole('radio', { name: 'A enviar, 2' }))
    expect(within(screen.getByRole('list', { name: 'O que fazer' })).getAllByRole('link')).toHaveLength(2)
    await userEvent.click(screen.getByRole('radio', { name: 'Aprovar, 1' }))
    expect(within(screen.getByRole('list', { name: 'O que fazer' })).getByRole('link')).toHaveTextContent('Resumo da folha')
  })

  it('shows unread conversations, documents just received and the processes of this company', async () => {
    show()
    expect(await screen.findByRole('link', { name: /Fechamento.*Marina: Segue a guia/ })).toHaveAttribute('href', '/portal/conversations?task=t1')
    expect(screen.queryByText('Já lida')).toBeNull()
    expect(screen.getByRole('link', { name: /Balancete/ })).toHaveAttribute('href', '/portal/documents/p1')
    expect(await screen.findByRole('link', { name: /Alteração contratual/ })).toHaveAttribute('href', '/portal/board/b1')
  })

  it('says it is all done when nothing waits, and one item is singular', async () => {
    show({ todo: [], newDocuments: [] }, { conversations: [], boards: [] })
    expect(await screen.findByRole('heading', { name: 'Tudo em dia' })).toBeInTheDocument()
  })

  it('one item is singular', async () => {
    show({ todo: [todo[0]] })
    expect(await screen.findByRole('heading', { name: '1 item espera você' })).toBeInTheDocument()
  })
})
