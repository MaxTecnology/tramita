import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import { server } from '@/test/server'
import Login from './Login'

const API = (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:3000'
const session = (id: string, orgName: string) => ({
  accessToken: 'a', refreshToken: 'r', user: { id, name: 'Ana', role: 'CLIENT', organizationId: 'o', orgName },
})
const choice = {
  choiceToken: 'code',
  accounts: [{ id: 'c1', role: 'CLIENT', orgName: 'Horizonte' }, { id: 'c2', role: 'CLIENT', orgName: 'Meridiano' }],
}

beforeEach(() => localStorage.clear())

function open() {
  render(
    <MemoryRouter initialEntries={['/login']}>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="*" element={<p>dentro do sistema</p>} />
      </Routes>
    </MemoryRouter>,
  )
}
async function signIn() {
  await userEvent.type(screen.getByLabelText('E-mail'), 'ana@exemplo.com.br')
  await userEvent.type(screen.getByLabelText('Senha'), 'Mesma@1234')
  await userEvent.click(screen.getByRole('button', { name: 'Entrar' }))
}

it('offers a way out to whoever forgot the password', () => {
  open()
  expect(screen.getByRole('link', { name: 'Esqueci minha senha' })).toHaveAttribute('href', '/esqueci-senha')
})

it('one access only: straight in', async () => {
  server.use(http.post(`${API}/auth/login`, () => HttpResponse.json(session('c1', 'Horizonte'))))
  open()
  await signIn()
  expect(await screen.findByText('dentro do sistema')).toBeInTheDocument()
  expect(JSON.parse(localStorage.getItem('user')!).id).toBe('c1')
})

describe('mais de uma contabilidade', () => {
  it('asks which one and enters the chosen', async () => {
    const sent: unknown[] = []
    server.use(
      http.post(`${API}/auth/login`, async ({ request }) => { sent.push(await request.json()); return HttpResponse.json(choice) }),
      http.post(`${API}/auth/login/office`, async ({ request }) => { sent.push(await request.json()); return HttpResponse.json(session('c2', 'Meridiano')) }),
    )
    open()
    await signIn()
    expect(await screen.findByRole('heading', { name: 'Escolha a contabilidade' })).toHaveFocus()
    expect(localStorage.getItem('accessToken')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: /Meridiano/ }))
    expect(await screen.findByText('dentro do sistema')).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem('user')!).id).toBe('c2')
    expect(sent).toEqual([
      { email: 'ana@exemplo.com.br', password: 'Mesma@1234', chooseOffice: true },
      { choiceToken: 'code', accountId: 'c2' },
    ])
  })

  it('tells apart the staff access from the client one', async () => {
    server.use(http.post(`${API}/auth/login`, () => HttpResponse.json({ ...choice, accounts: [{ id: 'u', role: 'ORG_ADMIN', orgName: 'Horizonte' }, choice.accounts[1]] })))
    open()
    await signIn()
    expect(await screen.findByRole('button', { name: /Horizonte.*Equipe do escritório/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Meridiano.*Portal do cliente/ })).toBeInTheDocument()
  })

  it('an expired choice goes back to the form, saying why', async () => {
    server.use(
      http.post(`${API}/auth/login`, () => HttpResponse.json(choice)),
      http.post(`${API}/auth/login/office`, () => HttpResponse.json({ message: 'A escolha expirou. Entre de novo com seu e-mail e senha.' }, { status: 401 })),
    )
    open()
    await signIn()
    await userEvent.click(await screen.findByRole('button', { name: /Horizonte/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('A escolha expirou')
    expect(screen.getByLabelText('E-mail')).toHaveValue('ana@exemplo.com.br')
    expect(screen.getByLabelText('Senha')).toHaveValue('')
    expect(screen.getByLabelText('Senha')).toHaveFocus()
  })

  it('without connection, the list stays to try again', async () => {
    server.use(
      http.post(`${API}/auth/login`, () => HttpResponse.json(choice)),
      http.post(`${API}/auth/login/office`, () => HttpResponse.error()),
    )
    open()
    await signIn()
    await userEvent.click(await screen.findByRole('button', { name: /Horizonte/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível entrar. Tente de novo.')
    expect(screen.getByRole('button', { name: /Meridiano/ })).toBeEnabled()
    expect(screen.getByRole('button', { name: /Horizonte/ })).toHaveFocus()
  })

  it('too many tries: says to wait', async () => {
    server.use(
      http.post(`${API}/auth/login`, () => HttpResponse.json(choice)),
      http.post(`${API}/auth/login/office`, () => HttpResponse.json({ message: 'Muitas tentativas seguidas. Espere um minuto e tente de novo.' }, { status: 429 })),
    )
    open()
    await signIn()
    await userEvent.click(await screen.findByRole('button', { name: /Horizonte/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Espere um minuto')
  })

  it('"Usar outro e-mail" goes back to the form', async () => {
    server.use(http.post(`${API}/auth/login`, () => HttpResponse.json(choice)))
    open()
    await signIn()
    await userEvent.click(await screen.findByRole('button', { name: 'Usar outro e-mail' }))
    expect(screen.getByLabelText('Senha')).toHaveValue('')
  })
})
