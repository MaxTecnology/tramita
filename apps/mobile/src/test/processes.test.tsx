import { act, fireEvent, screen, userEvent, waitFor } from '@testing-library/react-native'
import { router } from 'expo-router'
import { renderRouter } from 'expo-router/testing-library'
import { AppState, Keyboard, Linking, StyleSheet } from 'react-native'
import * as DocumentPicker from 'expo-document-picker'
import { processProgress, processStage, type ProcessTask } from '@/lib/processes'
import { getState, load, signOut } from '@/lib/session'
import { answerWith, files, sizes, vault, type Call } from '@/test/helpers'

jest.setTimeout(20_000)
// A phone with the three buttons of Android at the bottom of the screen
jest.mock('react-native-safe-area-context', () => ({ ...jest.requireActual('react-native-safe-area-context'), useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 48, left: 0 }) }))
jest.mock('expo-font', () => ({ ...jest.requireActual('expo-font'), useFonts: () => [true, null] }))

const COMPANY = { id: 'c-1', name: 'Padaria Central Ltda' }
const task = (over: Partial<ProcessTask> = {}): ProcessTask => ({ id: 't-1', title: 'Registro na Junta', description: 'Levar o contrato assinado.', status: 'STARTED', priority: 'HIGH', columnId: 'k-2', dueDate: '2020-12-08T00:00:00.000Z', competence: null, osModelId: null, releasedAt: null, ...over })
const DONE_TASK = task({ id: 't-0', title: 'Reunir documentos dos sócios', status: 'DONE', columnId: 'k-1' })
const board = (tasks = [task()], over: object = {}) => ({
  id: 'b-1', clientId: 'c-1', title: 'Alteração contratual', dueDate: '2030-01-15T00:00:00.000Z',
  columns: [
    { id: 'k-1', title: 'Documentação', position: 0, tasks: [DONE_TASK] },
    { id: 'k-2', title: 'Junta Comercial', position: 1, tasks },
    { id: 'k-3', title: 'Prefeitura', position: 2, tasks: [] as ReturnType<typeof task>[] },
  ],
  ...over,
})
const FINISHED = board([task({ status: 'DONE' })], { id: 'b-2', title: 'Certificado digital', dueDate: '2020-01-10T00:00:00.000Z' })
const REQUIREMENT = { id: 'r-1', taskId: 't-1', name: 'Comprovante de endereço', status: 'PENDING', rejectionReason: null as string | null, position: 0, attachment: null as object | null, signedUrl: null as string | null, clientCanChange: false }
const DELIVERABLES = [
  { id: 'd-1', name: 'Taxa da Junta', deliveredAt: '2020-12-05T12:00:00.000Z', signedUrl: 'https://files.test/taxa', requiresPayment: true, amount: '180.00', paymentDueDate: '2020-12-20T00:00:00.000Z' },
  { id: 'd-2', name: 'Contrato registrado', deliveredAt: null, signedUrl: null, requiresPayment: false, amount: null, paymentDueDate: null },
]
const APPROVAL = {
  id: 'ap-1', title: 'Minuta do contrato', message: 'Confira as cláusulas.', status: 'PENDING', decidedAt: null, decisionNote: null, decidedByName: null, taskClosed: false, fileName: 'minuta.pdf', fileUrl: 'https://files.test/minuta',
}
const FILES = [
  { id: 'a-1', filename: 'contrato.pdf', size: 319488, uploaderName: 'Bruno Lima', createdAt: '2020-12-05T12:00:00.000Z', deletedAt: null, deletedByName: null, signedUrl: 'https://files.test/contrato', purpose: { kind: 'REQUIREMENT', name: 'Contrato assinado', review: 'APPROVED', rejectionReason: null, current: true } },
  { id: 'a-2', filename: 'rascunho.pdf', size: 1000, uploaderName: 'Bruno Lima', createdAt: '2020-12-04T12:00:00.000Z', deletedAt: '2020-12-05T12:00:00.000Z', deletedByName: 'Bruno Lima', signedUrl: null, purpose: null },
]
const event = (id: string, action: string, fromValue: string | null, toValue: string | null, actorName = 'Bruno Lima') => ({ id, action, fromValue, toValue, actorType: 'user', actorName, createdAt: '2020-12-05T12:00:00.000Z' })
const HISTORY = [
  event('h-1', 'created', null, null), event('h-2', 'moved_to', 'Documentação', 'Junta Comercial'), event('h-3', 'status_changed', 'OPEN', 'BLOCKED'),
  event('h-4', 'document_uploaded', 'Contrato assinado', 'contrato.pdf', 'Ana Ribeiro'), event('h-5', 'os_paused', null, 'Aguardando o cliente', 'Sistema'), event('h-6', 'something_new', null, 'x'),
]
const talk = () => ({ kind: 'task', id: 't-1', title: 'Registro na Junta', departmentName: 'Societário', competence: null, process: 'Alteração contratual', unread, link, lastMessage: null })
const message = (id: string, content: string) => ({ id, content, authorType: 'USER', createdAt: '2020-12-01T12:00:00.000Z', deletedAt: null, user: { name: 'Bruno Lima' }, client: null })

