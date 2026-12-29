import { act, screen, userEvent, waitFor } from '@testing-library/react-native'
import { router } from 'expo-router'
import { renderRouter } from 'expo-router/testing-library'
import { Alert, AppState } from 'react-native'
import * as LocalAuthentication from 'expo-local-authentication'
import * as Notifications from 'expo-notifications'
import { getState, load, signOut } from '@/lib/session'
import { answerWith, files, vault, type Call } from '@/test/helpers'

jest.setTimeout(20_000)
jest.mock('expo-local-authentication', () => ({ authenticateAsync: jest.fn(async () => ({ success: true })) }))
jest.mock('expo-font', () => ({ ...jest.requireActual('expo-font'), useFonts: () => [true, null] }))

const notice = (id: string, over: object = {}) => ({
  id, type: 'DOCUMENT_RECEIVED', title: `Aviso ${id}`, body: 'Apuração', link: '/portal/documents/p-1', clientId: 'c-1', taskId: null as string | null, requestId: null as string | null,
  readAt: null as string | null, createdAt: '2026-12-28T12:00:00.000Z', ...over,
})
const TALK = { kind: 'task', id: 't-1', title: 'DAS de novembro', departmentName: 'Fiscal', competence: '2026-11', process: null, unread: 0, link: '/portal/send?competence=2026-11&task=t-1', lastMessage: null }
let notices: ReturnType<typeof notice>[]
let companies: { id: string; name: string }[]
type Answer = { status: number; body?: unknown }
const server = (over: (call: Call) => Answer | Promise<Answer> | undefined = () => undefined) => answerWith((call) => {
  const special = over(call)
  if (special) return special
  const url = new URL(call.path, 'http://api.test')
  if (url.pathname === '/notifications/unread-count') return { status: 200, body: { count: notices.filter((n) => !n.readAt).length } }
  if (url.pathname === '/notifications/read-all') { notices = notices.map((n) => ({ ...n, readAt: 'now' })); return { status: 200, body: { count: 1 } } }
  const mark = /^\/notifications\/([\w-]+)\/(read|unread)$/.exec(url.pathname)
  if (mark) { notices = notices.map((n) => (n.id === mark[1] ? { ...n, readAt: mark[2] === 'read' ? 'now' : null } : n)); return { status: 200, body: { ok: true } } }
  if (url.pathname === '/notifications') {
    const status = url.searchParams.get('status')
    return { status: 200, body: { items: notices.filter((n) => (status === 'unread' ? !n.readAt : status === 'read' ? n.readAt : true)), nextCursor: null } }
  }
  if (call.path === '/portal/clients') return { status: 200, body: companies }
  if (call.path.startsWith('/portal/home')) return { status: 200, body: { todo: [], newDocuments: [], documentsToSendInProcesses: 0 } }
  if (call.path === '/portal/office') return { status: 200, body: { name: 'Horizonte', logoUrl: null } }
  if (call.path.startsWith('/portal/conversations')) return { status: 200, body: { items: [TALK], hasMore: false } }
  if (url.pathname === '/portal/document-requests/months') return { status: 200, body: [{ competence: '2026-12', pending: 1 }, { competence: '2026-11', pending: 2 }] }
  if (url.pathname === '/portal/document-requests') return { status: 200, body: { tasks: ['t-0', 't-1'].map((id) => ({ taskId: id, title: `Tarefa ${id}`, departmentName: 'Fiscal', closed: false, unreadMessages: 0, requests: [], approvals: [] })) } }
  if (call.path === '/tasks/t-1/comments' && call.method === 'GET') return { status: 200, body: [] }
  if (call.path.startsWith('/portal/requests?')) return { status: 200, body: [] }
  if (call.path.startsWith('/auth/app/version')) return { status: 200, body: { supported: true, minimumVersion: null } }
  if (call.path === '/auth/app/refresh') return { status: 200, body: { accessToken: `access-${String(call.body?.refreshToken).split('-')[1]}`, refreshToken: String(call.body?.refreshToken) } }
  return { status: 404, body: { message: 'Não encontrado' } }
})
const OFFICES: Record<string, string> = { a: 'Horizonte', b: 'Meridiano' }
async function openApp(initialUrl: string, ids = ['a'], companyId?: string) {
  files.add('document/installed')
  vault.set('tramita.accounts', JSON.stringify({ accounts: ids.map((id) => ({ id, name: 'Ana Ribeiro', orgName: OFFICES[id], companyId })), activeId: 'a' }))
  for (const id of ids) vault.set(`tramita.token.${id}`, `refresh-${id}`)
  await load()
  const app = await renderRouter('./src/app', { initialUrl })
  return { user: userEvent.setup({ advanceTimers: jest.advanceTimersByTime }), app }
}
const marks = (calls: Call[]) => calls.filter((c) => c.method === 'POST' && c.path.startsWith('/notifications/')).map((c) => c.path)
const open = (title: string) => screen.findByRole('button', { name: new RegExp(`^${title}`) })

