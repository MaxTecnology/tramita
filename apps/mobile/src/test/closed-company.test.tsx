import { act, screen, userEvent, waitFor } from '@testing-library/react-native'
import { router } from 'expo-router'
import { renderRouter } from 'expo-router/testing-library'
import { AppState } from 'react-native'
import { getState, load, signOut } from '@/lib/session'
import { answerWith, files, vault, type Call } from '@/test/helpers'

// The office deactivated the company: its history is read, and nothing on the phone changes it
jest.setTimeout(20_000)
jest.mock('expo-font', () => ({ ...jest.requireActual('expo-font'), useFonts: () => [true, null] }))

const now = '2026-12-10T12:00:00.000Z'
const IN_USE = { id: 'c-1', name: 'Mercado Sol Ltda', closed: false }
const CLOSED = { id: 'c-2', name: 'Padaria Central Ltda', closed: true }
const NOTICE = /encerrou o atendimento/
const asked = { id: 'r-1', taskId: 't-1', name: 'Extrato', status: 'PENDING', rejectionReason: null, clientCanChange: false, fileName: null, fileUrl: null, fileSize: null, uploadedAt: null }
const approval = { id: 'ap-1', title: 'Minuta', message: null, status: 'PENDING', decidedAt: null, decisionNote: null, decidedByName: null, taskClosed: false, fileName: 'm.pdf', fileUrl: 'https://files.test/m' }
const guide = {
  id: 'p-1', clientId: 'c-2', number: '2026/0184', title: 'DAS', dueDate: '2020-01-21T00:00:00.000Z', status: 'VIEWED', competence: null, requiresPayment: true, amount: '10.00', paidAt: null as string | null, paidAmount: null, fileUpdatedAt: null,
  departmentName: 'Fiscal', conversationTaskId: 't-1', content: null, attachment: { filename: 'das.pdf' }, paymentProof: null, paidBy: null, events: [],
}
const board = {
  id: 'b-1', clientId: 'c-2', title: 'Alteração contratual', dueDate: null,
  columns: [{ id: 'k-1', title: 'Junta', position: 0, tasks: [{ id: 't-1', title: 'Registro', description: null, status: 'OPEN', priority: 'HIGH', columnId: 'k-1', dueDate: null, competence: null }] }],
}
let calls: Call[]
let companies: object[]
let document: typeof guide

const server = () => answerWith((call) => {
  calls.push(call)
  const ok = (body: unknown) => ({ status: 200, body })
  if (call.path === '/portal/clients') return ok(companies)
  if (call.path.startsWith('/portal/home')) return ok({ todo: [], newDocuments: [], documentsToSendInProcesses: 0 })
  if (call.path === '/portal/office') return ok({ name: 'Horizonte', logoUrl: null })
  if (call.path.startsWith('/portal/conversations')) return ok({ items: [{ kind: 'task', id: 't-1', title: 'Fechamento', departmentName: 'Fiscal', competence: null, process: null, unread: 0, link: '/x', lastMessage: null }], hasMore: false })
  if (call.path === '/tasks/t-1/comments') return ok([{ id: 'm-1', content: 'Segue a guia', authorType: 'CLIENT', createdAt: now, deletedAt: null, user: null, client: { name: 'Ana' } }])
  if (call.path.startsWith('/portal/document-requests/months')) return ok([{ competence: '2026-12', pending: 0 }])
  if (call.path.startsWith('/portal/document-requests')) return ok({ tasks: [{ taskId: 't-1', title: 'Fechamento', departmentName: 'Fiscal', closed: false, requests: [asked], approvals: [approval], unreadMessages: 0 }] })
  if (call.path.startsWith('/portal/requests')) return ok([{ id: 'q-1', title: 'Certidão', description: null, status: 'NEEDS_INFO', rejectionReason: null, boardId: null, cancelledByType: null, cancellationReason: null, createdAt: now, attachments: [] }])
  if (call.path === '/portal/protocols/p-1') return ok(document)
  if (call.path.startsWith('/portal/protocols')) return ok([])
  if (call.path.startsWith('/portal/departments')) return ok([])
  if (call.path.startsWith('/boards?')) return ok([board])
  if (call.path === '/boards/b-1') return ok(board)
  if (call.path === '/portal/tasks/t-1/documents') return ok({ requirements: [{ ...asked, attachment: null, signedUrl: null }], deliverables: [], approvals: [approval] })
  if (call.path.startsWith('/auth/app/version')) return ok({ supported: true, minimumVersion: null })
  if (call.path === '/auth/app/refresh') return ok({ accessToken: 'access-a', refreshToken: 'refresh-a' })
  return { status: 204 }
})
async function openApp(initialUrl: string, companyId = CLOSED.id) {
  files.add('document/installed')
  vault.set('tramita.accounts', JSON.stringify({ accounts: [{ id: 'a', name: 'Ana Ribeiro', orgName: 'Horizonte', companyId }], activeId: 'a' }))
  vault.set('tramita.token.a', 'refresh-a')
  await load()
  await renderRouter('./src/app', { initialUrl: '/' })
  await screen.findByTestId('home')
  if (initialUrl !== '/') await act(async () => { router.push(initialUrl as '/') })
  return userEvent.setup()
}
const nothing = (...names: (string | RegExp)[]) => { for (const name of names) expect(screen.queryByRole('button', { name })).toBeNull() }

