import type { ReactNode } from 'react'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { server } from '@/test/server'
import { AppDialogs } from '@/components/ui/app-dialogs'
import { TaskDrawer } from './TaskDrawer'
import type { Task } from '@/types'

const API = (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:3000'
const now = new Date().toISOString()
const base: Task = {
  id: 't1', title: 'DAS 12/2026', description: null, priority: 'MEDIUM', status: 'OPEN', position: 0, columnId: 'c1',
  tags: [], creatorId: 'u0', assigneeId: 'caio', dueDate: null, createdAt: now, updatedAt: now,
  sourceRequestId: null, departmentId: 'fiscal', competence: null, targetDate: null, recurringTemplateId: null, visibleToClient: true,
  viewerCanEdit: true,
}
const disregarded: Task = { ...base, status: 'DISREGARDED' }

let actions = { canDelete: false, canReconsider: false }
let sent: { method: string; url: string; body: unknown }[] = []

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}<AppDialogs /></QueryClientProvider>
}

function me(role: string) {
  server.use(http.get(`${API}/users/me`, () => HttpResponse.json({ id: 'caio', role, departments: [{ id: 'fiscal', name: 'Fiscal' }], seesDepartmentWork: true })))
}

beforeEach(() => {
  actions = { canDelete: false, canReconsider: false }
  sent = []
  server.use(
    http.get(`${API}/tasks/t1/actions`, () => HttpResponse.json(actions)),
    http.get(`${API}/tasks/t1/history`, () => HttpResponse.json([])),
    http.get(`${API}/tasks/t1/attachments`, () => HttpResponse.json([])),
    http.get(`${API}/tasks/t1/comments`, () => HttpResponse.json([])),
    http.post(`${API}/tasks/t1/reconsider`, async ({ request }) => {
      sent.push({ method: 'POST', url: '/tasks/t1/reconsider', body: await request.json() })
      return HttpResponse.json({ ...base, status: 'OPEN' })
    }),
    http.delete(`${API}/tasks/t1`, () => {
      sent.push({ method: 'DELETE', url: '/tasks/t1', body: null })
      return new HttpResponse(null, { status: 204 })
    }),
    http.patch(`${API}/tasks/t1`, async ({ request }) => {
      sent.push({ method: 'PATCH', url: '/tasks/t1', body: await request.json() })
      return HttpResponse.json(base)
    }),
  )
})

describe('detalhe da tarefa — desconsiderar, reconsiderar e excluir', () => {
  it('the status select of a DISREGARDED task is locked for non-admin', async () => {
    me('ORG_MEMBER')
    render(<TaskDrawer task={disregarded} currentUserId="caio" role="ORG_MEMBER" onClose={() => {}} />, { wrapper })
    const fields = await screen.findByRole('list', { name: 'Dados da tarefa' })
    expect(within(fields).queryByRole('combobox', { name: 'Status' })).not.toBeInTheDocument()
    expect(within(fields).getByText('Só o administrador reconsidera')).toBeInTheDocument()
  })

  it('choosing "Desconsiderado" in the status select asks the reason and sends it', async () => {
    me('ORG_MEMBER')
    render(<TaskDrawer task={base} currentUserId="caio" role="ORG_MEMBER" onClose={() => {}} />, { wrapper })
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: 'Status' }), 'DISREGARDED')
    await userEvent.type(await screen.findByLabelText('Motivo'), 'gerada em duplicidade')
    await userEvent.click(screen.getByRole('button', { name: 'Desconsiderar' }))
    await waitFor(() => expect(sent).toEqual([{ method: 'PATCH', url: '/tasks/t1', body: { status: 'DISREGARDED', reason: 'gerada em duplicidade' } }]))
  })

  it('the admin sees "Reconsiderar" and it sends the reason to POST /tasks/:id/reconsider', async () => {
    me('ORG_ADMIN')
    actions = { canDelete: false, canReconsider: true }
    render(<TaskDrawer task={disregarded} currentUserId="caio" role="ORG_ADMIN" onClose={() => {}} />, { wrapper })
    await userEvent.click(await screen.findByRole('button', { name: 'Reconsiderar' }))
    const dialog = await screen.findByRole('dialog', { name: 'Reconsiderar tarefa' })
    await userEvent.type(within(dialog).getByLabelText('Motivo'), 'cliente voltou atrás')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Reconsiderar' }))
    await waitFor(() => expect(sent).toEqual([{ method: 'POST', url: '/tasks/t1/reconsider', body: { reason: 'cliente voltou atrás' } }]))
  })

  it('without canReconsider there is no "Reconsiderar"', async () => {
    me('ORG_MEMBER')
    render(<TaskDrawer task={disregarded} currentUserId="caio" role="ORG_MEMBER" onClose={() => {}} />, { wrapper })
    await screen.findByRole('list', { name: 'Dados da tarefa' })
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Reconsiderar' })).not.toBeInTheDocument())
  })

  it('"Excluir tarefa" appears only when GET /tasks/:id/actions says canDelete', async () => {
    me('ORG_ADMIN')
    const onClose = vi.fn()
    const { unmount } = render(<TaskDrawer task={base} currentUserId="caio" role="ORG_ADMIN" onClose={onClose} />, { wrapper })
    await screen.findByRole('list', { name: 'Dados da tarefa' })
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Excluir tarefa' })).not.toBeInTheDocument())
    unmount()

    actions = { canDelete: true, canReconsider: false }
    render(<TaskDrawer task={base} currentUserId="caio" role="ORG_ADMIN" onClose={onClose} />, { wrapper })
    await userEvent.click(await screen.findByRole('button', { name: 'Excluir tarefa' }))
    const dialog = await screen.findByRole('dialog', { name: 'Excluir a tarefa?' })
    expect(within(dialog).getByText('A tarefa ainda não tem histórico e será excluída. Isso fica registrado.')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Excluir' }))
    await waitFor(() => expect(sent).toEqual([{ method: 'DELETE', url: '/tasks/t1', body: null }]))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it('history shows "motivo: …" for entries with reason', async () => {
    me('ORG_ADMIN')
    server.use(http.get(`${API}/tasks/t1/history`, () => HttpResponse.json([
      { id: 'h1', taskId: 't1', action: 'status_changed', fromValue: 'OPEN', toValue: 'DISREGARDED', reason: 'gerada em duplicidade', actorType: 'user', actorId: 'x', actorName: 'Caio', createdAt: now },
      { id: 'h2', taskId: 't1', action: 'status_changed', fromValue: 'DISREGARDED', toValue: 'OPEN', reason: 'cliente voltou atrás', actorType: 'user', actorId: 'y', actorName: 'Ana', createdAt: now },
      { id: 'h3', taskId: 't1', action: 'status_changed', fromValue: 'OPEN', toValue: 'STARTED', reason: null, actorType: 'user', actorId: 'y', actorName: 'Ana', createdAt: now },
    ])))
    render(<TaskDrawer task={base} currentUserId="caio" role="ORG_ADMIN" onClose={() => {}} />, { wrapper })
    await userEvent.click(await screen.findByRole('tab', { name: /Histórico/ }))
    expect(await screen.findByText(/motivo: gerada em duplicidade/)).toBeInTheDocument()
    expect(screen.getByText(/motivo: cliente voltou atrás/)).toBeInTheDocument()
    expect(screen.getAllByText(/motivo:/)).toHaveLength(2)
  })
})
