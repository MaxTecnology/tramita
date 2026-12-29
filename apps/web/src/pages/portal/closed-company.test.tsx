import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { server } from '@/test/server'
import PortalLayout from './Layout'
import PortalHomePage from './Home'
import PortalRequests from './Requests'
import PortalConversations from './Conversations'
import PortalMore from './More'
import SendDocuments from './SendDocuments'
import PortalBoard from './Board'
import ReceivedDocumentDetail from './ReceivedDocumentDetail'

// The office deactivated the company: everything is read, and nothing on screen changes anything

vi.mock('@/hooks/useInboxStream', () => ({ useInboxStream: () => undefined }))
vi.mock('@/hooks/useBoardStream', () => ({ useBoardStream: () => undefined }))

const API = 'http://localhost:3000'
const now = '2026-12-10T12:00:00.000Z'
const NOTICE = /encerrou o atendimento/
const inUse = { id: 'c1', name: 'Mercado Sol', closed: false }
const closed = { id: 'c2', name: 'Padaria Central', closed: true }
const message = { id: 'm1', content: 'Segue a guia', authorType: 'CLIENT', client: { id: 'c2', name: 'Padaria Central' }, user: null, createdAt: now }
const conversation = { kind: 'task', id: 't1', title: 'Fechamento', departmentName: 'Fiscal', competence: '2026-12', process: null, unread: 0, link: '/x', lastMessage: { content: 'Oi', authorName: 'Ana', fromClient: true, createdAt: now } }
const approval = { id: 'a1', taskId: 't1', title: 'Prévia da folha', message: null, status: 'PENDING', requestedAt: now, requestedByName: 'Dani', decidedAt: null, decisionNote: null, closeReason: null, waitedDays: null, decidedByName: null, decidedByClient: false, taskClosed: false, fileName: 'p.pdf', fileUrl: 'https://f/p.pdf' }
const asked = { id: 'r1', taskId: 't1', name: 'Extrato', status: 'PENDING', rejectionReason: null, clientCanChange: false, taskTitle: 'Fechamento', departmentName: 'Fiscal' }
const guide = {
  id: 'p1', clientId: 'c2', number: '2026/0184', title: 'DAS', dueDate: '2020-01-21T00:00:00.000Z', status: 'VIEWED', attachmentId: 'a', createdAt: now, competence: null, requiresPayment: true, amount: '10', paidAt: null,
  paidAmount: null, fileUpdatedAt: null, departmentName: 'Fiscal', content: null, attachment: { filename: 'das.pdf', mimeType: 'application/pdf' }, paymentProof: null, paidBy: null, conversationTaskId: 't1', events: [],
}
const task = { id: 't1', title: 'Contrato social', description: null, priority: 'MEDIUM', status: 'OPEN', position: 0, columnId: 'k1', dueDate: null, createdAt: now, updatedAt: now, departmentId: 'd1', competence: null, visibleToClient: true }

let services = 0
function show(path: string, { selected = 'c2', clients = [inUse, closed] as object[], document = {} } = {}) {
  localStorage.setItem('portal-client-id', selected)
  services = 0
  server.use(
    http.get(`${API}/portal/clients`, () => HttpResponse.json(clients)),
    http.get(`${API}/portal/office`, () => HttpResponse.json({ name: 'Horizonte', logoUrl: null })),
    http.get(`${API}/portal/home`, () => HttpResponse.json({ todo: [], newDocuments: [], documentsToSendInProcesses: 0 })),
    http.get(`${API}/portal/conversations`, () => HttpResponse.json({ items: [conversation], hasMore: false })),
    http.get(`${API}/portal/departments`, () => HttpResponse.json([])),
    http.get(`${API}/portal/services`, () => { services++; return HttpResponse.json([]) }),
    http.get(`${API}/portal/requests`, () => HttpResponse.json([{ id: 'q1', title: 'Certidão', description: null, status: 'NEEDS_INFO', createdAt: now, attachments: [{ id: 'f1', filename: 'rg.pdf', size: 10, url: 'https://f/rg.pdf', createdAt: now }] }])),
    http.get(`${API}/portal/document-requests/months`, () => HttpResponse.json([{ competence: '2026-12', pending: 0, total: 1 }])),
    http.get(`${API}/portal/document-requests`, () => HttpResponse.json({ competence: '2026-12', tasks: [{ taskId: 't1', title: 'Fechamento', departmentName: 'Fiscal', closed: false, requests: [asked], approvals: [approval], unreadMessages: 0 }] })),
    http.get(`${API}/portal/protocols/p1`, () => HttpResponse.json({ ...guide, ...document })),
    http.get(`${API}/portal/tasks/t1/documents`, () => HttpResponse.json({ requirements: [{ ...asked, attachment: null, signedUrl: null }], deliverables: [], approvals: [approval] })),
    http.get(`${API}/boards`, () => HttpResponse.json([{ id: 'b1', title: 'Abertura', dueDate: null, columns: [{ id: 'k1', title: 'Junta', position: 0, tasks: [task] }, { id: 'k2', title: 'Fim', position: 1, tasks: [] }] }])),
    http.get(`${API}/boards/b1`, () => HttpResponse.json({ id: 'b1', title: 'Abertura', clientId: 'c2', dueDate: null, columns: [{ id: 'k1', title: 'Junta', position: 0, tasks: [task] }] })),
    http.get(`${API}/tasks/t1/comments`, () => HttpResponse.json([message])),
    http.get(`${API}/requests/q1/comments`, () => HttpResponse.json([message])),
    http.get(`${API}/notifications/unread-count`, () => HttpResponse.json({ count: 0 })),
  )
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/portal" element={<PortalLayout />}>
            <Route path="home" element={<PortalHomePage />} />
            <Route path="requests" element={<PortalRequests />} />
            <Route path="conversations" element={<PortalConversations />} />
            <Route path="send" element={<SendDocuments />} />
            <Route path="more" element={<PortalMore />} />
            <Route path="board/:boardId" element={<PortalBoard />} />
            <Route path="documents/:id" element={<ReceivedDocumentDetail />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}
const noButton = (name: string | RegExp) => expect(screen.queryByRole('button', { name })).toBeNull()

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('user', JSON.stringify({ id: 'u1', name: 'Ana Ribeiro', role: 'CLIENT', organizationId: 'o1', orgName: 'Horizonte' }))
  localStorage.setItem('accessToken', 'x')
})