let boards: ReturnType<typeof board>[]
let requirement: typeof REQUIREMENT
let approvals: object[]
let todo: object[]
let inProcesses: number
let messages: object[]
let unread: number
let link: string
type Answer = { status: number; body?: unknown }
const server = (over: (call: Call) => Answer | Promise<Answer> | undefined = () => undefined) => answerWith((call) => {
  const special = over(call)
  if (special) return special
  if (call.path === '/portal/clients') return { status: 200, body: [COMPANY] }
  if (call.path.startsWith('/portal/home')) return { status: 200, body: { todo, newDocuments: [], documentsToSendInProcesses: inProcesses } }
  if (call.path === '/portal/office') return { status: 200, body: { name: 'Horizonte', logoUrl: null } }
  if (call.path.startsWith('/portal/conversations')) return { status: 200, body: { items: [talk()], hasMore: false } }
  if (call.path.startsWith('/portal/document-requests')) return { status: 200, body: [] }
  if (call.path.startsWith('/portal/requests')) return { status: 200, body: [] }
  if (call.path.startsWith('/boards?')) return { status: 200, body: boards }
  if (call.path.startsWith('/boards/')) { const found = boards.find((b) => call.path === `/boards/${b.id}`); return found ? { status: 200, body: found } : { status: 404, body: { message: 'Board não encontrado' } } }
  if (call.path === '/portal/tasks/t-1/documents') return { status: 200, body: { requirements: [requirement], deliverables: DELIVERABLES, approvals } }
  if (call.path.endsWith('/upload')) {
    requirement = { ...REQUIREMENT, status: 'UPLOADED', clientCanChange: true, signedUrl: 'https://files.test/e', attachment: { id: 'x', filename: String(call.body?.file), size: 1000, createdAt: '2020-12-28T12:00:00.000Z' } }
    return { status: 201, body: {} }
  }
  if (call.path === '/tasks/t-1/attachments') return { status: 200, body: FILES }
  if (call.path === '/portal/tasks/t-1/history') return { status: 200, body: HISTORY }
  if (call.path === '/tasks/t-1/comments' && call.method === 'POST') return { status: 201, body: {} }
  if (call.path === '/tasks/t-1/comments') return { status: 200, body: messages }
  if (call.path.startsWith('/auth/app/version')) return { status: 200, body: { supported: true, minimumVersion: null } }
  if (call.path === '/auth/app/refresh') return { status: 200, body: { accessToken: 'access-a', refreshToken: 'refresh-a' } }
  return { status: 204 }
})
let app: Awaited<ReturnType<typeof renderRouter>>
async function openApp(initialUrl: string) {
  files.add('document/installed')
  vault.set('tramita.accounts', JSON.stringify({ accounts: [{ id: 'a', name: 'Ana Ribeiro', orgName: 'Horizonte' }], activeId: 'a' }))
  vault.set('tramita.token.a', 'refresh-a')
  await load()
  app = await renderRouter('./src/app', { initialUrl })
  return userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
}
const TASK = '/process/b-1/t-1'

beforeEach(() => {
  jest.useFakeTimers()
  vault.clear()
  files.clear()
  sizes.clear()
  boards = [board(), FINISHED]
  requirement = REQUIREMENT
  approvals = [APPROVAL]
  todo = []
  inProcesses = 0
  messages = [message('m-1', 'Falta a assinatura.')]
  unread = 2
  link = '/portal/board/b-1?task=t-1'
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: () => undefined } as ReturnType<typeof AppState.addEventListener>)
})
afterEach(async () => {
  answerWith(() => ({ status: 204 }))
  await act(async () => { for (const { id } of getState().accounts) await signOut(id) })
  jest.restoreAllMocks()
  jest.useRealTimers()
})

