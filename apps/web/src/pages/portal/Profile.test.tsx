import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { server } from '@/test/server'
import OfficeProfile from '@/pages/app/settings/Profile'
import PortalProfile from './Profile'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const API = 'http://localhost:3000'
beforeEach(() => { vi.clearAllMocks() })

describe.each([['portal', PortalProfile], ['equipe', OfficeProfile]])('meu perfil: %s', (_name, Page) => {
  function show(answer: () => Response) {
    const saved: unknown[] = []
    server.use(
      http.get(`${API}/auth/me`, () => HttpResponse.json({ id: 'u1', name: 'Ana Ribeiro', email: 'ana@exemplo.com.br', phone: '5582999991234', role: 'CLIENT' })),
      http.patch(`${API}/auth/me`, async ({ request }) => { saved.push(await request.json()); return answer() }),
    )
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter><Page /></MemoryRouter>
      </QueryClientProvider>,
    )
    return saved
  }

  it('erasing the phone removes it', async () => {
    const saved = show(() => HttpResponse.json({}))
    await userEvent.clear(await screen.findByDisplayValue('5582999991234'))
    await userEvent.click(screen.getByRole('button', { name: /^Salvar/ }))
    await waitFor(() => expect(saved).toEqual([{ name: 'Ana Ribeiro', phone: null }]))
  })

  it('a refusal says why', async () => {
    show(() => HttpResponse.json({ message: 'Telefone inválido: 123' }, { status: 400 }))
    await screen.findByDisplayValue('5582999991234')
    await userEvent.click(screen.getByRole('button', { name: /^Salvar/ }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Telefone inválido: 123'))
  })
})
