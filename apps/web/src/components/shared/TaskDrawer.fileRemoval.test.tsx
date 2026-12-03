import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, expect, it, vi } from 'vitest'
import { server } from '@/test/server'
import { TaskDrawer } from './TaskDrawer'
import type { DrawerRole, Task } from '@/types'

const API = (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:3000'
vi.mock('@/components/ui/app-dialogs', () => ({ askConfirm: () => Promise.resolve(true), askText: () => Promise.resolve('x') }))
const toastError = vi.fn()
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: (m: string) => toastError(m), warning: vi.fn() } }))

const now = new Date().toISOString()
const task: Task = {
  id: 't1', title: 'ICMS', description: null, priority: 'MEDIUM', status: 'OPEN', position: 0, columnId: 'c1',
  tags: [], creatorId: 'u0', assigneeId: 'bruna', dueDate: null, createdAt: now, updatedAt: now,
  sourceRequestId: null, departmentId: 'fiscal', competence: null, targetDate: null, recurringTemplateId: null,
  visibleToClient: true, viewerCanEdit: true,
}
const requirement = {
  id: 'r1', taskId: 't1', name: 'XML DE ENTRADAS', status: 'UPLOADED', rejectionReason: null, position: 0,
  signedUrl: 'https://f/x.zip', clientCanChange: true,
  attachment: { id: 'a1', filename: 'xml-entradas.zip', mimeType: 'application/zip', size: 2048, reviewStatus: 'PENDING_REVIEW', createdAt: now },
}

let calls: { method: string; url: string; body?: unknown }[] = []
beforeEach(() => {
  calls = []
  toastError.mockReset()
  server.use(
    http.get(`${API}/users/me`, () => HttpResponse.json({ id: 'bruna', role: 'ORG_ADMIN', departments: [], seesDepartmentWork: true })),
    http.get(`${API}/tasks/t1/documents`, () => HttpResponse.json({ requirements: [requirement], deliverables: [] })),
    http.get(`${API}/portal/tasks/t1/documents`, () => HttpResponse.json({ requirements: [requirement], deliverables: [] })),
    http.get(`${API}/tasks/t1/history`, () => HttpResponse.json([
      { id: 'h1', action: 'document_removed', fromValue: 'XML DE ENTRADAS', toValue: 'errado.pdf', actorName: 'Financeiro ACME', createdAt: now },
    ])),
    http.patch(`${API}/tasks/t1/documents/requests/r1`, async ({ request }) => {
      calls.push({ method: 'PATCH', url: 'review', body: await request.json() })
      return HttpResponse.json({ message: 'O cliente trocou ou removeu o arquivo enquanto você conferia. Abra o arquivo atual.' }, { status: 409 })
    }),
    http.delete(`${API}/portal/tasks/t1/documents/requests/r1/file`, () => { calls.push({ method: 'DELETE', url: 'file' }); return HttpResponse.json({}) }),
  )
})

function open(role: DrawerRole) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TaskDrawer task={task} currentUserId="bruna" role={role} clientId="cl1" onClose={() => {}} />
    </QueryClientProvider>,
  )
}

it('the office approves the file it is looking at, and hears when the client changed it meanwhile', async () => {
  open('ORG_ADMIN')
  await userEvent.click(await screen.findByRole('tab', { name: 'Documentos' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Aprovar' }))
  await waitFor(() => expect(calls).toContainEqual({ method: 'PATCH', url: 'review', body: { decision: 'APPROVED', attachmentId: 'a1' } }))
  await waitFor(() => expect(toastError).toHaveBeenCalledWith('O cliente trocou ou removeu o arquivo enquanto você conferia. Abra o arquivo atual.'))
})

it('the history says the client removed a file', async () => {
  open('ORG_ADMIN')
  await userEvent.click(await screen.findByRole('tab', { name: 'Histórico' }))
  expect(await screen.findByText(/removeu o arquivo "errado.pdf" de "XML DE ENTRADAS"/)).toBeInTheDocument()
})

it('in a process task the client gets the same file card, with Remover', async () => {
  open('CLIENT')
  await userEvent.click(await screen.findByRole('tab', { name: 'Documentos' }))
  expect(await screen.findByText('xml-entradas.zip')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: /Remover o arquivo/ }))
  await waitFor(() => expect(calls).toContainEqual({ method: 'DELETE', url: 'file' }))
})

it('in the process task, a refused replacement shows why (not a generic error)', async () => {
  server.use(http.post(`${API}/portal/tasks/t1/documents/requests/r1/upload`, () =>
    HttpResponse.json({ message: 'O escritório já está conferindo. Para trocar o arquivo, fale na conversa.' }, { status: 409 })))
  open('CLIENT')
  await userEvent.click(await screen.findByRole('tab', { name: 'Documentos' }))
  await screen.findByText('xml-entradas.zip')
  const input = document.querySelector('input[type="file"]') as HTMLInputElement
  await userEvent.upload(input, new File(['x'], 'novo.pdf', { type: 'application/pdf' }))
  await waitFor(() => expect(toastError).toHaveBeenCalledWith('O escritório já está conferindo. Para trocar o arquivo, fale na conversa.'))
})

it('a disregarded task asks the client for nothing', async () => {
  server.use(http.get(`${API}/portal/tasks/t1/documents`, () => HttpResponse.json({ requirements: [{ ...requirement, status: 'PENDING', attachment: null, signedUrl: null }], deliverables: [] })))
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TaskDrawer task={{ ...task, status: 'DISREGARDED' }} currentUserId="cu1" role="CLIENT" clientId="cl1" onClose={() => {}} />
    </QueryClientProvider>,
  )
  await userEvent.click(await screen.findByRole('tab', { name: 'Documentos' }))
  expect(await screen.findByText('Não precisa mais enviar')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Enviar arquivo' })).not.toBeInTheDocument()
})
