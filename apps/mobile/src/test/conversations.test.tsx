import { act, fireEvent, screen, userEvent, waitFor } from '@testing-library/react-native'
import { router } from 'expo-router'
import { renderRouter } from 'expo-router/testing-library'
import { Alert, AppState } from 'react-native'
import * as LocalAuthentication from 'expo-local-authentication'
import { getState, load, signOut } from '@/lib/session'
import { answerWith, files, vault, type Call } from '@/test/helpers'

jest.setTimeout(20_000)
jest.mock('expo-local-authentication', () => ({ authenticateAsync: jest.fn(async () => ({ success: true })) }))
jest.mock('expo-font', () => ({ ...jest.requireActual('expo-font'), useFonts: () => [true, null] }))

const COMPANY = { id: 'c-1', name: 'Padaria Central Ltda' }
interface Message { id: string; content: string | null; authorType: 'USER' | 'CLIENT'; createdAt: string; deletedAt: string | null; user: { name: string } | null; client: { name: string } | null }
const office = (id: string, content: string): Message => ({ id, content, authorType: 'USER', createdAt: '2020-12-01T12:00:00.000Z', deletedAt: null, user: { name: 'Bruno Lima' }, client: null })
const mine = (id: string, content: string): Message => ({ id, content, authorType: 'CLIENT', createdAt: '2020-12-02T12:00:00.000Z', deletedAt: null, user: null, client: COMPANY })
const talk = (over: object = {}) => ({
  kind: 'task', id: 't-1', title: 'Fechamento fiscal', departmentName: 'Fiscal', competence: '2020-11', process: null, unread: 2, link: '/portal/home',
  lastMessage: { content: 'Falta a nota 12.', authorName: 'Bruno Lima', fromClient: false, createdAt: '2020-12-01T12:00:00.000Z' }, ...over,
})
const ASK = talk({ kind: 'request', id: 'r-1', title: 'Admissão de funcionário', unread: 0, lastMessage: { content: 'Obrigada!', authorName: 'Padaria Central Ltda', fromClient: true, createdAt: '2020-11-30T12:00:00.000Z' } })
const GUIDE = {
  id: 'g-1', number: '2026-0042', title: 'DAS de novembro', dueDate: '2020-12-21T00:00:00.000Z', status: 'VIEWED', competence: null, requiresPayment: true, amount: '10.00',
  paidAt: null, paidAmount: null, fileUpdatedAt: null, departmentName: 'Fiscal', clientId: 'c-9', content: null, attachment: null, paymentProof: null, paidBy: null, events: [], conversationTaskId: 't-1' as string | null,
}

// A small office that remembers what was written, read and removed
let messages: Message[]
let unread: number
type Answer = { status: number; body?: unknown }
const server = (over: (call: Call) => Answer | Promise<Answer> | undefined = () => undefined) => answerWith((call) => {
  const special = over(call)
  if (special) return special
  if (call.path === '/portal/clients') return { status: 200, body: [COMPANY] }
  if (call.path.startsWith('/portal/home')) return { status: 200, body: { todo: [], newDocuments: [] } }
  if (call.path === '/portal/office') return { status: 200, body: { name: 'Horizonte', logoUrl: null } }
  if (call.path.startsWith('/portal/conversations')) return { status: 200, body: { items: [talk({ unread }), ASK], hasMore: false } }
  if (call.path === '/notifications/read-by-task') { unread = 0; return { status: 200, body: {} } }
  if (call.path === '/tasks/t-1/comments' && call.method === 'POST') { messages = [...messages, mine('new', String(call.body?.content))]; return { status: 201, body: {} } }
  if (call.path === '/tasks/t-1/comments') return { status: 200, body: messages }
  if (call.path.startsWith('/comments/')) { messages = messages.map((m) => (call.path.endsWith(m.id) ? { ...m, content: null, deletedAt: '2020-12-03T12:00:00.000Z' } : m)); return { status: 200, body: {} } }
  if (call.path === '/portal/protocols/g-1') return { status: 200, body: GUIDE }
  if (call.path.startsWith('/auth/app/version')) return { status: 200, body: { supported: true, minimumVersion: null } }
  if (call.path === '/auth/app/refresh') return { status: 200, body: { accessToken: 'access-a', refreshToken: 'refresh-a' } }
  return { status: 204 }
})

