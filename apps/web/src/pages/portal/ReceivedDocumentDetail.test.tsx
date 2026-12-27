import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import { server } from '@/test/server'
import ReceivedDocumentDetail from './ReceivedDocumentDetail'

const setClientId = vi.fn()
vi.mock('./Layout', () => ({ usePortalClient: () => ({ clientId: 'c1', clients: [], setClientId }) }))

const API = 'http://localhost:3000'
const doc = {
  id: 'p1', clientId: 'c2', number: '2026/0184', title: 'DAS de novembro', dueDate: '2020-01-21T00:00:00.000Z', status: 'VIEWED', attachmentId: 'a', createdAt: '2026-12-05T12:00:00.000Z',
  competence: '2026-11-01T00:00:00.000Z', requiresPayment: true, amount: '1284.6', paidAt: null, paidAmount: null, fileUpdatedAt: null, departmentName: 'Fiscal',
  content: 'Pagar até as 20h', attachment: { filename: 'das.pdf', mimeType: 'application/pdf' }, paymentProof: null, paidBy: null, conversationTaskId: 't1',
  events: [{ type: 'SENT', actorName: 'Marina', actorType: 'user', detail: null, createdAt: '2026-12-05T12:00:00.000Z' }],
}
function Landed() {
  const { pathname, search, state } = useLocation()
  return <p>{pathname}{search} {(state as { draft: string }).draft}</p>
}
function show(over: object = {}) {
  server.use(http.get(`${API}/portal/protocols/p1`, () => HttpResponse.json({ ...doc, ...over })))
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/portal/documents/p1']}>
        <Routes>
          <Route path="/portal/documents/:id" element={<ReceivedDocumentDetail />} />
          <Route path="/portal/conversations" element={<Landed />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('documento recebido', () => {
  it('an overdue guide warns, and asks the office for an updated one in its conversation', async () => {
    show()
    expect(await screen.findByText('Venceu em 21/01/2020')).toBeInTheDocument()
    expect(screen.getByText(/1\.284,60/, { selector: 'p' })).toBeInTheDocument()
    expect(screen.getByText('Enviado pelo escritório')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('link', { name: 'Pedir guia atualizada' }))
    expect(screen.getByText('/portal/conversations?task=t1 A guia "DAS de novembro" venceu em 21/01/2020. Pode enviar uma atualizada?')).toBeInTheDocument()
    // The conversation belongs to the company of the guide, whichever is selected
    expect(setClientId).toHaveBeenCalledWith('c2')
  })

  it('without a conversation the client can open, there is no button to nowhere', async () => {
    show({ conversationTaskId: null })
    await screen.findByText('Venceu em 21/01/2020')
    expect(screen.queryByRole('link', { name: 'Pedir guia atualizada' })).toBeNull()
  })

  it('a paid guide shows who paid, the proof and how to undo', async () => {
    show({ paidAt: '2026-12-17T13:00:00.000Z', paidAmount: '1284.6', paidBy: { name: 'Ana' }, paymentProof: { filename: 'comprovante.pdf' } })
    expect(await screen.findByText('Paga em 17/12/2026')).toBeInTheDocument()
    expect(screen.getByText(/Marcada por Ana/)).toBeInTheDocument()
    expect(screen.getByText('comprovante.pdf')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Desfazer pagamento' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Marcar como paga' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Pedir guia atualizada' })).toBeNull()
  })

  it('a document that is not a guide has no payment at all', async () => {
    show({ requiresPayment: false, amount: null, dueDate: null })
    expect(await screen.findByRole('button', { name: 'Abrir ou baixar' })).toBeInTheDocument()
    expect(screen.queryByText('Já pagou?')).toBeNull()
  })
})
