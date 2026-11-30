import { render, screen } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { afterEach, expect, it } from 'vitest'
import RootRedirect from './RootRedirect'

afterEach(() => localStorage.clear())

function renderAt() {
  render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<RootRedirect />} />
        <Route path="/login" element={<p>tela de login</p>} />
        <Route path="/app/dashboard" element={<p>painel do escritório</p>} />
        <Route path="/portal/home" element={<p>início do portal</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

it('the app address without a path: login without a session', () => {
  renderAt()
  expect(screen.getByText('tela de login')).toBeInTheDocument()
})

it('…and the start of the profile with one (never "page not found")', () => {
  localStorage.setItem('accessToken', 'x')
  localStorage.setItem('user', JSON.stringify({ id: 'u1', name: 'Ana', role: 'ORG_ADMIN', organizationId: 'o1' }))
  renderAt()
  expect(screen.getByText('painel do escritório')).toBeInTheDocument()
})
