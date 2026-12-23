import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { server } from '@/test/server'
import SetPassword from './SetPassword'

const API = 'http://localhost:3000'
let sent: unknown[] = []

beforeEach(() => {
  sent = []
  server.use(
    http.post(`${API}/auth/password/token/inspect`, async ({ request }) =>
      ((await request.json()) as { token: string }).token === 'ok'
        ? HttpResponse.json({ kind: 'INVITE', firstName: 'Ana' })
        : HttpResponse.json({ message: 'Este link não vale mais: ele expirou, já foi usado ou foi trocado por um mais novo. Peça um novo link.' }, { status: 410 })),
    http.post(`${API}/auth/password/token`, async ({ request }) => {
      sent.push(await request.json())
      return HttpResponse.json({ accessToken: 'a', refreshToken: 'r', user: { id: 'u1', name: 'Ana', role: 'CLIENT', organizationId: 'o1', orgName: 'G2A' } })
    }),
  )
})
afterEach(() => localStorage.clear())

function renderAt(token: string) {
  render(
    <MemoryRouter initialEntries={[`/senha?token=${token}`]}>
      <Routes>
        <Route path="/senha" element={<SetPassword />} />
        <Route path="/portal/home" element={<p>início do portal</p>} />
        <Route path="/esqueci-senha" element={<p>pedir novo link</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('Criar senha pelo link', () => {
  it('greets the person by name and says what the password is for', async () => {
    renderAt('ok')
    expect(await screen.findByRole('heading', { name: 'Olá, Ana! Crie sua senha' })).toBeInTheDocument()
  })

  it('without a usable name (the API sends it empty) the greeting has no blank', async () => {
    server.use(http.post(`${API}/auth/password/token/inspect`, () => HttpResponse.json({ kind: 'INVITE', firstName: '' })))
    renderAt('ok')
    expect(await screen.findByRole('heading', { name: 'Olá! Crie sua senha' })).toBeInTheDocument()
  })

  it('shows what is typed on request, and each rule lights up as it is met', async () => {
    renderAt('ok')
    const field = await screen.findByLabelText('Nova senha')
    expect(field).toHaveAttribute('type', 'password')
    await userEvent.click(screen.getByRole('button', { name: 'Mostrar senha' }))
    expect(field).toHaveAttribute('type', 'text')
    expect(screen.getByRole('button', { name: 'Ocultar senha' })).toHaveAttribute('aria-pressed', 'true')

    await userEvent.type(field, 'abc12')
    const rules = screen.getByRole('list', { name: 'O que a senha precisa ter' })
    expect(rules).toHaveTextContent('5/8')
    expect(screen.getByText(/Pelo menos 8 caracteres/).closest('li')).toHaveAttribute('data-met', 'false')
    expect(screen.getByText(/Uma letra/).closest('li')).toHaveAttribute('data-met', 'true')
    expect(screen.getByText(/Um caractere especial/).closest('li')).toHaveAttribute('data-met', 'false')
    await userEvent.type(field, '!xyz')
    expect(screen.getByText(/Pelo menos 8 caracteres/).closest('li')).toHaveAttribute('data-met', 'true')
    expect(screen.getByText(/Um caractere especial/).closest('li')).toHaveAttribute('data-met', 'true')
  })

  it('password saved but the access changed meanwhile (401): says so and leads to the login', async () => {
    server.use(http.post(`${API}/auth/password/token`, () => HttpResponse.json({ message: 'Seu acesso mudou agora há pouco. Entre de novo.' }, { status: 401 })))
    renderAt('ok')
    await userEvent.type(await screen.findByLabelText('Nova senha'), 'Portal@2026')
    await userEvent.type(screen.getByLabelText('Repita a senha'), 'Portal@2026')
    await userEvent.click(screen.getByRole('button', { name: 'Criar senha e entrar' }))
    expect(await screen.findByRole('heading', { name: 'Sua senha foi salva' })).toHaveFocus()
    expect(screen.queryByLabelText('Nova senha')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Ir para o login' })).toHaveAttribute('href', '/login')
  })

  it('does not send until the rules are met and both fields match; then signs in', async () => {
    renderAt('ok')
    await userEvent.type(await screen.findByLabelText('Nova senha'), 'fraca')
    await userEvent.type(screen.getByLabelText('Repita a senha'), 'fraca')
    await userEvent.click(screen.getByRole('button', { name: 'Criar senha e entrar' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('A senha ainda não cumpre todas as regras')
    expect(sent).toHaveLength(0)

    await userEvent.clear(screen.getByLabelText('Nova senha'))
    await userEvent.type(screen.getByLabelText('Nova senha'), 'Portal@2026')
    await userEvent.clear(screen.getByLabelText('Repita a senha'))
    await userEvent.type(screen.getByLabelText('Repita a senha'), 'Portal@2025')
    expect(screen.getByText('As senhas ainda não são iguais')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Criar senha e entrar' }))
    expect(sent).toHaveLength(0)

    await userEvent.clear(screen.getByLabelText('Repita a senha'))
    await userEvent.type(screen.getByLabelText('Repita a senha'), 'Portal@2026')
    expect(screen.getByText('As senhas são iguais')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Criar senha e entrar' }))
    expect(await screen.findByText('início do portal')).toBeInTheDocument()
    expect(sent).toEqual([{ token: 'ok', password: 'Portal@2026' }])
    expect(localStorage.getItem('accessToken')).toBe('a')
  })

  it('a link that no longer works says why and how to get a new one', async () => {
    renderAt('velho')
    expect(await screen.findByRole('heading', { name: 'Este link não vale mais' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('link', { name: 'Já tenho senha e esqueci' }))
    await waitFor(() => expect(screen.getByText('pedir novo link')).toBeInTheDocument())
  })

  it('an expired invite asks for a new link with one click, and shows the answer', async () => {
    const asked: unknown[] = []
    server.use(http.post(`${API}/auth/password/token/renew`, async ({ request }) => {
      asked.push(await request.json())
      return HttpResponse.json({ message: 'Se este convite ainda puder ser renovado, enviamos um novo link para o seu e-mail.' }, { status: 202 })
    }))
    renderAt('velho')
    await userEvent.click(await screen.findByRole('button', { name: 'Receber um novo link do convite' }))
    expect(await screen.findByText(/enviamos um novo link para o seu e-mail/)).toBeInTheDocument()
    expect(asked).toEqual([{ token: 'velho' }])
    expect(screen.queryByRole('button', { name: 'Receber um novo link do convite' })).not.toBeInTheDocument()
  })

  it('too many requests keeps the button and says to wait', async () => {
    server.use(http.post(`${API}/auth/password/token/renew`, () => HttpResponse.json({ message: 'Rate limit' }, { status: 429 })))
    renderAt('velho')
    await userEvent.click(await screen.findByRole('button', { name: 'Receber um novo link do convite' }))
    expect(await screen.findByText(/Aguarde alguns minutos/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Receber um novo link do convite' })).toBeEnabled()
    expect(screen.getByRole('heading', { name: 'Este link não vale mais' })).not.toHaveFocus()
  })

  it('the page opened without a token only offers the e-mail form', async () => {
    renderAt('')
    expect(await screen.findByRole('link', { name: 'Pedir um novo link' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Receber um novo link do convite' })).not.toBeInTheDocument()
  })
})