beforeEach(() => {
  jest.useFakeTimers({ now: new Date(2026, 11, 28, 14, 0) })
  vault.clear()
  files.clear()
  notices = [notice('1'), notice('2', { readAt: '2026-12-28T13:00:00.000Z' })]
  companies = [{ id: 'c-1', name: 'Padaria Central Ltda' }, { id: 'c-2', name: 'Mercado Sol Ltda' }]
  jest.mocked(Notifications.useLastNotificationResponse).mockReturnValue(null)
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: () => undefined } as ReturnType<typeof AppState.addEventListener>)
})
afterEach(async () => {
  answerWith(() => ({ status: 204 }))
  await act(async () => { for (const { id } of [...getState().accounts]) await signOut(id) })
  jest.useRealTimers()
})

describe('lista de notificações', () => {
  it('the bell of the first screen says how many were not read, and opens the list', async () => {
    server()
    const { user } = await openApp('/')
    await user.press(await screen.findByRole('button', { name: 'Notificações, 1 não lida' }))
    expect(await screen.findByRole('header', { name: 'Notificações' })).toBeOnTheScreen()
    expect(await screen.findByRole('button', { name: /^Aviso 1, Apuração, Padaria Central Ltda, .*, não lida$/ })).toBeOnTheScreen()
    expect(screen.getByRole('button', { name: /^Aviso 2, Apuração, Padaria Central Ltda/ })).not.toHaveAccessibleName(/não lida/)
  })

  it('filters, and marks one and all as read', async () => {
    const calls = server()
    const { user } = await openApp('/notifications')
    await open('Aviso 1')
    await user.press(screen.getByRole('button', { name: 'Lidas' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Aviso 1/ })).toBeNull())
    await user.press(await screen.findByRole('button', { name: 'Marcar como não lida: Aviso 2' }))
    await user.press(await screen.findByRole('button', { name: 'Não lidas, 2' }))
    await user.press(await screen.findByRole('button', { name: 'Marcar como lida: Aviso 1' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Aviso 1/ })).toBeNull())
    await user.press(screen.getByRole('button', { name: 'Marcar todas como lidas' }))
    expect(await screen.findByText('Nenhuma notificação por aqui.')).toBeOnTheScreen()
    expect(marks(calls)).toEqual(['/notifications/2/unread', '/notifications/1/read', '/notifications/read-all'])
    expect(screen.queryByRole('button', { name: 'Marcar todas como lidas' })).toBeNull()
  })

  it('more than one page', async () => {
    const calls = server((c) => {
      if (!c.path.startsWith('/notifications?')) return undefined
      return { status: 200, body: c.path.includes('cursor=1') ? { items: [notice('9')], nextCursor: null } : { items: [notice('1')], nextCursor: '1' } }
    })
    const { user } = await openApp('/notifications')
    await user.press(await screen.findByRole('button', { name: 'Carregar mais' }))
    await open('Aviso 9')
    expect(screen.queryByRole('button', { name: 'Carregar mais' })).toBeNull()
    expect(calls.some((c) => c.path.includes('cursor=1'))).toBe(true)
  })

  it('marking fails: says so', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
    server((c) => (c.path.endsWith('/read') ? { status: 403, body: { message: 'Sem acesso.' } } : undefined))
    const { user } = await openApp('/notifications')
    await user.press(await screen.findByRole('button', { name: 'Marcar como lida: Aviso 1' }))
    await waitFor(() => expect(alert).toHaveBeenCalledWith('Não foi possível mudar', 'Sem acesso.'))
  })

  it.each([
    ['a document', {}, '/document/p-1'],
    ['a task of a process, in its tab', { type: 'DOCUMENT_REQUESTED', link: '/portal/board/b-1?task=t-1&tab=documents', taskId: 't-1' }, '/process/b-1/t-1?tab=documents'],
    ['a process', { type: 'TASK_CREATED', link: '/portal/board/b-1' }, '/process/b-1'],
    ['what was asked in a month', { type: 'DOCUMENT_REQUESTED', link: '/portal/send?competence=2026-11&task=t-1', taskId: 't-1' }, '/send'],
    ['a request', { type: 'REQUEST_STATUS', link: '/portal/requests?request=q-1', requestId: 'q-1' }, '/requests?request=q-1'],
    ['a message about a task', { type: 'TASK_COMMENT', link: '/portal/send?competence=2026-11&task=t-1', taskId: 't-1' }, '/conversation/t-1?kind=task&clientId=c-1'],
    ['a message about a request', { type: 'REQUEST_COMMENT', link: '/portal/requests?request=q-1', requestId: 'q-1' }, '/conversation/q-1?kind=request&clientId=c-1'],
    ['the first screen', { link: '/portal/home' }, '/'],
    ['an address that is not of the portal', { link: 'https://evil.test/portal/documents/p-1' }, '/'],
  ])('opens %s', async (_name, over, address) => {
    notices = [notice('1', over)]
    const calls = server()
    const { user, app } = await openApp('/notifications')
    await user.press(await open('Aviso 1'))
    await waitFor(() => expect(app.getPathnameWithParams()).toBe(address))
    expect(marks(calls)).toContain('/notifications/1/read')
  })

  it('the month and the task of the notice are the ones on screen', async () => {
    notices = [notice('1', { type: 'DOCUMENT_REQUESTED', link: '/portal/send?competence=2026-11&task=t-1', taskId: 't-1' })]
    server()
    const { user } = await openApp('/notifications')
    await user.press(await open('Aviso 1'))
    expect(await screen.findByRole('button', { name: '11/2026, 2 pendentes', selected: true })).toBeOnTheScreen()
    expect((await screen.findAllByText(/^Tarefa t-/)).map((t) => t.props.children)).toEqual(['Tarefa t-1', 'Tarefa t-0'])
  })

  it('of another company: the app changes to it first', async () => {
    notices = [notice('1', { type: 'REQUEST_STATUS', link: '/portal/requests?request=q-1', clientId: 'c-2' })]
    const calls = server()
    const { user } = await openApp('/notifications')
    await user.press(await open('Aviso 1'))
    expect(await screen.findByText('Mercado Sol Ltda')).toBeOnTheScreen()
    expect(calls.some((c) => c.path === '/portal/requests?clientId=c-2')).toBe(true)
  })

  it('of a company given to the person just now: found, although the list on the phone is from before', async () => {
    const both = companies
    companies = both.slice(0, 1)
    notices = [notice('1', { type: 'REQUEST_STATUS', link: '/portal/requests?request=q-1', clientId: 'c-2' })]
    server()
    const { user } = await openApp('/notifications')
    await open('Aviso 1')
    companies = both
    await user.press(await open('Aviso 1'))
    expect(await screen.findByText('Mercado Sol Ltda')).toBeOnTheScreen()
  })

  it('of a company the person no longer has: stays in the one in use', async () => {
    notices = [notice('1', { type: 'REQUEST_STATUS', link: '/portal/requests?request=q-1', clientId: 'gone' })]
    server()
    const { user, app } = await openApp('/notifications', ['a'], 'c-2')
    await user.press(await open('Aviso 1'))
    await waitFor(() => expect(app.getPathname()).toBe('/requests'))
    expect(getState().accounts[0]?.companyId).toBe('c-2')
  })
})

