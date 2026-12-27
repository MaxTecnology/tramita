import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { expect, it, vi } from 'vitest'
import { server } from '@/test/server'
import OfficeLogo from './OfficeLogo'

const API = 'http://localhost:3000'
vi.mock('@/components/ui/app-dialogs', () => ({ askConfirm: () => Promise.resolve(true) }))

function show(logoUrl: string | null) {
  const calls: string[] = []
  let current = logoUrl
  server.use(
    http.get(`${API}/org/logo`, () => HttpResponse.json({ name: 'Horizonte', logoUrl: current })),
    http.post(`${API}/org/logo`, () => { calls.push('post'); current = 'https://f/novo.png'; return HttpResponse.json({ name: 'Horizonte', logoUrl: current }, { status: 201 }) }),
    http.delete(`${API}/org/logo`, () => { calls.push('delete'); current = null; return new HttpResponse(null, { status: 204 }) }),
  )
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><OfficeLogo /></MemoryRouter></QueryClientProvider>)
  return calls
}

it('without a logo shows the name the clients see, and sending one shows it', async () => {
  const calls = show(null)
  expect(await screen.findByText('Horizonte')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Remover logo' })).toBeNull()
  await userEvent.upload(screen.getByLabelText('Enviar logo'), new File(['x'], 'logo.png', { type: 'image/png' }))
  expect(await screen.findByRole('img', { name: 'Horizonte' })).toHaveAttribute('src', 'https://f/novo.png')
  expect(calls).toEqual(['post'])
})

it('a file over 1 MB is refused before being sent', async () => {
  const calls = show(null)
  await screen.findByText('Horizonte')
  await userEvent.upload(screen.getByLabelText('Enviar logo'), new File([new Uint8Array(1024 * 1024 + 1)], 'logo.png', { type: 'image/png' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('O logo pode ter até 1 MB.')
  expect(calls).toEqual([])
})

it('removing goes back to the name', async () => {
  const calls = show('https://f/logo.png')
  await userEvent.click(await screen.findByRole('button', { name: 'Remover logo' }))
  await waitFor(() => expect(screen.queryByRole('img', { name: 'Horizonte' })).toBeNull())
  expect(calls).toEqual(['delete'])
})