describe('how far a process went (same rules as the portal)', () => {
  it('counts the stages, leaving out what was disregarded', () => {
    expect(processProgress(board())).toBe(25)
    expect(processProgress(board([task({ status: 'DISREGARDED' })]))).toBe(0)
    expect(processProgress({ columns: [] })).toBe(0)
  })
  it('is at the first stage with something open; with nothing to see, at the first; all done, at the last', () => {
    expect(processStage(board())).toBe('Junta Comercial')
    expect(processStage({ columns: board([]).columns.map((c) => ({ ...c, tasks: [] })) })).toBe('Documentação')
    expect(processStage(FINISHED)).toBe('Prefeitura')
  })
})

describe('processos', () => {
  it('from Mais: how many are open, the open ones first and the finished ones apart', async () => {
    const calls = server()
    const user = await openApp('/more')
    await user.press(await screen.findByRole('button', { name: 'Processos, 1 em andamento' }))
    expect(await screen.findByRole('button', { name: 'Alteração contratual, Junta Comercial, Prazo 15/01/2030, 25% concluído' })).toBeOnTheScreen()
    expect(screen.getByRole('header', { name: 'Concluídos' })).toBeOnTheScreen()
    // Finished: not late, whatever its date
    expect(screen.getByRole('button', { name: 'Certificado digital, Concluído' })).toBeOnTheScreen()
    expect(calls.some((c) => c.path === '/boards?clientId=c-1')).toBe(true)
  })

  it('a notice about a task created after the process was seen: opens it, not what was there before', async () => {
    const full = board()
    boards = [{ ...full, columns: full.columns.map((c) => ({ ...c, tasks: [] })) }]
    const notice = { id: 'n-1', type: 'TASK_CREATED', title: 'Nova tarefa', body: '', link: '/portal/board/b-1?task=t-1', clientId: 'c-1', taskId: 't-1', requestId: null, readAt: null, createdAt: '2020-12-28T12:00:00.000Z' }
    let answer: () => void = () => undefined
    let hold = false
    server((c) => {
      if (c.path.startsWith('/notifications?')) return { status: 200, body: { items: [notice], nextCursor: null } }
      return hold && c.path === '/boards/b-1' ? new Promise((ok) => { answer = () => ok({ status: 200, body: full }) }) : undefined
    })
    const user = await openApp('/process/b-1')
    await screen.findByRole('header', { name: full.title })
    boards = [full]
    hold = true
    await act(async () => { router.push('/notifications') })
    await user.press(await screen.findByRole('button', { name: /^Nova tarefa/ }))
    await waitFor(() => expect(router.canGoBack()).toBe(true))
    await act(async () => { await jest.advanceTimersByTimeAsync(500) })
    expect(screen.queryByText('Esta tarefa não está mais disponível.')).toBeNull()
    await act(async () => { answer() })
    expect(await screen.findByRole('header', { name: full.columns.flatMap((c) => c.tasks).find((t) => t.id === 't-1')?.title })).toBeOnTheScreen()
  })

  it('one with nothing to see yet is counted as it is listed: going on', async () => {
    boards = [board(), { ...board(), id: 'b-3', title: 'Abertura de filial', columns: board().columns.map((c) => ({ ...c, tasks: [] })) }]
    server()
    await openApp('/more')
    expect(await screen.findByRole('button', { name: 'Processos, 2 em andamento' })).toBeOnTheScreen()
  })

  it('none yet, and a failure that can be tried again', async () => {
    boards = []
    let fail = true
    server((c) => (fail && c.path.startsWith('/boards?') ? { status: 403, body: { message: 'Acesso recusado agora.' } } : undefined))
    const user = await openApp('/processes')
    await screen.findByText('Acesso recusado agora.')
    fail = false
    await user.press(screen.getByRole('button', { name: 'Tentar de novo' }))
    expect(await screen.findByText(/ainda não abriu processos/)).toBeOnTheScreen()
  })

  it('shows the stages with the current one marked, and opens a task', async () => {
    server()
    const user = await openApp('/process/b-1')
    expect(await screen.findByRole('header', { name: 'Junta Comercial, etapa atual' })).toBeOnTheScreen()
    expect(screen.getByRole('header', { name: 'Documentação' })).toBeOnTheScreen()
    expect(screen.getByText('Nenhuma tarefa nesta etapa.')).toBeOnTheScreen()
    await user.press(screen.getByRole('button', { name: 'Registro na Junta, Venceu em 08/12/2020, Em andamento, prioridade Alta' }))
    expect(await screen.findByText('Levar o contrato assinado.')).toBeOnTheScreen()
  })

  it('a task that waits for another one says so, in the stage and when opened', async () => {
    boards = [board([task({ status: 'OPEN', dueDate: null, osModelId: 'm-1', releasedAt: null })])]
    server()
    const user = await openApp('/process/b-1')
    await user.press(await screen.findByRole('button', { name: 'Registro na Junta, Aguardando outra etapa, prioridade Alta' }))
    await screen.findByText('Levar o contrato assinado.')
    expect(screen.getByText('Aguardando outra etapa')).toBeOnTheScreen()
  })

  it('finds a task by its title, ignoring accents', async () => {
    server()
    await openApp('/process/b-1')
    await fireEvent.changeText(await screen.findByLabelText('Buscar tarefa'), 'socios')
    expect(screen.getByText('Reunir documentos dos sócios')).toBeOnTheScreen()
    expect(screen.queryByText('Registro na Junta')).toBeNull()
  })

  it('one that is no longer available says so', async () => {
    server()
    await openApp('/process/b-9')
    expect(await screen.findByText('Este processo não está mais disponível.')).toBeOnTheScreen()
  })
})

