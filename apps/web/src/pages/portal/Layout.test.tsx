import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { server } from '@/test/server'
import PortalLayout, { usePortalClient } from './Layout'

vi.mock('@/hooks/useInboxStream', () => ({ useInboxStream: () => undefined }))

const API = 'http://localhost:3000'
const Page = () => <p>empresa {usePortalClient().clientId}</p>

function show(clients = [{ id: 'c1', name: 'Padaria' }, { id: 'c2', name: 'Café' }], logoUrl: string | null = null) {
  localStorage.setItem('user', JSON.stringify({ id: 'u1', name: 'Ana Ribeiro', role: 'CLIENT', organizationId: 'o1', orgName: 'Horizonte' }))
  localStorage.setItem('accessToken', 'x')
  server.use(
    http.get(`${API}/portal/clients`, () => HttpResponse.json(clients)),
    http.get(`${API}/portal/office`, () => HttpResponse.json({ name: 'Horizonte', logoUrl })),
    http.get(`${API}/portal/home`, () => HttpResponse.json({ todo: [
      { kind: 'guide', link: '/portal/documents/p1' }, { kind: 'document', link: '/portal/send?task=t1' }, { kind: 'approval', link: '/portal/send?task=t1' },
      { kind: 'document', link: '/portal/board/b1?task=t2' },
    ], newDocuments: [] })),
    http.get(`${API}/portal/conversations`, () => HttpResponse.json({ items: [{ unread: 3 }, { unread: 0 }, { unread: 1 }], hasMore: false })),
    http.get(`${API}/notifications/unread-count`, () => HttpResponse.json({ count: 0 })),
  )
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/portal/x']}>
        <Routes><Route path="/portal" element={<PortalLayout />}><Route path="x" element={<Page />} /></Route></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}
beforeEach(() => localStorage.clear())

describe('moldura do portal', () => {
  it('the menu reaches every area, with what waits in each', async () => {
    show()
    const menu = await screen.findByRole('navigation', { name: 'Menu' })
    await waitFor(() => expect(within(menu).getByRole('link', { name: 'Enviar, 2 pendentes' })).toBeInTheDocument())
    // What a process waits for is answered inside it
    expect(within(menu).getByRole('link', { name: 'Processos, 1 pendente' })).toBeInTheDocument()
    expect(within(menu).getByRole('link', { name: 'Conversas, 2 não lidas' })).toBeInTheDocument()
    expect(within(menu).getAllByRole('link').map((l) => l.getAttribute('href'))).toEqual([
      '/portal/home', '/portal/documents', '/portal/send', '/portal/conversations', '/portal/board', '/portal/requests',
    ])
    expect(screen.getByRole('link', { name: 'Ana Ribeiro' })).toHaveAttribute('href', '/portal/profile')
    expect(screen.getByRole('button', { name: 'Sair' })).toBeInTheDocument()
    expect(screen.getAllByText('Horizonte').length).toBeGreaterThan(0)
  })

  it('the phone bar has five places, the last one with everything else', async () => {
    show()
    const bar = await screen.findByRole('navigation', { name: 'Principal' })
    expect(within(bar).getAllByRole('link').map((l) => l.getAttribute('href'))).toEqual([
      '/portal/home', '/portal/documents', '/portal/send', '/portal/conversations', '/portal/more',
    ])
    expect(await within(bar).findByRole('link', { name: 'Mais, 1 pendente' })).toBeInTheDocument()
  })

  it('switches company and remembers it on this device', async () => {
    show()
    await screen.findByText('empresa c1')
    await userEvent.selectOptions(screen.getAllByRole('combobox', { name: 'Empresa' })[0], 'c2')
    expect(await screen.findByText('empresa c2')).toBeInTheDocument()
    expect(localStorage.getItem('portal-client-id')).toBe('c2')
  })

  it('one company only: its name, without a selector', async () => {
    show([{ id: 'c1', name: 'Padaria' }])
    await screen.findByText('empresa c1')
    expect(screen.queryByRole('combobox', { name: 'Empresa' })).toBeNull()
    expect(screen.getAllByText('Padaria').length).toBeGreaterThan(0)
  })

  it('shows the office logo, and its name again if the image does not open', async () => {
    show(undefined, 'https://f/logo.png')
    const logos = await screen.findAllByRole('img', { name: 'Horizonte' })
    expect(logos[0]).toHaveAttribute('src', 'https://f/logo.png')
    logos.forEach((l) => fireEvent.error(l))
    expect(screen.queryByRole('img', { name: 'Horizonte' })).toBeNull()
    expect(screen.getAllByText('Horizonte').length).toBeGreaterThan(0)
  })

  it('the portal theme leaves with the portal', async () => {
    const { unmount } = show()
    await screen.findByText('empresa c1')
    expect(document.documentElement.dataset.area).toBe('portal')
    unmount()
    expect(document.documentElement.dataset.area).toBeUndefined()
  })
})
