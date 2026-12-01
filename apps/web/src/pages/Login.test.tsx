import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { expect, it } from 'vitest'
import Login from './Login'

it('offers a way out to whoever forgot the password', () => {
  render(<MemoryRouter><Login /></MemoryRouter>)
  expect(screen.getByRole('link', { name: 'Esqueci minha senha' })).toHaveAttribute('href', '/esqueci-senha')
})