describe('tarefa do processo', () => {
  it('opens in the comments, and what was typed survives a look at another tab', async () => {
    const calls = server()
    const user = await openApp(TASK)
    expect(await screen.findByText('Falta a assinatura.')).toBeOnTheScreen()
    expect(screen.getByText('Prioridade alta')).toBeOnTheScreen()
    await waitFor(() => expect(calls.some((c) => c.path === '/notifications/read-by-task')).toBe(true))
    await fireEvent.changeText(screen.getByLabelText('Mensagem'), 'Vou assinar hoje')
    await user.press(screen.getByRole('button', { name: 'Histórico' }))
    await screen.findByText(/criou a tarefa/)
    await user.press(screen.getByRole('button', { name: /^Comentários/ }))
    expect(screen.getByLabelText('Mensagem')).toHaveProp('value', 'Vou assinar hoje')
    await user.press(screen.getByRole('button', { name: 'Enviar' }))
    await waitFor(() => expect(screen.getByLabelText('Mensagem')).toHaveProp('value', ''))
    expect(calls.filter((c) => c.method === 'POST' && c.path === '/tasks/t-1/comments').map((c) => c.body)).toEqual([{ content: 'Vou assinar hoje' }])
  })

  it('sent while looking at another tab: the box is empty on the way back, and does not send twice', async () => {
    let answer: (a: Answer) => void = () => undefined
    server((c) => (c.path === '/tasks/t-1/comments' && c.method === 'POST' ? new Promise((ok) => { answer = ok }) : undefined))
    const user = await openApp(TASK)
    await fireEvent.changeText(await screen.findByLabelText('Mensagem'), 'Assinado')
    await user.press(screen.getByRole('button', { name: 'Enviar' }))
    await user.press(screen.getByRole('button', { name: 'Anexos' }))
    await user.press(screen.getByRole('button', { name: /^Comentários/ }))
    expect(screen.getByRole('button', { name: 'Enviar' })).toBeDisabled()
    await act(async () => { answer({ status: 201, body: {} }) })
    await waitFor(() => expect(screen.getByLabelText('Mensagem')).toHaveProp('value', ''))
  })

  it('the comments are read only when they are in front of the person', async () => {
    const calls = server()
    await openApp(`${TASK}?tab=documents`)
    await screen.findByText('Comprovante de endereço')
    expect(screen.getByRole('button', { name: 'Comentários, 2 não lidas' })).toBeOnTheScreen()
    expect(calls.some((c) => c.path === '/notifications/read-by-task')).toBe(false)
  })

  it('written while another tab was open: read only after it is on the screen', async () => {
    let hold: Promise<void> | null = null
    const read: unknown[] = []
    server((c) => {
      if (c.path === '/notifications/read-by-task') { read.push(screen.queryByText('Faltou também o RG.')); return undefined }
      return hold && c.path === '/tasks/t-1/comments' ? hold.then(() => ({ status: 200, body: messages })) : undefined
    })
    const user = await openApp(`${TASK}?tab=documents`)
    await screen.findByText('Comprovante de endereço')
    messages = [...messages, message('m-2', 'Faltou também o RG.')]
    let arrive: () => void = () => undefined
    hold = new Promise((ok) => { arrive = ok })
    await user.press(screen.getByRole('button', { name: /^Comentários/ }))
    await screen.findByText('Falta a assinatura.')
    expect(read).toEqual([])
    await act(async () => { arrive() })
    expect(await screen.findByText('Faltou também o RG.')).toBeOnTheScreen()
    await waitFor(() => expect(read).toHaveLength(1))
    expect(read[0]).not.toBeNull()
  })

  it('an adjustment being written survives a look at the comments, and so does its failure', async () => {
    let fail: (a: Answer) => void = () => undefined
    server((c) => (c.path.endsWith('/request-changes') ? new Promise((ok) => { fail = ok }) : undefined))
    const user = await openApp(`${TASK}?tab=documents`)
    const look = async () => {
      await user.press(screen.getByRole('button', { name: /^Comentários/ }))
      await screen.findByText('Falta a assinatura.')
      await user.press(screen.getByRole('button', { name: 'Documentos' }))
    }
    await user.press(await screen.findByRole('button', { name: 'Pedir ajuste em Minuta do contrato' }))
    await fireEvent.changeText(screen.getByLabelText('O que precisa ser ajustado'), 'Trocar a cláusula 3')
    await look()
    expect(screen.getByLabelText('O que precisa ser ajustado')).toHaveProp('value', 'Trocar a cláusula 3')
    await user.press(screen.getByRole('button', { name: 'Enviar pedido de ajuste' }))
    await look()
    expect(screen.getByRole('button', { name: 'Enviar pedido de ajuste' })).toBeDisabled()
    await user.press(screen.getByRole('button', { name: /^Comentários/ }))
    await act(async () => { fail({ status: 403, body: { message: 'Recusado agora.' } }) })
    await user.press(screen.getByRole('button', { name: 'Documentos' }))
    expect(await screen.findByText('Recusado agora.')).toBeOnTheScreen()
    expect(screen.getByLabelText('O que precisa ser ajustado')).toHaveProp('value', 'Trocar a cláusula 3')
  })

  it('an accepted answer: the buttons do not come back before the new list', async () => {
    let hold: Promise<void> | null = null
    let arrive: () => void = () => undefined
    server((c) => {
      if (c.path.endsWith('/request-changes')) { hold = new Promise((ok) => { arrive = ok }); return { status: 200, body: {} } }
      return hold && c.path === '/portal/tasks/t-1/documents'
        ? hold.then(() => ({ status: 200, body: { requirements: [], deliverables: [], approvals: [{ ...APPROVAL, status: 'CHANGES_REQUESTED', decisionNote: 'Trocar a cláusula 3' }] } }))
        : undefined
    })
    const user = await openApp(`${TASK}?tab=documents`)
    await user.press(await screen.findByRole('button', { name: 'Pedir ajuste em Minuta do contrato' }))
    await fireEvent.changeText(screen.getByLabelText('O que precisa ser ajustado'), 'Trocar a cláusula 3')
    await user.press(screen.getByRole('button', { name: 'Enviar pedido de ajuste' }))
    await waitFor(() => expect(hold).not.toBeNull())
    expect(await screen.findByRole('button', { name: 'Aprovar Minuta do contrato' })).toBeDisabled()
    await act(async () => { arrive() })
    expect(await screen.findByText('Ajuste pedido')).toBeOnTheScreen()
  })

  it('sends what was asked inside the process', async () => {
    const calls = server()
    const user = await openApp(`${TASK}?tab=documents`)
    jest.mocked(DocumentPicker.getDocumentAsync).mockImplementationOnce(async () => {
      files.add('cache/DocumentPicker/luz.pdf')
      return { canceled: false, assets: [{ uri: 'cache/DocumentPicker/luz.pdf', name: 'luz.pdf', mimeType: 'application/pdf', size: 1000, lastModified: 0 }] }
    })
    await user.press(await screen.findByRole('button', { name: 'Enviar arquivo de Comprovante de endereço' }))
    await user.press(screen.getByRole('button', { name: 'Escolher arquivo' }))
    await user.press(await screen.findByRole('button', { name: 'Enviar para Horizonte' }))
    expect(await screen.findByText('Enviado, em conferência')).toBeOnTheScreen()
    expect(calls.filter((c) => c.path.endsWith('/upload')).map((c) => [c.path, c.body])).toEqual([['/portal/tasks/t-1/documents/requests/r-1/upload', { file: 'luz.pdf' }]])
    // The list was read again: the file can be opened
    expect(await screen.findByRole('button', { name: 'Abrir luz.pdf' })).toBeOnTheScreen()
  })

  it('shows what waits for approval and what the office delivers', async () => {
    server()
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined)
    const user = await openApp(`${TASK}?tab=documents`)
    expect(await screen.findByText('Minuta do contrato')).toBeOnTheScreen()
    expect(screen.getByRole('button', { name: /^Aprovar/ })).toBeOnTheScreen()
    expect(screen.getByText('R$\u00a0180,00, vence em 20/12/2020')).toBeOnTheScreen()
    expect(screen.getByText('Contrato registrado')).toBeOnTheScreen()
    await user.press(screen.getByRole('button', { name: 'Abrir Taxa da Junta' }))
    expect(open).toHaveBeenCalledWith('https://files.test/taxa')
  })

  it('a finished task asks for nothing more', async () => {
    boards = [board([task({ status: 'DONE' })])]
    server()
    await openApp(`${TASK}?tab=documents`)
    expect(await screen.findByText('Não precisa mais enviar')).toBeOnTheScreen()
    expect(screen.queryByRole('button', { name: /^Enviar arquivo/ })).toBeNull()
  })

  it('attachments: what each one is, and the removed ones without a way to open', async () => {
    server()
    const user = await openApp(TASK)
    await user.press(await screen.findByRole('button', { name: 'Anexos' }))
    expect(await screen.findByText('Contrato assinado, aprovado, versão atual')).toBeOnTheScreen()
    expect(screen.getByText(/312 KB, por Bruno Lima/)).toBeOnTheScreen()
    expect(screen.getByRole('button', { name: 'Abrir contrato.pdf' })).toBeOnTheScreen()
    expect(screen.getByText(/^Removido por Bruno Lima/)).toBeOnTheScreen()
    expect(screen.queryByRole('button', { name: 'Abrir rascunho.pdf' })).toBeNull()
  })

  it('history in words, never a code', async () => {
    server()
    const user = await openApp(TASK)
    await user.press(await screen.findByRole('button', { name: 'Histórico' }))
    expect(await screen.findByText('Bruno Lima moveu para Junta Comercial')).toBeOnTheScreen()
    expect(screen.getByText('Bruno Lima alterou status para Com pendência')).toBeOnTheScreen()
    expect(screen.getByText('Ana Ribeiro enviou "Contrato assinado" (contrato.pdf)')).toBeOnTheScreen()
    expect(screen.getByText('O prazo parou de contar: aguardando o cliente')).toBeOnTheScreen()
    expect(screen.queryByText(/something_new|os_paused/)).toBeNull()
  })

  it('hidden by the office meanwhile: says so', async () => {
    server()
    await openApp('/process/b-1/t-9')
    expect(await screen.findByText('Esta tarefa não está mais disponível.')).toBeOnTheScreen()
  })
})