async function openApp(initialUrl: string) {
  files.add('document/installed')
  vault.set('tramita.accounts', JSON.stringify({ accounts: [{ id: 'a', name: 'Ana Ribeiro', orgName: 'Horizonte' }], activeId: 'a' }))
  vault.set('tramita.token.a', 'refresh-a')
  await load()
  await renderRouter('./src/app', { initialUrl })
  return userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
}
const TALK = '/conversation/t-1?kind=task&clientId=c-1'
const reads = (calls: Call[]) => calls.filter((c) => c.path === '/notifications/read-by-task').length
const say = (next: 'background' | 'active') => act(async () => {
  AppState.currentState = next
  for (const [name, listener] of jest.mocked(AppState.addEventListener).mock.calls) if (name === 'change') (listener as (s: string) => void)(next)
})
const sent = (calls: Call[]) => calls.filter((c) => c.method === 'POST' && c.path.endsWith('/comments')).map((c) => c.body)

beforeEach(() => {
  jest.useFakeTimers()
  vault.clear()
  files.clear()
  messages = [office('m-1', 'Falta a nota 12.'), mine('m-2', 'Vou procurar.')]
  unread = 2
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: () => undefined } as ReturnType<typeof AppState.addEventListener>)
})
afterEach(async () => {
  answerWith(() => ({ status: 204 }))
  await act(async () => { for (const { id } of getState().accounts) await signOut(id) })
  jest.restoreAllMocks()
  jest.useRealTimers()
})

