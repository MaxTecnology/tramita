import { render, screen } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { afterEach, expect, it } from 'vitest'
import { server } from '@/test/server'
import { formatHours, formatMinutes, resetLinkValidityCache, useLinkValidity } from './link-validity'

const API = 'http://localhost:3000'
afterEach(() => resetLinkValidityCache())

function Probe() {
  const v = useLinkValidity()
  return <p>{`convite ${v.invite} / redefinição ${v.reset}`}</p>
}

it('writes hours and minutes the way people say them', () => {
  expect(formatHours(48)).toBe('48 horas')
  expect(formatHours(1)).toBe('1 hora')
  expect(formatMinutes(60)).toBe('60 minutos')
  expect(formatMinutes(1)).toBe('1 minuto')
})

it('shows what the API says, starting from the defaults', async () => {
  server.use(http.get(`${API}/auth/password/link-validity`, () => HttpResponse.json({ inviteHours: 72, resetMinutes: 30 })))
  render(<Probe />)
  expect(screen.getByText('convite 48 horas / redefinição 60 minutos')).toBeInTheDocument()
  expect(await screen.findByText('convite 72 horas / redefinição 30 minutos')).toBeInTheDocument()
})

it('keeps the defaults when the API cannot answer', async () => {
  server.use(http.get(`${API}/auth/password/link-validity`, () => HttpResponse.json({ message: 'erro' }, { status: 500 })))
  render(<Probe />)
  await new Promise((r) => setTimeout(r, 50))
  expect(screen.getByText('convite 48 horas / redefinição 60 minutos')).toBeInTheDocument()
})