describe('caminhos até o processo', () => {
  it('an item of Home opens the documents of the task', async () => {
    todo = [{ kind: 'document', id: 'r-1', title: 'Comprovante de endereço', taskTitle: 'Registro na Junta', dueDate: null, amount: null, rejectionReason: null, link: '/portal/board/b-1?task=t-1&tab=documents' }]
    server()
    const user = await openApp('/')
    await user.press(await screen.findByRole('button', { name: /^Comprovante de endereço/ }))
    expect(await screen.findByRole('button', { name: 'Enviar arquivo de Comprovante de endereço' })).toBeOnTheScreen()
  })

  it('Enviar says that there is more inside processes', async () => {
    inProcesses = 2
    server()
    const user = await openApp('/send')
    await user.press(await screen.findByRole('button', { name: '2 documentos pedidos em processos, Ver processos' }))
    expect(await screen.findByRole('header', { name: 'Processos' })).toBeOnTheScreen()
  })

  it('a conversation leads to what was asked, going back to Enviar instead of piling another one', async () => {
    link = '/portal/send?competence=2026-11&task=t-1'
    server()
    const user = await openApp('/send')
    await act(async () => { router.push('/conversation/t-1?kind=task&clientId=c-1') })
    await user.press(await screen.findByRole('button', { name: 'Ver documentos pedidos' }))
    expect(await screen.findByRole('button', { name: '11/2026, nada pedido' })).toBeSelected()
    expect(screen.queryByRole('button', { name: 'Ver documentos pedidos' })).toBeNull()
    expect(JSON.stringify(app.getRouterState()).match(/"name":"\(tabs\)"/g)).toHaveLength(1)
  })

  it('a conversation leads to its process', async () => {
    server()
    const user = await openApp('/conversation/t-1?kind=task&clientId=c-1')
    await user.press(await screen.findByRole('button', { name: 'Ver processo' }))
    expect(await screen.findByText('Levar o contrato assinado.')).toBeOnTheScreen()
  })
})