describe('conversas', () => {
  it('the list says who wrote last and what is unread, also on the tab', async () => {
    server()
    const user = await openApp('/conversations')
    expect(await screen.findByRole('button', { name: 'Fechamento fiscal, Bruno Lima: Falta a nota 12., Fiscal, 11/2020, 01/12/2020, 2 não lidas' })).toBeOnTheScreen()
    expect(screen.getByRole('button', { name: /^Admissão de funcionário.*Solicitação/ })).toBeOnTheScreen()
    expect(screen.getByRole('button', { name: 'Conversas, 1 não lida' })).toBeOnTheScreen()
    await user.press(screen.getByRole('button', { name: 'Não lidas, 1' }))
    expect(screen.queryByText('Admissão de funcionário')).toBeNull()
  })

  it('a list that did not load says so, never "none yet"', async () => {
    server((c) => (c.path.startsWith('/portal/conversations') ? { status: 403, body: { message: 'Sem acesso agora.' } } : undefined))
    await openApp('/conversations')
    expect(await screen.findByText('Sem acesso agora.')).toBeOnTheScreen()
    expect(screen.queryByText('Nenhuma conversa ainda')).toBeNull()
  })

  it('opening it reads the messages, and the count leaves the tab', async () => {
    const calls = server()
    const user = await openApp('/conversations')
    await user.press(await screen.findByRole('button', { name: /^Fechamento fiscal/ }))
    expect(await screen.findByText('Vou procurar.')).toBeOnTheScreen()
    await waitFor(() => expect(calls.find((c) => c.path === '/notifications/read-by-task')?.body).toEqual({ taskId: 't-1' }))
    await user.press(screen.getByRole('button', { name: 'Voltar' }))
    expect(await screen.findByRole('button', { name: 'Conversas' })).toBeOnTheScreen()
  })

  it('a message that arrives while it is open shows up by itself, and is read too', async () => {
    unread = 0
    const calls = server()
    await openApp(TALK)
    await screen.findByText('Vou procurar.')
    const before = calls.filter((c) => c.path === '/notifications/read-by-task').length
    messages = [...messages, office('m-3', 'Achou?')]
    await act(async () => { await jest.advanceTimersByTimeAsync(20_000) })
    expect(await screen.findByText('Achou?')).toBeOnTheScreen()
    await waitFor(() => expect(calls.filter((c) => c.path === '/notifications/read-by-task').length).toBe(before + 1))
  })

  it('sending shows the message and clears the field; an empty one goes nowhere', async () => {
    const calls = server()
    const user = await openApp(TALK)
    const field = await screen.findByLabelText('Mensagem')
    await fireEvent.changeText(field, '   ')
    await user.press(screen.getByRole('button', { name: 'Enviar' }))
    expect(sent(calls)).toEqual([])
    await fireEvent.changeText(field, ' Achei a nota. ')
    await user.press(screen.getByRole('button', { name: 'Enviar' }))
    expect(await screen.findByText('Achei a nota.')).toBeOnTheScreen()
    expect(sent(calls)).toEqual([{ content: 'Achei a nota.' }])
    expect(field).toHaveDisplayValue('')
  })

  it('the answer got lost but the message arrived: not offered to be sent again', async () => {
    server((c) => {
      if (c.method !== 'POST' || !c.path.endsWith('/comments')) return undefined
      messages = [...messages, mine('m-9', 'Vou procurar.')]
      throw new Error('offline')
    })
    const user = await openApp(TALK)
    const field = await screen.findByLabelText('Mensagem')
    await fireEvent.changeText(field, 'Vou procurar.')
    await user.press(screen.getByRole('button', { name: 'Enviar' }))
    await waitFor(() => expect(field).toHaveDisplayValue(''))
    expect(screen.getAllByText('Vou procurar.')).toHaveLength(2)
    expect(screen.queryByText(/Sem resposta/)).toBeNull()
  })

  it('the server failed after writing it: not offered to be sent again either', async () => {
    server((c) => {
      if (c.method !== 'POST' || !c.path.endsWith('/comments')) return undefined
      messages = [...messages, mine('m-9', 'Achei.')]
      return { status: 502, body: '<html>' }
    })
    const user = await openApp(TALK)
    const field = await screen.findByLabelText('Mensagem')
    await screen.findByText('Vou procurar.')
    await fireEvent.changeText(field, 'Achei.')
    await user.press(screen.getByRole('button', { name: 'Enviar' }))
    await waitFor(() => expect(field).toHaveDisplayValue(''))
  })

  it('sent before the messages were there: an old one with the same words does not count as this one', async () => {
    let loaded = false
    server((c) => {
      if (c.path !== '/tasks/t-1/comments') return undefined
      if (c.method === 'POST') { loaded = true; throw new Error('offline') }
      return loaded ? undefined : new Promise(() => {})
    })
    const user = await openApp(TALK)
    const field = await screen.findByLabelText('Mensagem')
    await fireEvent.changeText(field, 'Vou procurar.')
    await user.press(screen.getByRole('button', { name: 'Enviar' }))
    expect(await screen.findByText(/Sem resposta do Tramita/)).toBeOnTheScreen()
    expect(field).toHaveDisplayValue('Vou procurar.')
  })

  it('a new conversation reaches the tab by itself', async () => {
    unread = 0
    const calls = server()
    await openApp('/')
    await waitFor(() => expect(calls.some((c) => c.path.startsWith('/portal/conversations'))).toBe(true))
    await act(async () => { await jest.advanceTimersByTimeAsync(100) })
    expect(screen.getByRole('button', { name: 'Conversas' })).toBeOnTheScreen()
    unread = 1
    await act(async () => { await jest.advanceTimersByTimeAsync(61_000) })
    expect(await screen.findByRole('button', { name: 'Conversas, 1 não lida' })).toBeOnTheScreen()
  })

  it('the pull indicator is only for who pulled, not for what refreshes by itself', async () => {
    let hold = false
    server((c) => (hold && c.path.startsWith('/portal/conversations') ? new Promise(() => {}) : undefined))
    await openApp('/conversations')
    await screen.findByText('Fechamento fiscal')
    const pull = () => screen.getByTestId('conversations').props.refreshControl.props
    hold = true
    await act(async () => { await jest.advanceTimersByTimeAsync(61_000) })
    expect(pull().refreshing).toBe(false)
    await act(async () => { pull().onRefresh() })
    expect(pull().refreshing).toBe(true)
  })

  it('could not be marked as read: goes on counted as unread', async () => {
    server((c) => (c.path === '/notifications/read-by-task' ? { status: 500 } : undefined))
    const user = await openApp('/conversations')
    await user.press(await screen.findByRole('button', { name: /^Fechamento fiscal/ }))
    await screen.findByText('Vou procurar.')
    await user.press(screen.getByRole('button', { name: 'Voltar' }))
    expect(await screen.findByRole('button', { name: 'Conversas, 1 não lida' })).toBeOnTheScreen()
  })

  it('stops asking while the app is away', async () => {
    const calls = server()
    await openApp(TALK)
    await screen.findByText('Vou procurar.')
    await say('background')
    const before = calls.length
    await act(async () => { await jest.advanceTimersByTimeAsync(180_000) })
    expect(calls.length).toBe(before)
    await say('active')
  })

  it('behind the lock nothing is read', async () => {
    vault.set('tramita.lock', 'on')
    unread = 0
    const calls = server()
    const user = await openApp(TALK)
    await screen.findByText('Vou procurar.')
    await say('background')
    messages = [...messages, office('m-3', 'Achou?')]
    unread = 1
    await act(async () => { jest.setSystemTime(Date.now() + 70_000) })
    jest.mocked(LocalAuthentication.authenticateAsync).mockResolvedValueOnce({ success: false, error: 'user_cancel' })
    const before = reads(calls)
    await say('active')
    await act(async () => { await jest.advanceTimersByTimeAsync(130_000) })
    expect(screen.getByText('O Tramita está bloqueado')).toBeOnTheScreen()
    expect(reads(calls)).toBe(before)
    await user.press(screen.getByRole('button', { name: 'Desbloquear' }))
    await waitFor(() => expect(reads(calls)).toBeGreaterThan(before))
    expect(await screen.findByText('Achou?')).toBeOnTheScreen()
  })

  it('no longer available: says so, with nowhere to write', async () => {
    server((c) => (c.path === '/tasks/t-1/comments' ? { status: 404, body: { message: 'Tarefa não encontrada' } } : undefined))
    await openApp(TALK)
    expect(await screen.findByText('Esta conversa não está mais disponível.')).toBeOnTheScreen()
    expect(screen.queryByLabelText('Mensagem')).toBeNull()
  })

  it('the messages came but the rest did not: says so', async () => {
    server((c) => (c.path.startsWith('/portal/conversations') ? { status: 403, body: { message: 'Sem acesso agora.' } } : undefined))
    await openApp(TALK)
    expect(await screen.findByText('Vou procurar.')).toBeOnTheScreen()
    expect(await screen.findByText('Sem acesso agora.')).toBeOnTheScreen()
  })

  it('a strange link does not break the screen', async () => {
    const calls = server()
    const user = await openApp(`${TALK}&draft=um&draft=dois`)
    await screen.findByText('Vou procurar.')
    await user.press(screen.getByRole('button', { name: 'Enviar' }))
    expect(sent(calls)).toEqual([])
  })

  it('it did not go: the text stays, with the reason', async () => {
    server((c) => { if (c.method === 'POST' && c.path.endsWith('/comments')) throw new Error('offline'); return undefined })
    const user = await openApp(TALK)
    const field = await screen.findByLabelText('Mensagem')
    // The same words were already there: that one is not this one
    await fireEvent.changeText(field, 'Vou procurar.')
    await user.press(screen.getByRole('button', { name: 'Enviar' }))
    expect(await screen.findByText(/Sem resposta do Tramita/)).toBeOnTheScreen()
    expect(field).toHaveDisplayValue('Vou procurar.')
  })

  it('leaving in the middle keeps the text; what was sent does not come back', async () => {
    server()
    const user = await openApp(TALK)
    await fireEvent.changeText(await screen.findByLabelText('Mensagem'), 'Segue o que')
    await act(async () => { router.dismissTo('/') })
    await act(async () => { router.push(TALK) })
    expect((await screen.findByLabelText('Mensagem')).props.value).toBe('Segue o que')
    await user.press(screen.getByRole('button', { name: 'Enviar' }))
    await waitFor(() => expect(screen.getByLabelText('Mensagem').props.value).toBe(''))
    await act(async () => { router.dismissTo('/') })
    await act(async () => { router.push(TALK) })
    expect((await screen.findByLabelText('Mensagem')).props.value).toBe('')
  })

  it('leaving while it is being sent: coming back does not offer to send it again', async () => {
    let answer: () => void = () => undefined
    const calls = server((c) => (c.method === 'POST' && c.path.endsWith('/comments') ? new Promise((ok) => { answer = () => { messages = [...messages, mine('new', 'Segue')]; ok({ status: 201, body: {} }) } }) : undefined))
    const user = await openApp(TALK)
    await fireEvent.changeText(await screen.findByLabelText('Mensagem'), 'Segue')
    await user.press(screen.getByRole('button', { name: 'Enviar' }))
    await act(async () => { router.dismissTo('/') })
    await act(async () => { router.push(TALK) })
    expect(await screen.findByRole('button', { name: 'Enviar' })).toBeDisabled()
    await act(async () => { answer() })
    await waitFor(() => expect(screen.getByLabelText('Mensagem').props.value).toBe(''))
    expect(sent(calls)).toHaveLength(1)
  })

  it('only the messages of the company can be removed, after asking', async () => {
    const calls = server()
    const user = await openApp(TALK)
    await screen.findByText('Vou procurar.')
    jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => { buttons?.find((b) => b.text === 'Remover')?.onPress?.() })
    expect(screen.getAllByRole('button', { name: /^Remover mensagem/ })).toHaveLength(1)
    await user.press(screen.getByRole('button', { name: 'Remover mensagem: Vou procurar.' }))
    expect(await screen.findByText('Mensagem removida')).toBeOnTheScreen()
    expect(calls.some((c) => c.method === 'DELETE' && c.path === '/comments/m-2')).toBe(true)
  })

  it('a request talks through its own address', async () => {
    const calls = server((c) => {
      if (c.path.startsWith('/portal/conversations')) return { status: 200, body: { items: [{ ...ASK, unread: 1 }], hasMore: false } }
      return c.path === '/requests/r-1/comments' ? { status: 200, body: [office('x', 'Qual a data?')] } : undefined
    })
    await openApp('/conversation/r-1?kind=request&clientId=c-1')
    expect(await screen.findByText('Qual a data?')).toBeOnTheScreen()
    expect(await screen.findByText('Admissão de funcionário')).toBeOnTheScreen()
    await waitFor(() => expect(calls.some((c) => c.path === '/notifications/read-by-request')).toBe(true))
  })
})