describe('portal de uma empresa desativada', () => {
  it('the list says which company is closed; the notice leaves with it', async () => {
    show('/portal/home')
    expect(await screen.findByText(NOTICE)).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Só para consulta' })).toBeInTheDocument()
    expect(screen.queryByText('Processos em andamento')).toBeNull()
    const [picker] = screen.getAllByRole('combobox', { name: 'Empresa' })
    expect(within(picker).getAllByRole('option').map((o) => o.textContent)).toEqual(['Mercado Sol', 'Padaria Central (encerrada)'])
    await userEvent.selectOptions(picker, 'c1')
    await waitFor(() => expect(screen.queryByText(NOTICE)).toBeNull())
    expect(await screen.findByRole('heading', { level: 1, name: 'Tudo em dia' })).toBeInTheDocument()
  })

  it('requests: the history and the files, nothing to ask, cancel or attach', async () => {
    show('/portal/requests')
    await userEvent.click(await screen.findByRole('button', { name: 'Conversa' }))
    expect(await screen.findByText('Segue a guia')).toBeInTheDocument()
    expect(screen.getByText(NOTICE)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'rg.pdf' })).toBeInTheDocument()
    for (const name of [/Nova solicitação/, 'Cancelar', 'Responder', 'Enviar', 'Remover']) noButton(name)
    expect(screen.queryByLabelText('Anexar arquivo')).toBeNull()
    expect(services).toBe(0)
  })

  it('conversations: read, without writing or removing', async () => {
    show('/portal/conversations?task=t1')
    expect(await screen.findByText('Segue a guia')).toBeInTheDocument()
    expect(screen.queryByPlaceholderText('Adicionar comentário...')).toBeNull()
    noButton('Remover')
  })

  it('documents asked: no longer needed, and the approval is not waited for', async () => {
    show('/portal/send')
    expect(await screen.findByText('Não precisa mais enviar')).toBeInTheDocument()
    expect(screen.getByText(/não é mais preciso responder/)).toBeInTheDocument()
    for (const name of ['Enviar arquivo', 'Nada a enviar', 'Aprovar', 'Pedir ajuste']) noButton(name)
  })

  it('a guide opened by a link follows its own company, whichever is selected', async () => {
    show('/portal/documents/p1', { selected: 'c1' })
    expect(await screen.findByText(NOTICE)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Abrir ou baixar/ })).toBeInTheDocument()
    expect(screen.queryByText('Já pagou?')).toBeNull()
    expect(screen.queryByRole('link', { name: 'Pedir guia atualizada' })).toBeNull()
    expect(screen.queryByText(/Peça uma guia atualizada/)).toBeNull()
  })

  it('a paid one is not undone', async () => {
    show('/portal/documents/p1', { document: { paidAt: now, paidAmount: '10' } })
    expect(await screen.findByText(/^Paga em/)).toBeInTheDocument()
    noButton('Desfazer pagamento')
  })

  it('a guide of a company in use keeps its actions while a closed one is selected', async () => {
    show('/portal/documents/p1', { document: { clientId: 'c1' } })
    expect(await screen.findByText('Já pagou?')).toBeInTheDocument()
    expect(screen.queryByText(NOTICE)).toBeNull()
  })

  it('a process follows its own company too', async () => {
    show('/portal/board/b1?task=t1&tab=documents', { selected: 'c1' })
    expect(await screen.findByText('Não precisa mais enviar')).toBeInTheDocument()
    noButton('Enviar arquivo')
    await userEvent.click(screen.getByRole('tab', { name: 'Comentários' }))
    expect(await screen.findByText('Segue a guia')).toBeInTheDocument()
    expect(screen.queryByPlaceholderText('Adicionar comentário...')).toBeNull()
  })

  it('what is about the person has no notice', async () => {
    show('/portal/more')
    expect(await screen.findByRole('heading', { level: 1, name: 'Mais' })).toBeInTheDocument()
    expect(screen.queryByText(NOTICE)).toBeNull()
  })

  it('an API that does not say it yet: nothing changes', async () => {
    show('/portal/conversations?task=t1', { clients: [{ id: 'c2', name: 'Padaria Central' }] })
    expect(await screen.findByPlaceholderText('Adicionar comentário...')).toBeInTheDocument()
    expect(screen.queryByText(NOTICE)).toBeNull()
  })
})