beforeEach(() => {
  jest.useFakeTimers()
  vault.clear()
  files.clear()
  calls = []
  companies = [IN_USE, CLOSED]
  document = guide
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: () => undefined } as ReturnType<typeof AppState.addEventListener>)
  server()
})
afterEach(async () => {
  answerWith(() => ({ status: 204 }))
  await act(async () => { for (const { id } of getState().accounts) await signOut(id) })
  jest.useRealTimers()
})

describe('empresa que o escritório desativou', () => {
  it('home says it is only to read, instead of "all done"', async () => {
    await openApp('/')
    expect(await screen.findByText('Só para consulta')).toBeOnTheScreen()
    expect(screen.getByText(NOTICE)).toBeOnTheScreen()
    expect(screen.queryByText('Tudo em dia')).toBeNull()
  })

  it('the list of companies tells which one is closed', async () => {
    await openApp('/companies', IN_USE.id)
    expect(await screen.findByRole('button', { name: 'Padaria Central Ltda, Encerrada, só para consulta' })).toBeOnTheScreen()
    expect(await screen.findByRole('button', { name: 'Mercado Sol Ltda, Tudo em dia' })).toBeOnTheScreen()
  })

  it('what was asked is no longer needed', async () => {
    await openApp('/send')
    expect(await screen.findByText('Não precisa mais enviar')).toBeOnTheScreen()
    expect(screen.getByText('Sem resposta')).toBeOnTheScreen()
    nothing(/^Enviar arquivo/, /^Nada a enviar/, /^Aprovar/, /^Pedir ajuste/)
  })

  it('a guide follows its own company, whichever is on screen', async () => {
    await openApp('/document/p-1', IN_USE.id)
    expect(await screen.findByText(NOTICE)).toBeOnTheScreen()
    expect(screen.getByRole('button', { name: 'Abrir o arquivo' })).toBeOnTheScreen()
    expect(screen.queryByText('Já pagou?')).toBeNull()
    expect(screen.queryByText(/Peça ao escritório/)).toBeNull()
    nothing('Pedir guia atualizada', 'Marcar como paga')
  })

  it('a paid one is not undone', async () => {
    document = { ...guide, paidAt: now }
    await openApp('/document/p-1')
    expect(await screen.findByText(/^Paga em/)).toBeOnTheScreen()
    nothing('Desfazer pagamento')
  })

  it('a conversation is read, without writing or removing', async () => {
    await openApp('/conversation/t-1?kind=task&clientId=c-2', IN_USE.id)
    expect(await screen.findByText('Segue a guia')).toBeOnTheScreen()
    expect(screen.getByText(NOTICE)).toBeOnTheScreen()
    expect(screen.queryByLabelText('Mensagem')).toBeNull()
    nothing('Enviar', /^Remover mensagem/)
  })

  it('a task of a process too', async () => {
    await openApp('/process/b-1/t-1?tab=documents', IN_USE.id)
    expect(await screen.findByText('Não precisa mais enviar')).toBeOnTheScreen()
    expect(screen.getByText(NOTICE)).toBeOnTheScreen()
    nothing(/^Enviar arquivo/, /^Aprovar/)
  })

  it('requests: the history, nothing to ask, answer, attach or cancel', async () => {
    await openApp('/requests')
    expect(await screen.findByRole('button', { name: 'Conversa de Certidão' })).toBeOnTheScreen()
    nothing('Nova solicitação', /^Anexar arquivo/, /^Cancelar/, /^Responder/)
  })

  it('an address of a new request asks for nothing', async () => {
    await openApp('/new-request')
    expect(await screen.findByText(NOTICE)).toBeOnTheScreen()
    nothing('Enviar solicitação')
    expect(calls.some((c) => c.path.startsWith('/portal/services'))).toBe(false)
  })

  it('a company in use, or an API that does not say it yet: everything works as before', async () => {
    companies = [{ id: 'c-2', name: 'Padaria Central Ltda' }]
    await openApp('/document/p-1')
    expect(await screen.findByText('Já pagou?')).toBeOnTheScreen()
    await waitFor(() => expect(screen.queryByText(NOTICE)).toBeNull())
  })
})
