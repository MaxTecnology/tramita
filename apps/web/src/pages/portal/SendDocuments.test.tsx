import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { MemoryRouter, Link } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { server } from '@/test/server'
import { SendDocumentsView } from './SendDocuments'

const API = 'http://localhost:3000'
vi.mock('@/components/ui/app-dialogs', () => ({ askConfirm: () => Promise.resolve(true) }))

const TASKS = [
  {
    taskId: 't1', title: 'Apuração', departmentName: 'Fiscal', approvals: [], unreadMessages: 0,
    requests: [
      { id: 'r1', taskId: 't1', name: 'Extrato bancário', status: 'REJECTED', rejectionReason: 'Faltou a página 2', taskTitle: 'Apuração', departmentName: 'Fiscal', fileName: 'extrato.pdf', fileUrl: 'https://f/extrato.pdf' },
      { id: 'r2', taskId: 't1', name: 'Notas fiscais', status: 'PENDING', rejectionReason: null, taskTitle: 'Apuração', departmentName: 'Fiscal' },
    ],
  },
  {
    taskId: 't2', title: 'Folha de outubro', departmentName: 'Departamento Pessoal', unreadMessages: 2, requests: [],
    approvals: [{
      id: 'a1', taskId: 't2', title: 'Prévia da folha de outubro', message: null, status: 'PENDING', requestedAt: '2026-11-10T12:00:00.000Z',
      requestedByName: 'Dani', decidedAt: null, decisionNote: null, closeReason: null, waitedDays: null, decidedByName: null,
      decidedByClient: false, taskClosed: false, fileName: 'previa.pdf', fileUrl: 'https://f/previa.pdf', proofName: null, proofUrl: null,
    }],
  },
]

function setup(initialEntry = '/portal/send', tasks: unknown[] = TASKS) {
  const posted: string[] = []
  const readByTask: string[] = []
  server.use(
    http.get(`${API}/portal/document-requests/months`, () => HttpResponse.json([{ competence: '2026-10', pending: 2, total: 2 }])),
    http.get(`${API}/portal/home`, () => HttpResponse.json({ documentsToSendInProcesses: 1 })),
    http.get(`${API}/portal/document-requests`, () => HttpResponse.json({ competence: '2026-10', tasks })),
    http.get(`${API}/tasks/:taskId/comments`, () => HttpResponse.json([
      { id: 'c1', content: 'Confere a prévia, por favor', authorType: 'USER', createdAt: '2026-11-10T12:00:00.000Z', user: { id: 'u1', name: 'Dani' }, client: null, deletedAt: null },
    ])),
    http.post(`${API}/notifications/read-by-task`, async ({ request }) => {
      readByTask.push(((await request.json()) as { taskId: string }).taskId)
      return HttpResponse.json({ count: 2 })
    }),
    http.post(`${API}/portal/tasks/:taskId/documents/requests/:reqId/not-applicable`, ({ params }) => {
      posted.push(String(params.reqId))
      return HttpResponse.json({})
    }),
  )
  localStorage.setItem('user', JSON.stringify({ id: 'cu1', name: 'Financeiro', role: 'CLIENT', organizationId: 'o1', orgName: 'G2A' }))
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[initialEntry]}><SendDocumentsView clientId="c1" /></MemoryRouter>
    </QueryClientProvider>,
  )
  return { posted, readByTask }
}

afterEach(() => localStorage.clear())

