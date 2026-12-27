import { render, screen } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { expect, it, vi } from 'vitest'
import { server } from '@/test/server'
import { processStage } from '@/components/portal/data'
import PortalBoards from './Boards'

vi.mock('./Layout', () => ({ usePortalClient: () => ({ clientId: 'c2', clients: [{ id: 'c1', name: 'Padaria' }, { id: 'c2', name: 'Café' }] }) }))

const process = (id: string, title: string, status: string, dueDate: string | null) => ({
  id, title, dueDate, columns: [
    { id: `${id}-a`, title: 'Documentos', position: 0, tasks: status === 'DONE' ? [] : [{ id: 't', status, columnId: `${id}-a` }] },
    { id: `${id}-b`, title: 'Concluído', position: 1, tasks: status === 'DONE' ? [{ id: 't', status, columnId: `${id}-b` }] : [] },
  ],
})

it('asks only for the chosen company; a finished process is never late', async () => {
  const asked: (string | null)[] = []
  server.use(http.get('http://localhost:3000/boards', ({ request }) => {
    asked.push(new URL(request.url).searchParams.get('clientId'))
    return HttpResponse.json([process('b1', 'Alvará', 'OPEN', '2020-01-20T00:00:00.000Z'), process('b2', 'Marca', 'DONE', '2020-01-10T00:00:00.000Z')])
  }))
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><PortalBoards /></MemoryRouter></QueryClientProvider>)
  expect(await screen.findByRole('link', { name: /Alvará.*Venceu em 20\/01\/2020/ })).toHaveAttribute('href', '/portal/board/b1')
  expect(screen.getByRole('link', { name: /Marca.*Prazo 10\/01\/2020.*100%/ })).toBeInTheDocument()
  expect(asked).toEqual(['c2'])
})

it('a process with nothing the client can see yet is at its first stage, never at the last', () => {
  const columns = [{ id: 'a', title: 'Pendente', position: 0, tasks: [] }, { id: 'b', title: 'Concluído', position: 1, tasks: [] }]
  expect(processStage({ columns })).toBe('Pendente')
  expect(processStage({ columns: [columns[0], { ...columns[1], tasks: [{ id: 't', status: 'DONE', columnId: 'b' }] }] })).toBe('Concluído')
})