describe('pedir guia atualizada', () => {
  it('opens the conversation of that company with the text ready, sent only by the person', async () => {
    const calls = server()
    const user = await openApp('/document/g-1')
    await user.press(await screen.findByRole('button', { name: 'Pedir guia atualizada' }))
    expect(await screen.findByLabelText('Mensagem')).toHaveDisplayValue('A guia "DAS de novembro" venceu em 21/12/2020. Pode enviar uma atualizada?')
    expect(sent(calls)).toEqual([])
    const asked = calls.filter((c) => c.path.startsWith('/portal/conversations') && c.path.includes('taskId=t-1'))
    expect(asked.at(-1)?.path).toContain('clientId=c-9')
  })

  it('a guide still in time asks without saying it is late', async () => {
    server((c) => (c.path === '/portal/protocols/g-1' ? { status: 200, body: { ...GUIDE, dueDate: '2999-12-21T00:00:00.000Z' } } : undefined))
    const user = await openApp('/document/g-1')
    await user.press(await screen.findByRole('button', { name: 'Pedir guia atualizada' }))
    expect(await screen.findByLabelText('Mensagem')).toHaveDisplayValue('Pode enviar a guia "DAS de novembro" atualizada?')
  })

  it('without a conversation the client may open, there is no button', async () => {
    server((c) => (c.path === '/portal/protocols/g-1' ? { status: 200, body: { ...GUIDE, conversationTaskId: null } } : undefined))
    await openApp('/document/g-1')
    await screen.findByText('Venceu em 21/12/2020')
    expect(screen.queryByRole('button', { name: 'Pedir guia atualizada' })).toBeNull()
  })
})
