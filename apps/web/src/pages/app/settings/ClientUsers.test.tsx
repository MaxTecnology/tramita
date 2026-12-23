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
let sent: unknown[] = []
let run: unknown = null
let runAsked = 0
let client: QueryClient
const RUN = { id: 'r1', status: 'RUNNING', total: 2, sent: 0, failed: 0, skipped: 0, pending: 2, waitingNextWindow: null, heldUntil: null, estimatedEnd: null, subscriptionStopped: false, failures: [] }
beforeEach(() => {
  deleted = null
  invited = null
  sent = []
  run = null
  runAsked = 0
  toastSuccess.mockReset()
  toastError.mockReset()
  confirmMock.mockReset().mockResolvedValue(true)
  server.use(
    http.get(`${API}/client-users`, () => HttpResponse.json([
      { id: 'c1', name: 'Carlos Lima', email: 'carlos@acme.com', phone: null, isActive: true, invitePending: true, inviteSent: true, accesses: [access('k1', 'ACME', 'Fiscal'), access('k1', 'ACME', 'Pessoal'), access('k2', 'Padaria Boa', 'Fiscal')] },
      { id: 'c3', name: 'Eva Souza', email: 'eva@acme.com', phone: null, isActive: true, invitePending: true, inviteSent: false, accesses: [access('k1', 'ACME', 'Fiscal')] },
      { id: 'c4', name: 'Fábio Reis', email: 'fabio@acme.com', phone: null, isActive: true, invitePending: true, inviteSent: false, accesses: [access('k9', 'Zeta', 'Fiscal')] },
      { id: 'c5', name: 'Gabi Nunes', email: 'gabi@acme.com', phone: null, isActive: true, invitePending: true, inviteSent: false, inviteQueued: true, accesses: [access('k1', 'ACME', 'Fiscal')] },
      { id: 'c6', name: 'Hugo Paz', email: 'hugo@old.com', phone: null, isActive: true, invitePending: true, inviteSent: false, accesses: [{ ...access('k8', 'Antiga', 'Fiscal'), client: { id: 'k8', name: 'Antiga', isActive: false } }] },
      { id: 'c2', name: 'Diana Rocha', email: 'diana@x.com', phone: null, isActive: false, accesses: [access('k3', 'Mercado Sul', 'Fiscal')] },
    ])),
    http.delete(`${API}/client-users/:id`, ({ params }) => { deleted = String(params.id); return HttpResponse.json({}) }),
    http.get(`${API}/client-users/invites/runs/current`, () => { runAsked++; return HttpResponse.json({ run }) }),
    http.post(`${API}/client-users/invites/runs/preview`, async ({ request }) => {
      const { clientIds } = (await request.json()) as { clientIds?: string[] }
      return HttpResponse.json({ people: clientIds ? clientIds.length : 2, paused: false, startsAt: '2027-01-07T09:00:00-03:00', endsAt: '2027-01-08T10:00:00-03:00' })
    }),
    http.post(`${API}/client-users/invites/runs`, async ({ request }) => {
      sent.push(await request.json())
      run = RUN
      return HttpResponse.json({ created: true, added: 2, run: RUN }, { status: 201 })
    }),
    http.post(`${API}/client-users/:id/invite`, ({ params }) => { invited = String(params.id); return HttpResponse.json({ email: true, whatsapp: true }) }),
  )
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}><MemoryRouter><ClientUsers /></MemoryRouter></QueryClientProvider>)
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

it('"N contatos sem convite" counts who is out of the open batch, and sends to all with the forecast', async () => {
  const notice = await screen.findByRole('status', { name: 'Contatos sem convite' })
  expect(notice).toHaveTextContent('2 contatos sem convite')
  expect(within(await row('Gabi Nunes')).getByText('Convite na fila')).toBeInTheDocument()
  await userEvent.click(within(notice).getByRole('button', { name: 'Enviar convites' }))
  const dialog = await screen.findByRole('dialog', { name: 'Enviar convites' })
  expect(await within(dialog).findByText(/Começa qui, 07\/01 às 9h e termina por volta de sex, 08\/01/)).toBeInTheDocument()
  await userEvent.click(within(dialog).getByRole('button', { name: 'Enviar para 2 contatos' }))
  await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('2 convites serão enviados'))
  expect(sent).toEqual([{}])
  expect(await screen.findByRole('region', { name: 'Enviando convites' })).toBeInTheDocument()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

it('sends only to the chosen clients', async () => {
  const notice = await screen.findByRole('status', { name: 'Contatos sem convite' })
  await userEvent.click(within(notice).getByRole('button', { name: 'Enviar convites' }))
  const dialog = await screen.findByRole('dialog', { name: 'Enviar convites' })
  await userEvent.click(within(dialog).getByRole('radio', { name: 'Escolher clientes' }))
  expect(within(dialog).getByText('Marque ao menos um cliente.')).toBeInTheDocument()
  expect(within(dialog).getByRole('button', { name: 'Enviar' })).toBeDisabled()
  await userEvent.type(within(dialog).getByLabelText('Buscar clientes'), 'zeta')
  expect(within(dialog).queryByRole('checkbox', { name: /ACME/ })).not.toBeInTheDocument()
  await userEvent.click(within(dialog).getByRole('checkbox', { name: /Zeta.*1 contato/ }))
  await userEvent.click(await within(dialog).findByRole('button', { name: 'Enviar para 1 contato' }))
  await waitFor(() => expect(sent).toEqual([{ clientIds: ['k9'] }]))
})

it('a refusal becomes a toast and keeps the choice open', async () => {
  server.use(http.post(`${API}/client-users/invites/runs`, () => HttpResponse.json({ message: 'Muitas tentativas' }, { status: 429 })))
  const notice = await screen.findByRole('status', { name: 'Contatos sem convite' })
  await userEvent.click(within(notice).getByRole('button', { name: 'Enviar convites' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Enviar para 2 contatos' }))
  await waitFor(() => expect(toastError).toHaveBeenCalledWith('Muitas tentativas'))
  expect(screen.getByRole('dialog', { name: 'Enviar convites' })).toBeInTheDocument()
})

it('asks again every 15 s only while a run is open', async () => {
  await screen.findByText('Carlos Lima')
  await waitFor(() => expect(runAsked).toBe(1))
  vi.useFakeTimers({ shouldAdvanceTime: true })
  try {
    await vi.advanceTimersByTimeAsync(31_000)
    expect(runAsked).toBe(1)
    run = RUN
    await client.refetchQueries({ queryKey: ['invite-run'] })
    expect(runAsked).toBe(2)
    await vi.advanceTimersByTimeAsync(15_500)
    expect(runAsked).toBe(3)
  } finally { vi.useRealTimers() }
})
