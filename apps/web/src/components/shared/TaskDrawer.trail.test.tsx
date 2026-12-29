import type { ReactNode } from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, expect, it } from 'vitest'
import { server } from '@/test/server'
import { TaskDrawer } from './TaskDrawer'
import type { Task } from '@/types'

const API = (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:3000'
const now = new Date().toISOString()
const task: Task = {
  id: 't1', title: 'Folha de pagamento', description: null, priority: 'MEDIUM', status: 'OPEN', position: 0, columnId: 'c1',
  tags: [], creatorId: 'u0', assigneeId: 'bruna', dueDate: null, createdAt: now, updatedAt: now,
  sourceRequestId: null, departmentId: 'pessoal', competence: null, targetDate: null, recurringTemplateId: null, visibleToClient: true,
  viewerCanEdit: true,
}
const h = (action: string, actorName: string, fromValue: string | null, toValue: string | null) =>
  ({ id: action + Math.random(), taskId: 't1', action, fromValue, toValue, actorType: 'user', actorId: 'x', actorName, createdAt: now })

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>
}

beforeEach(() => {
  server.use(
    http.get(`${API}/users/me`, () => HttpResponse.json({ id: 'bruna', role: 'ORG_MEMBER', departments: [{ id: 'pessoal', name: 'Pessoal' }], seesDepartmentWork: true })),
    http.get(`${API}/tasks/t1/history`, () => HttpResponse.json([
      h('document_uploaded', 'RH (ACME)', 'Ponto do mês', 'ponto.pdf'),
      h('document_rejected', 'Bruna', 'Ponto do mês — ponto.pdf', 'Falta a página 2'),
      h('document_not_applicable', 'RH (ACME)', null, 'Notas'),
      h('deliverable_delivered', 'Bruna', 'Holerites', 'holerites.pdf'),
      h('deliverable_delivered_robot', 'Bruna', 'Guia DAS', 'das.pdf'),
      h('deliverable_delivered_with_warnings', 'Bruna', 'Guia FGTS', 'fgts.pdf — Competência do documento: 09/2026 — a tarefa é de 08/2026'),
    ])),
    http.get(`${API}/tasks/t1/attachments`, () => HttpResponse.json([
      { id: 'a1', filename: 'ponto.pdf', mimeType: 'application/pdf', size: 1000, uploaderName: 'RH (ACME)', signedUrl: 'https://f/1', createdAt: now, deletedAt: null, deletedByName: null,
        purpose: { kind: 'REQUIREMENT', name: 'Ponto do mês', review: 'REJECTED', rejectionReason: 'Falta a página 2', reviewedByName: 'Bruna', reviewedAt: now, current: false } },
      { id: 'a2', filename: 'ponto-v2.pdf', mimeType: 'application/pdf', size: 1000, uploaderName: 'RH (ACME)', signedUrl: 'https://f/2', createdAt: now, deletedAt: null, deletedByName: null,
        purpose: { kind: 'REQUIREMENT', name: 'Ponto do mês', review: 'PENDING_REVIEW', rejectionReason: null, reviewedByName: null, reviewedAt: null, current: true } },
    ])),
  )
})

it('the history tells the document trail in plain words', async () => {
  render(<TaskDrawer task={task} currentUserId="bruna" role="ORG_MEMBER" onClose={() => {}} />, { wrapper })
  fireEvent.click(await screen.findByRole('tab', { name: /Histórico/ }))
  expect(await screen.findByText(/enviou "Ponto do mês" \(ponto\.pdf\)/)).toBeInTheDocument()
  expect(screen.getByText(/recusou "Ponto do mês — ponto\.pdf" — motivo: Falta a página 2/)).toBeInTheDocument()
  expect(screen.getByText(/marcou "Nada a enviar" em "Notas"/)).toBeInTheDocument()
  expect(screen.getByText(/entregou "Holerites" \(holerites\.pdf\)/)).toBeInTheDocument()
  expect(screen.getByText(/entregou "Guia DAS" \(das\.pdf\) — conferido pelo robô/)).toBeInTheDocument()
  expect(screen.getByText(/entregou "Guia FGTS" apesar do aviso do robô: fgts\.pdf — Competência do documento: 09\/2026/)).toBeInTheDocument()
})

it('the clock of the task and the delay reasons are told in words, never by their code', async () => {
  server.use(http.get(`${API}/tasks/t1/history`, () => HttpResponse.json([
    h('os_paused', 'Sistema', null, 'Aguardando o cliente'),
    h('os_resumed', 'Sistema', null, 'Prazo voltou a contar'),
    h('os_released', 'Sistema', null, 'Liberada'),
    h('os_released_early', 'Bruna', null, 'Cliente com urgência'),
    h('delay_reason_set', 'Bruna', 'Cliente atrasou', 'Enviou dia 10'),
    h('process_delay_reason_set', 'Bruna', 'Órgão público', null),
  ])))
  render(<TaskDrawer task={task} currentUserId="bruna" role="ORG_MEMBER" onClose={() => {}} />, { wrapper })
  fireEvent.click(await screen.findByRole('tab', { name: /Histórico/ }))
  expect(await screen.findByText(/pausou o prazo: aguardando o cliente/)).toBeInTheDocument()
  expect(screen.getByText(/retomou a contagem do prazo/)).toBeInTheDocument()
  expect(screen.getByText(/liberou a tarefa$/)).toBeInTheDocument()
  expect(screen.getByText(/liberou a tarefa antes da hora — motivo: Cliente com urgência/)).toBeInTheDocument()
  expect(screen.getByText(/registrou o motivo do atraso: Cliente atrasou — Enviou dia 10/)).toBeInTheDocument()
  expect(screen.getByText(/registrou o motivo do atraso do processo: Órgão público/)).toBeInTheDocument()
  expect(screen.queryByText(/os_|delay_reason/)).toBeNull()
})

it('each attachment says what it was for and how it ended', async () => {
  render(<TaskDrawer task={task} currentUserId="bruna" role="ORG_MEMBER" onClose={() => {}} />, { wrapper })
  fireEvent.click(await screen.findByRole('tab', { name: /Anexos/ }))
  expect(await screen.findByText(/Ponto do mês · Recusado/)).toBeInTheDocument()
  expect(screen.getByText(/Falta a página 2 — por Bruna/)).toBeInTheDocument()
  expect(screen.getByText(/Ponto do mês · Em conferência · versão atual/)).toBeInTheDocument()
})
