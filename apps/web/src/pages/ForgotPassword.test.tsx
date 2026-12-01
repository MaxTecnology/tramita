import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { MemoryRouter } from 'react-router-dom'
import { expect, it } from 'vitest'
import { server } from '@/test/server'
import ForgotPassword from './ForgotPassword'

const API = 'http://localhost:3000'

it('asks the e-mail and then says what happens next, without telling whether it exists', async () => {
  const sent: unknown[] = []
  server.use(http.post(`${API}/auth/password/forgot`, async ({ request }) => {
    sent.push(await request.json())
    return HttpResponse.json({ message: 'ok' }, { status: 202 })
  }))
  render(<MemoryRouter><ForgotPassword /></MemoryRouter>)
  await userEvent.type(screen.getByLabelText('E-mail'), 'ana@exemplo.com')
  await userEvent.click(screen.getByRole('button', { name: 'Enviar link' }))
  expect(await screen.findByRole('heading', { name: 'Confira seu e-mail' })).toBeInTheDocument()
  expect(screen.getByText(/ana@exemplo.com/)).toBeInTheDocument()
  expect(screen.getByText(/60 minutos/)).toBeInTheDocument()
  expect(sent).toEqual([{ email: 'ana@exemplo.com' }])
  expect(screen.getByRole('link', { name: 'Voltar para o login' })).toHaveAttribute('href', '/login')
})
