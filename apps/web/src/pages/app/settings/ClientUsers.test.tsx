import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, expect, it, vi } from 'vitest'
import { server } from '@/test/server'
import ClientUsers from './ClientUsers'

const API = 'http://localhost:3000'
const confirmMock = vi.fn()
vi.mock('@/components/ui/app-dialogs', () => ({ askConfirm: (o: unknown) => confirmMock(o) }))
const toastSuccess = vi.fn()
const toastError = vi.fn()
vi.mock('sonner', () => ({ toast: { success: (m: string) => toastSuccess(m), error: (m: string) => toastError(m) } }))

const access = (clientId: string, client: string, department: string) => ({ client: { id: clientId, name: client }, department: { id: department, name: department } })
let deleted: string | null = null
let invited: string | null = null
let batch: unknown = null
let batchStatus = 200
beforeEach(() => {
  deleted = null
  invited = null
  batch = null
  batchStatus = 200
  toastSuccess.mockReset()
  toastError.mockReset()
  confirmMock.mockReset().mockResolvedValue(true)
  server.use(
    http.get(`${API}/client-users`, () => HttpResponse.json([
      { id: 'c1', name: 'Carlos Lima', email: 'carlos@acme.com', phone: null, isActive: true, invitePending: true, inviteSent: true, accesses: [access('k1', 'ACME', 'Fiscal'), access('k1', 'ACME', 'Pessoal'), access('k2', 'Padaria Boa', 'Fiscal')] },
      { id: 'c3', name: 'Eva Souza', email: 'eva@acme.com', phone: null, isActive: true, invitePending: true, inviteSent: false, accesses: [access('k1', 'ACME', 'Fiscal')] },
      { id: 'c4', name: 'Fábio Reis', email: 'fabio@acme.com', phone: null, isActive: true, invitePending: true, inviteSent: false, accesses: [access('k1', 'ACME', 'Fiscal')] },
      { id: 'c2', name: 'Diana Rocha', email: 'diana@x.com', phone: null, isActive: false, accesses: [access('k3', 'Mercado Sul', 'Fiscal')] },
    ])),
    http.delete(`${API}/client-users/:id`, ({ params }) => { deleted = String(params.id); return HttpResponse.json({}) }),
    http.post(`${API}/client-users/invites/send-pending`, async ({ request }) => {
      batch = await request.json()
      return batchStatus === 409
        ? HttpResponse.json({ message: 'Os convites já estão sendo enviados. Aguarde terminar.' }, { status: 409 })
        : HttpResponse.json({ queued: 2, waiting: 0, dailyLimit: 500 })
    }),
    http.post(`${API}/client-users/:id/invite`, ({ params }) => { invited = String(params.id); return HttpResponse.json({ email: true, whatsapp: true }) }),
  )
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><ClientUsers /></MemoryRouter></QueryClientProvider>)
})

const row = async (name: string) => (await screen.findByText(name)).closest('[data-list-row]') as HTMLElement

it('groups the accesses by company, with the departments of each', async () => {
  const carlos = await row('Carlos Lima')
  expect(within(carlos).getByText('ACME')).toBeInTheDocument()
  expect(within(carlos).getByText('Fiscal, Pessoal')).toBeInTheDocument()
  expect(within(carlos).getByText('Padaria Boa')).toBeInTheDocument()
  expect(within(await row('Diana Rocha')).getByText('Inativo')).toBeInTheDocument()
})

it('searches by person or company', async () => {
  await screen.findByText('Carlos Lima')
  await userEvent.type(screen.getByLabelText('Buscar acessos'), 'mercado')
  expect(screen.queryByText('Carlos Lima')).not.toBeInTheDocument()
  expect(screen.getByText('Diana Rocha')).toBeInTheDocument()
})

it('deactivating is in the menu and asks first; an inactive contact has nothing to deactivate', async () => {
  await userEvent.click(within(await row('Carlos Lima')).getByRole('button', { name: 'Mais ações de Carlos Lima' }))
  await userEvent.click(screen.getByRole('menuitem', { name: 'Desativar' }))
  await waitFor(() => expect(deleted).toBe('c1'))
  expect(within(await row('Diana Rocha')).queryByRole('button', { name: /Mais ações/ })).not.toBeInTheDocument()
})

it('a pending invite is marked and can be resent; the answer says where it went', async () => {
  const carlos = await row('Carlos Lima')
  expect(within(carlos).getByText('Convite enviado')).toBeInTheDocument()
  expect(within(await row('Diana Rocha')).queryByText(/Convite/)).not.toBeInTheDocument()
  await userEvent.click(within(carlos).getByRole('button', { name: 'Mais ações de Carlos Lima' }))
  await userEvent.click(screen.getByRole('menuitem', { name: 'Reenviar convite' }))
  await waitFor(() => expect(invited).toBe('c1'))
  expect(await screen.findByRole('dialog', { name: 'Convite enviado' })).toHaveTextContent(/carlos@acme.com.*e-mail e WhatsApp/s)
})

it('labels never-invited and invited-not-accepted differently', async () => {
  const eva = await row('Eva Souza')
  expect(within(eva).getByText('Convite não enviado')).toBeInTheDocument()
  expect(within(await row('Carlos Lima')).getByText('Convite enviado')).toBeInTheDocument()
  // Never invited: the individual action says "Enviar", not "Reenviar"
  await userEvent.click(within(eva).getByRole('button', { name: 'Mais ações de Eva Souza' }))
  expect(screen.queryByRole('menuitem', { name: 'Reenviar convite' })).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('menuitem', { name: 'Enviar convite' }))
  await waitFor(() => expect(invited).toBe('c3'))
})

it('shows "N contatos sem convite" and sends after confirming', async () => {
  const notice = await screen.findByRole('status', { name: 'Contatos sem convite' })
  expect(notice).toHaveTextContent('2 contatos sem convite')
  await userEvent.click(within(notice).getByRole('button', { name: 'Enviar convites' }))
  expect(confirmMock).toHaveBeenCalledWith(expect.objectContaining({
    title: 'Enviar o convite de acesso ao portal para 2 contatos?',
    description: 'Quem já foi convidado não recebe de novo.',
  }))
  await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('2 convites serão enviados'))
  expect(batch).toEqual({})
})

it('the 409 of a running batch becomes a toast', async () => {
  batchStatus = 409
  const notice = await screen.findByRole('status', { name: 'Contatos sem convite' })
  await userEvent.click(within(notice).getByRole('button', { name: 'Enviar convites' }))
  await waitFor(() => expect(toastError).toHaveBeenCalledWith('Os convites já estão sendo enviados. Aguarde terminar.'))
})