describe('tocar no aviso do celular', () => {
  const tapped = (data: object) => {
    const response = { notification: { request: { identifier: 'n', content: { data } } } } as unknown as Notifications.NotificationResponse
    jest.mocked(Notifications.useLastNotificationResponse).mockReturnValue(response)
  }

  it('opens the item, in its office and company, and it is read', async () => {
    const calls = server()
    tapped({ accountId: 'b', notificationId: 'n-7', clientId: 'c-2', type: 'DOCUMENT_REQUESTED', link: '/portal/board/b-1?task=t-1&tab=documents', taskId: 't-1' })
    const { app } = await openApp('/', ['a', 'b'])
    await waitFor(() => expect(app.getPathnameWithParams()).toBe('/process/b-1/t-1?tab=documents'))
    expect(getState()).toMatchObject({ activeId: 'b' })
    expect(getState().accounts.map((a) => a.companyId)).toEqual([undefined, 'c-2'])
    expect(calls.find((c) => c.path === '/notifications/n-7/read')?.token).toBe('access-b')
  })

  it('a message opens the conversation', async () => {
    server()
    tapped({ accountId: 'a', notificationId: 'n-7', clientId: 'c-1', type: 'TASK_COMMENT_ADDED', link: '/portal/send?task=t-1', taskId: 't-1' })
    const { app } = await openApp('/')
    await waitFor(() => expect(app.getPathnameWithParams()).toBe('/conversation/t-1?kind=task&clientId=c-1'))
  })

  it('a company the person no longer has, before the list of companies is known: the choice stays', async () => {
    server()
    tapped({ accountId: 'a', notificationId: 'n-7', clientId: 'gone', link: '/portal/documents/p-1' })
    const { app } = await openApp('/', ['a'], 'c-2')
    await waitFor(() => expect(app.getPathname()).toBe('/document/p-1'))
    expect(getState().accounts[0]?.companyId).toBe('c-2')
  })

  it('with the app locked: nothing happens until the person unlocks it', async () => {
    vault.set('tramita.lock', 'on')
    const unlock = jest.mocked(LocalAuthentication.authenticateAsync)
    unlock.mockResolvedValue({ success: false, error: 'user_cancel' })
    const calls = server()
    tapped({ accountId: 'b', notificationId: 'n-7', clientId: 'c-1', link: '/portal/documents/p-1' })
    const { user, app } = await openApp('/', ['a', 'b'])
    await screen.findByText('O Tramita está bloqueado')
    await act(async () => { await jest.advanceTimersByTimeAsync(3000) })
    expect(getState().activeId).toBe('a')
    expect(marks(calls)).toEqual([])
    unlock.mockResolvedValue({ success: true })
    await user.press(screen.getByRole('button', { name: 'Desbloquear' }))
    await waitFor(() => expect(app.getPathname()).toBe('/document/p-1'))
    expect(app.getRouterState()?.routes.map((r) => r.name)).toEqual(['__root'])
    expect(marks(calls)).toEqual(['/notifications/n-7/read'])
  })

  it('what was open belongs to another office: going back leads to the first screen, not to it', async () => {
    server()
    tapped({ accountId: 'b', notificationId: 'n-7', clientId: 'c-1', link: '/portal/documents/p-1' })
    const { app } = await openApp('/document/of-a', ['a', 'b'])
    await waitFor(() => expect(app.getPathname()).toBe('/document/p-1'))
    await act(async () => { router.back() })
    expect(app.getPathname()).toBe('/')
  })

  it.each([['from before the company was sent', { link: '/portal/documents/p-1' }, '/document/p-1'], ['with nothing that can be opened', { link: 7, clientId: 3, notificationId: {} }, '/']])('one %s', async (_name, data, address) => {
    const calls = server()
    tapped({ accountId: 'a', ...data })
    const { app } = await openApp('/')
    await waitFor(() => expect(Notifications.clearLastNotificationResponse).toHaveBeenCalled())
    await waitFor(() => expect(app.getPathname()).toBe(address))
    expect(marks(calls)).toEqual([])
  })
})
