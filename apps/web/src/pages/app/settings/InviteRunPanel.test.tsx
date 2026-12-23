import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { server } from '@/test/server'
import type { InviteRunView } from '@/types'
import { InviteRunPanel } from './InviteRunPanel'

const API = 'http://localhost:3000'
const confirmMock = vi.fn()
vi.mock('@/components/ui/app-dialogs', () => ({ askConfirm: (o: unknown) => confirmMock(o) }))
const toastError = vi.fn()
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: (m: string) => toastError(m) } }))

const base: InviteRunView = {
  id: 'r1', status: 'RUNNING', total: 2010, sent: 620, failed: 4, skipped: 10, pending: 1376,
  waitingNextWindow: null, heldUntil: null, estimatedEnd: '2027-01-07T16:00:00-03:00', subscriptionStopped: false, failures: [],
}
let calls: string[] = []
beforeEach(() => {
  calls = []
  toastError.mockReset()
  confirmMock.mockReset().mockResolvedValue(true)
  server.use(http.post(`${API}/client-users/invites/runs/r1/:action`, ({ params }) => { calls.push(String(params.action)); return HttpResponse.json(base) }))
})
const show = (run: Partial<InviteRunView> = {}) =>
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><InviteRunPanel run={{ ...base, ...run }} /></MemoryRouter></QueryClientProvider>)

describe('InviteRunPanel', () => {
  it('shows how far it is (who no longer needed it out of the count) and when it ends', () => {
    show()
    expect(screen.getByRole('region', { name: 'Enviando convites' })).toHaveTextContent('620 de 2.000 enviados, 4 não entregues, termina por volta de qui, 07/01')
    expect(screen.getByRole('progressbar', { name: 'Convites enviados' })).toHaveAttribute('aria-valuemax', '2000')
    expect(screen.getByText('Você pode sair desta tela: o envio continua sozinho.')).toBeInTheDocument()
  })

  it('outside the window says when the next ones go', () => {
    show({ waitingNextWindow: '2027-01-07T09:00:00-03:00' })
    expect(screen.getByText('Próximos convites saem qui, 07/01 às 9h.')).toBeInTheDocument()
  })

  it('after failures in a row says when it tries again', () => {
    show({ heldUntil: '2027-01-07T14:30:00-03:00' })
    expect(screen.getByText(/Os últimos convites falharam. Nova tentativa qui, 07\/01 às 14h30\./)).toBeInTheDocument()
  })

  it('a suspended subscription explains why nothing goes', () => {
    show({ subscriptionStopped: true, estimatedEnd: null })
    expect(screen.getByRole('region', { name: 'Envio de convites parado' })).toHaveTextContent('A assinatura está suspensa.')
  })

  it('pauses, and a paused run continues', async () => {
    const { unmount } = show()
    await userEvent.click(screen.getByRole('button', { name: 'Pausar' }))
    await waitFor(() => expect(calls).toEqual(['pause']))
    unmount()
    show({ status: 'PAUSED', estimatedEnd: null })
    expect(screen.getByText('Faltam 1.376 contatos. Ninguém recebe até você continuar o envio.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Pausar' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Continuar' }))
    await waitFor(() => expect(calls).toEqual(['pause', 'resume']))
  })

  it('cancelling asks first; refusing keeps the run', async () => {
    confirmMock.mockResolvedValueOnce(false)
    show()
    await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(confirmMock).toHaveBeenCalledWith(expect.objectContaining({ title: 'Cancelar o envio de convites?', danger: true, description: expect.stringContaining('1.376 contatos') }))
    expect(calls).toEqual([])
    await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    await waitFor(() => expect(calls).toEqual(['cancel']))
  })

  it('a run that changed meanwhile shows the reason', async () => {
    server.use(http.post(`${API}/client-users/invites/runs/r1/pause`, () => HttpResponse.json({ message: 'Este envio não está em andamento.' }, { status: 409 })))
    show()
    await userEvent.click(screen.getByRole('button', { name: 'Pausar' }))
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('Este envio não está em andamento.'))
  })

  it('finished: totals and who was not reached, each leading to the registration', () => {
    show({ status: 'DONE', total: 5, sent: 2, failed: 3, skipped: 0, pending: 0, estimatedEnd: null, failures: [{ id: 'c9', name: 'Bruno Sá', email: 'bruno@x.com' }] })
    const panel = screen.getByRole('region', { name: 'Envio de convites concluído' })
    expect(panel).toHaveTextContent('2 enviados, 3 não entregues')
    expect(within(panel).getByRole('link', { name: 'Bruno Sá' })).toHaveAttribute('href', '/app/settings/client-users/c9/edit')
    expect(panel).toHaveTextContent('e mais 2')
    expect(within(panel).queryByRole('button')).not.toBeInTheDocument()
  })
})
