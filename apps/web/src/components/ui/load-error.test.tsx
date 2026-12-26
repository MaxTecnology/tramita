import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { LoadError, LoadNotice, isNotFound, type LoadableQuery } from './load-error'
import { ListTable } from './list-table'

const failed = (status?: number): LoadableQuery & { refetch: ReturnType<typeof vi.fn> } => ({
  isPending: false, isLoadingError: true, error: status ? { response: { status } } : new Error('network'), refetch: vi.fn(),
})
const fine: LoadableQuery = { isPending: false, isLoadingError: false, error: null, refetch: vi.fn() }

describe('LoadError', () => {
  it('says what did not load and tries again', async () => {
    const query = failed()
    render(<LoadError what="as guias" query={query} />)
    expect(screen.getByRole('alert')).toHaveTextContent('Não foi possível carregar as guias.')
    await userEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }))
    expect(query.refetch).toHaveBeenCalledTimes(1)
  })
})

describe('LoadNotice', () => {
  it('names only what failed and retries only that', async () => {
    const clients = failed(500)
    const departments = failed()
    const users = { ...fine, refetch: vi.fn() }
    render(<LoadNotice queries={[['os clientes', clients], ['a equipe', users], ['os departamentos', departments]]} />)
    expect(screen.getByRole('alert')).toHaveTextContent('Não foi possível carregar os clientes e os departamentos.')
    await userEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }))
    expect(clients.refetch).toHaveBeenCalledTimes(1)
    expect(departments.refetch).toHaveBeenCalledTimes(1)
    expect(users.refetch).not.toHaveBeenCalled()
  })

  it('shows nothing when all loaded, nor for what the role may not see', () => {
    const { container } = render(<LoadNotice queries={[['os clientes', fine], ['a equipe', failed(403)]]} />)
    expect(container).toBeEmptyDOMElement()
  })
})

it('tells a missing record from a failure', () => {
  expect(isNotFound({ response: { status: 404 } })).toBe(true)
  expect(isNotFound({ response: { status: 500 } })).toBe(false)
  expect(isNotFound(new Error('network'))).toBe(false)
})

describe('ListTable', () => {
  const table = (query: LoadableQuery) => (
    <ListTable label="Guias" what="as guias" query={query} columns={[{ header: 'Nome', width: '1fr', cell: (r: { id: string }) => r.id }]}
      rows={[]} rowKey={(r) => r.id} empty="Nenhuma guia" />
  )
  it('shows the failure instead of the empty text', () => {
    const { rerender } = render(table(failed()))
    expect(screen.getByRole('alert')).toHaveTextContent('Não foi possível carregar as guias.')
    expect(screen.queryByText('Nenhuma guia')).toBeNull()
    rerender(table(fine))
    expect(screen.getByText('Nenhuma guia')).toBeInTheDocument()
  })
})