describe('celular pequeno', () => {
  const endOf = (testID: string) => StyleSheet.flatten(screen.getByTestId(testID).props.contentContainerStyle).paddingBottom

  it('the end of every list stays above the buttons of the phone', async () => {
    server()
    await openApp('/processes')
    await screen.findByText('Processos')
    expect(endOf('processes')).toBeGreaterThan(48)
    await act(async () => { router.push('/process/b-1') })
    expect(endOf('process')).toBeGreaterThan(48)
    await act(async () => { router.push('/process/b-1/t-1?tab=documents') })
    await screen.findByText('Você envia')
    expect(endOf('task')).toBeGreaterThan(48)
    await act(async () => { router.push('/requests') })
    expect(endOf('requests')).toBeGreaterThan(48)
  })

  // Upside down: its top is the bottom of the screen
  it('in a closed company, where nobody writes, the newest message stays above the buttons too', async () => {
    server((call) => (call.path === '/portal/clients' ? { status: 200, body: [{ ...COMPANY, closed: true }] } : undefined))
    await openApp('/conversation/t-1?kind=task&clientId=c-1')
    await screen.findByText('Falta a assinatura.')
    await waitFor(() => expect(screen.queryByLabelText('Mensagem')).toBeNull())
    expect(StyleSheet.flatten(screen.getByTestId('messages').props.contentContainerStyle).paddingTop).toBeGreaterThan(48)
  })

  // The two together do not fit: what was being typed ended up behind the keyboard
  const keyboard = () => {
    const listeners: { name: string; listener: () => void }[] = []
    jest.spyOn(Keyboard, 'addListener').mockImplementation((name, listener) => {
      listeners.push({ name, listener: listener as () => void })
      return { remove: () => undefined } as ReturnType<typeof Keyboard.addListener>
    })
    return (name: 'keyboardDidShow' | 'keyboardDidHide') => act(async () => { for (const l of listeners) if (l.name === name) l.listener() })
  }

  it('with the keyboard open, a task leaves its place to the message; closed, everything is back', async () => {
    const say = keyboard()
    server()
    await openApp(TASK)
    expect(await screen.findByText(/^Prioridade/)).toBeOnTheScreen()
    await say('keyboardDidShow')
    expect(screen.queryByText(/^Prioridade/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Documentos' })).toBeNull()
    expect(screen.getByRole('header', { name: 'Registro na Junta' })).toBeOnTheScreen()
    expect(screen.getByLabelText('Mensagem')).toBeOnTheScreen()
    await say('keyboardDidHide')
    expect(screen.getByText(/^Prioridade/)).toBeOnTheScreen()
    expect(screen.getByRole('button', { name: 'Documentos' })).toBeOnTheScreen()
  })

  it('and so does a conversation', async () => {
    const say = keyboard()
    server()
    await openApp('/conversation/t-1?kind=task&clientId=c-1')
    expect(await screen.findByRole('button', { name: 'Ver processo' })).toBeOnTheScreen()
    const roomBelow = () => StyleSheet.flatten(screen.getByTestId('write').props.style).paddingBottom
    expect(roomBelow()).toBe(60)
    await say('keyboardDidShow')
    expect(screen.queryByRole('button', { name: 'Ver processo' })).toBeNull()
    // The keyboard already covers the buttons of the phone
    expect(roomBelow()).toBe(12)
    await say('keyboardDidHide')
    expect(screen.getByRole('button', { name: 'Ver processo' })).toBeOnTheScreen()
  })
})
