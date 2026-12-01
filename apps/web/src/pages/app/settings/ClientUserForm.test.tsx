import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, expect, it, vi } from 'vitest'
import { server } from '@/test/server'
import ClientUserForm from './ClientUserForm'

const API = 'http://localhost:3000'
const toastSuccess = vi.fn()
vi.mock('sonner', () => ({ toast: { success: (m: string) => toastSuccess(m), error: vi.fn(), warning: vi.fn() } }))

let posted: Record<string, unknown> | null = null
beforeEach(() => {
  posted = null
  toastSuccess.mockReset()
  server.use(
    http.get(`${API}/clients`, () => HttpResponse.json([{ id: 'k1', name: 'ACME', isActive: true }])),
    http.get(`${API}/departments`, () => HttpResponse.json([{ id: 'd1', name: 'Fiscal' }])),
    http.get(`${API}/clients/:id/assignments`, () => HttpResponse.json([{ departmentId: 'd1', department: { id: 'd1', name: 'Fiscal' } }])),
    http.post(`${API}/client-users`, async ({ request }) => {
      posted = await request.json() as Record<string, unknown>
      return HttpResponse.json({ id: 'n1', email: 'fin@acme.com', ...(posted.password ? {} : { invite: { email: true, whatsapp: false } }) }, { status: 201 })
    }),
  )
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/app/settings/client-users/new']}>
        <Routes>
          <Route path="/app/settings/client-users/new" element={<ClientUserForm />} />
          <Route path="/app/settings/client-users" element={<p>lista de acessos</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
})

async function fillBasics() {
  await userEvent.type(screen.getByLabelText('Nome'), 'Financeiro ACME')
  await userEvent.type(screen.getByLabelText('E-mail'), 'fin@acme.com')
  await userEvent.selectOptions(screen.getByLabelText('Cliente'), 'k1')
  await waitFor(() => expect(within(screen.getByLabelText('Departamento')).getByRole('option', { name: 'Fiscal' })).toBeInTheDocument())
  await userEvent.selectOptions(screen.getByLabelText('Departamento'), 'd1')
  await userEvent.click(screen.getByRole('button', { name: 'Adicionar acesso' }))
}

it('by default the person gets an invite (no password typed by the office)', async () => {
  await screen.findByRole('heading', { name: 'Novo usuário' })
  expect(screen.getByRole('radio', { name: /Enviar convite/ })).toBeChecked()
  expect(screen.queryByLabelText('Senha')).not.toBeInTheDocument()
  await fillBasics()
  await userEvent.click(screen.getByRole('button', { name: 'Salvar' }))
  await screen.findByText('lista de acessos')
  expect(posted).not.toHaveProperty('password')
  expect(toastSuccess).toHaveBeenCalledWith('Convite enviado para fin@acme.com por e-mail')
})

it('or the office sets the password now, following the same rules the person sees', async () => {
  await screen.findByRole('heading', { name: 'Novo usuário' })
  await userEvent.click(screen.getByRole('radio', { name: /Definir senha agora/ }))
  await fillBasics()
  await userEvent.type(screen.getByLabelText('Senha'), 'curta')
  expect(screen.getByRole('list', { name: 'O que a senha precisa ter' })).toHaveTextContent('5/8')
  expect(screen.getByRole('button', { name: 'Salvar' })).toBeDisabled()
  await userEvent.clear(screen.getByLabelText('Senha'))
  await userEvent.type(screen.getByLabelText('Senha'), 'Portal@2026')
  await userEvent.click(screen.getByRole('button', { name: 'Salvar' }))
  await screen.findByText('lista de acessos')
  expect(posted).toMatchObject({ password: 'Portal@2026' })
})