it('groups the month by task, with the department, including a task that only has a conversation', async () => {
  setup()
  expect(await screen.findByRole('heading', { name: 'Apuração' }, { timeout: 5_000 })).toBeInTheDocument()
  expect(screen.getByText('Departamento Pessoal')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Conversa (2 não lidas)' })).toBeInTheDocument()
})

it('opening the conversation shows the comments and marks them as read', async () => {
  const { readByTask } = setup()
  await userEvent.click(await screen.findByRole('button', { name: 'Conversa (2 não lidas)' }))
  await waitFor(() => expect(screen.getByText('Confere a prévia, por favor')).toBeInTheDocument())
  await waitFor(() => expect(readByTask).toEqual(['t2']))
})

it('the client can take back their own message, never the one from the office', async () => {
  setup()
  server.use(http.get(`${API}/tasks/:taskId/comments`, () => HttpResponse.json([
    { id: 'c1', content: 'Confere a prévia', authorType: 'USER', createdAt: '2026-11-10T12:00:00.000Z', user: { id: 'u1', name: 'Dani' }, client: null, deletedAt: null },
    { id: 'c2', content: 'Mandei errado', authorType: 'CLIENT', createdAt: '2026-11-10T13:00:00.000Z', user: null, client: { id: 'c1', name: 'Padaria' }, deletedAt: null },
  ])))
  await userEvent.click(await screen.findByRole('button', { name: 'Conversa (2 não lidas)' }))
  await screen.findByText('Mandei errado')
  expect(screen.getAllByRole('button', { name: 'Remover' })).toHaveLength(1)
})

it('a notification link (?task=) opens that conversation directly', async () => {
  const { readByTask } = setup('/portal/send?competence=2026-10&task=t2')
  await waitFor(() => expect(screen.getByText('Confere a prévia, por favor')).toBeInTheDocument())
  expect(readByTask).toEqual(['t2'])
})

it('shows the rejection reason of a refused document', async () => {
  setup()
  await waitFor(() => expect(screen.getByText('Extrato bancário')).toBeInTheDocument())
  expect(screen.getByText('Faltou a página 2')).toBeInTheDocument()
})

it('"Nada a enviar" calls the not-applicable endpoint for that request', async () => {
  const { posted } = setup()
  await waitFor(() => expect(screen.getByText('Notas fiscais')).toBeInTheDocument())

  const buttons = screen.getAllByRole('button', { name: 'Nada a enviar' })
  await userEvent.click(buttons[1])

  await waitFor(() => expect(posted).toEqual(['r2']))
})

it('points to the processes when there are document requests inside a process', async () => {
  setup()
  await waitFor(() => expect(screen.getByText(/Há 1 documento pedido dentro de um processo/)).toBeInTheDocument())
})

it('shows the approval request inside its task group with Aprovar and Pedir ajuste', async () => {
  setup()
  await waitFor(() => expect(screen.getByText('Prévia da folha de outubro')).toBeInTheDocument())
  expect(screen.getByRole('button', { name: 'Aprovar' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Pedir ajuste' })).toBeInTheDocument()
})

it('a notification for another month, clicked while already on the page, switches the month and opens the conversation', async () => {
  const readByTask: string[] = []
  server.use(
    http.get(`${API}/portal/document-requests/months`, () => HttpResponse.json([{ competence: '2026-10', pending: 0, total: 0 }, { competence: '2026-09', pending: 0, total: 0 }])),
    http.get(`${API}/portal/home`, () => HttpResponse.json({ documentsToSendInProcesses: 0 })),
    http.get(`${API}/portal/document-requests`, ({ request }) => {
      const competence = new URL(request.url).searchParams.get('competence')
      return HttpResponse.json({
        competence,
        tasks: competence === '2026-09'
          ? [{ taskId: 't9', title: 'Folha de setembro', departmentName: 'Pessoal', approvals: [], unreadMessages: 1, requests: [] }]
          : TASKS,
      })
    }),
    http.get(`${API}/tasks/:taskId/comments`, () => HttpResponse.json([
      { id: 'c9', content: 'Mensagem de setembro', authorType: 'USER', createdAt: '2026-09-10T12:00:00.000Z', user: { id: 'u1', name: 'Dani' }, client: null, deletedAt: null },
    ])),
    http.post(`${API}/notifications/read-by-task`, async ({ request }) => {
      readByTask.push(((await request.json()) as { taskId: string }).taskId)
      return HttpResponse.json({ count: 1 })
    }),
  )
  localStorage.setItem('user', JSON.stringify({ id: 'cu1', name: 'Financeiro', role: 'CLIENT', organizationId: 'o1', orgName: 'G2A' }))
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/portal/send']}>
        <Link to="/portal/send?competence=2026-09&task=t9">abrir notificação</Link>
        <SendDocumentsView clientId="c1" />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  expect(await screen.findByRole('heading', { name: 'Apuração' }, { timeout: 5_000 })).toBeInTheDocument()
  await userEvent.click(screen.getByText('abrir notificação'))
  await waitFor(() => expect(screen.getByText('Mensagem de setembro')).toBeInTheDocument())
  expect(readByTask).toEqual(['t9'])
})

it('a refused document shows the file the client sent, so they can check it', async () => {
  setup()
  const link = await screen.findByRole('link', { name: 'Abrir extrato.pdf (abre em nova aba)' })
  expect(link).toHaveAttribute('href', 'https://f/extrato.pdf')
  expect(screen.getByText(/Arquivo recusado/)).toBeInTheDocument()
})

it('a task the office concluded shows as closed: what was still pending is no longer asked, with no actions', async () => {
  setup('/portal/send', [{ ...TASKS[0], closed: true }])
  const group = (await screen.findByRole('heading', { name: 'Apuração' }, { timeout: 5_000 })).closest('section') as HTMLElement
  expect(within(group).getByText('Encerrada pelo escritório')).toBeInTheDocument()
  expect(within(group).getAllByText('Não precisa mais enviar')).toHaveLength(2)
  expect(within(group).queryByText('Anexar')).not.toBeInTheDocument()
  expect(within(group).queryByRole('button', { name: 'Nada a enviar' })).not.toBeInTheDocument()
})

it('a link to a month with nothing asked (e.g. the task was disregarded) says so, and the picker shows that month', async () => {
  setup('/portal/send?competence=2026-09', [])
  expect(await screen.findByText('Nada pedido pelo escritório neste mês.')).toBeInTheDocument()
  expect(screen.getByRole('combobox', { name: 'Mês' })).toHaveDisplayValue('setembro de 2026, nada pedido')
})

it('the client takes back a file sent by mistake (asks first)', async () => {
  const removed: string[] = []
  server.use(http.delete(`${API}/portal/tasks/:taskId/documents/requests/:reqId/file`, ({ params }) => {
    removed.push(String(params.reqId))
    return HttpResponse.json({})
  }))
  const sentTask = { ...TASKS[0], requests: [{ ...TASKS[0].requests[1], status: 'UPLOADED', fileName: 'notas-erradas.pdf', fileUrl: 'https://f/n.pdf', fileSize: 1024, uploadedAt: '2026-12-03T18:40:00.000Z', clientCanChange: true }] }
  setup('/portal/send', [sentTask])
  expect(await screen.findByText('notas-erradas.pdf')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: /Remover o arquivo/ }))
  await waitFor(() => expect(removed).toEqual(['r2']))
})

it('sending one file does not freeze the other documents', async () => {
  let release: () => void = () => {}
  server.use(http.post(`${API}/portal/tasks/:taskId/documents/requests/:reqId/upload`, async () => {
    await new Promise<void>((r) => { release = r })
    return HttpResponse.json({})
  }))
  setup()
  await screen.findByText('Notas fiscais')
  const inputs = document.querySelectorAll('input[type="file"]')
  await userEvent.upload(inputs[1] as HTMLInputElement, new File(['x'], 'notas.pdf', { type: 'application/pdf' }))
  await waitFor(() => expect(screen.getAllByRole('button', { name: 'Enviar arquivo' })[0]).toBeDisabled())
  expect(screen.getByRole('button', { name: 'Enviar outro arquivo' })).toBeEnabled()
  release()
})
