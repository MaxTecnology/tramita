import { act, fireEvent, screen, userEvent, waitFor } from '@testing-library/react-native'
import { router } from 'expo-router'
import { renderRouter } from 'expo-router/testing-library'
import { Alert, AppState } from 'react-native'
import * as Notifications from 'expo-notifications'
import { getState, load, signIn, signOut } from '@/lib/session'
import { answerWith, files, loginAnswer, vault, type Call } from '@/test/helpers'

jest.setTimeout(20_000)
jest.mock('expo-local-authentication', () => ({ authenticateAsync: jest.fn(async () => ({ success: true })) }))
jest.mock('expo-font', () => ({ ...jest.requireActual('expo-font'), useFonts: () => [true, null] }))

const TOKEN = 'ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]'
const permission = (granted: boolean, canAskAgain = true) => {
  for (const ask of [Notifications.getPermissionsAsync, Notifications.requestPermissionsAsync]) {
    jest.mocked(ask).mockResolvedValue({ granted, canAskAgain } as Notifications.NotificationPermissionsStatus)
  }
}
const names: Record<string, string> = { a: 'Horizonte', b: 'Meridiano' }

function portal(call: Call): { status: number; body?: unknown } {
  if (call.path === '/portal/clients') return { status: 200, body: [{ id: 'c', name: call.token?.endsWith('b') ? 'Ana Ribeiro ME' : 'Padaria Central Ltda' }] }
  if (call.path.startsWith('/portal/home')) return { status: 200, body: { todo: [], newDocuments: [] } }
  if (call.path === '/portal/office') return { status: 200, body: { name: 'Contabilidade', logoUrl: null } }
  if (call.path.startsWith('/auth/app/version')) return { status: 200, body: { supported: true, minimumVersion: null } }
  if (call.path === '/auth/app/refresh') {
    const id = String(call.body?.refreshToken).split('-')[1]
    return { status: 200, body: { accessToken: `access-${id}`, refreshToken: `refresh-${id}-new` } }
  }
  return { status: 204 }
}
const shown = (accountId: string) => ({ request: { identifier: `n-${accountId}`, content: { data: { accountId } } } }) as unknown as Notifications.Notification
const registrations = (calls: Call[]) => calls.filter((c) => c.path === '/auth/app/push').map((c) => c.body)

const drain = () => act(async () => { await jest.advanceTimersByTimeAsync(20_000) })
// The person had already said yes
const chosen = (choice: 'on' | 'off' = 'on') => vault.set('tramita.push', choice)

async function openApp(...ids: string[]) {
  files.add('document/installed')
  vault.set('tramita.accounts', JSON.stringify({ accounts: ids.map((id) => ({ id, name: 'Ana Ribeiro', orgName: names[id] })), activeId: ids[0] }))
  for (const id of ids) vault.set(`tramita.token.${id}`, `refresh-${id}`)
  await load()
  await renderRouter('./src/app', { initialUrl: '/' })
  await screen.findByText('Tudo em dia')
  return userEvent.setup()
}
const comeBack = () => act(async () => {
  for (const [name, listener] of jest.mocked(AppState.addEventListener).mock.calls) if (name === 'change') (listener as (s: string) => void)('active')
})

beforeEach(() => {
  jest.useFakeTimers()
  vault.clear()
  files.clear()
  jest.clearAllMocks()
  jest.mocked(Notifications.useLastNotificationResponse).mockReturnValue(null)
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: () => undefined } as ReturnType<typeof AppState.addEventListener>)
})
afterEach(async () => {
  answerWith(() => ({ status: 204 }))
  await act(async () => { for (const { id } of [...getState().accounts]) await signOut(id) })
  jest.useRealTimers()
})

describe('notificações', () => {
  it('asked first in the app, then by the phone, and every office is registered', async () => {
    permission(false)
    const calls = answerWith(portal)
    const user = await openApp('a', 'b')
    expect(await screen.findByText('Quer receber os avisos neste celular?')).toBeOnTheScreen()
    expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled()
    permission(true)
    await user.press(screen.getByRole('button', { name: 'Ativar notificações' }))
    await waitFor(() => expect(registrations(calls)).toEqual([{ pushToken: TOKEN, refreshTokens: ['refresh-a-new', 'refresh-b-new'] }]))
    expect(screen.queryByText('Quer receber os avisos neste celular?')).toBeNull()
  })

  it('"not now" is respected, and can be changed in Mais', async () => {
    permission(false)
    const calls = answerWith(portal)
    const user = await openApp('a')
    await user.press(await screen.findByRole('button', { name: 'Agora não' }))
    await waitFor(() => expect(screen.queryByText('Quer receber os avisos neste celular?')).toBeNull())
    expect(registrations(calls)).toEqual([])
    permission(true)
    await user.press(screen.getByRole('button', { name: /^Mais/ }))
    expect(await screen.findByLabelText('Notificações')).toHaveProp('value', false)
    await fireEvent(screen.getByLabelText('Notificações'), 'valueChange', true)
    await waitFor(() => expect(registrations(calls)).toHaveLength(1))
  })

  it('without internet at the opening: registers when the person comes back', async () => {
    permission(true)
    chosen()
    let failing = true
    const calls = answerWith((call) => (call.path === '/auth/app/push' && failing ? { status: 503 } : portal(call)))
    await openApp('a')
    await waitFor(() => expect(registrations(calls)).toHaveLength(1))
    failing = false
    await comeBack()
    await waitFor(() => expect(registrations(calls)).toHaveLength(2))
    await comeBack()
    expect(registrations(calls)).toHaveLength(2)
  })

  it('one office could not renew: nobody is registered, or it would be turned off', async () => {
    permission(true)
    chosen()
    const calls = answerWith((call) => (call.path === '/auth/app/refresh' && call.body?.refreshToken === 'refresh-b' ? { status: 503 } : portal(call)))
    await openApp('a', 'b')
    await drain()
    expect(calls.some((c) => c.body?.refreshToken === 'refresh-b')).toBe(true)
    expect(registrations(calls)).toEqual([])
  })

  it('turned off by the person: only after the server knows', async () => {
    permission(true)
    chosen()
    let failing = false
    const calls = answerWith((call) => (call.path === '/auth/app/push' && failing ? { status: 503 } : portal(call)))
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
    const user = await openApp('a')
    await waitFor(() => expect(registrations(calls)).toHaveLength(1))
    await user.press(screen.getByRole('button', { name: /^Mais/ }))
    const flip = () => fireEvent(screen.getByLabelText('Notificações'), 'valueChange', false)
    await screen.findByLabelText('Notificações')
    failing = true
    await flip()
    await waitFor(() => expect(alert).toHaveBeenCalledWith('Não foi possível mudar', expect.any(String)))
    expect(screen.getByLabelText('Notificações')).toHaveProp('value', true)
    failing = false
    await flip()
    await waitFor(() => expect(screen.getByLabelText('Notificações')).toHaveProp('value', false))
    expect(registrations(calls).at(-1)).toMatchObject({ pushToken: null })
  })

  it('allowed in the phone but turned off here: leaving and entering again does not turn it on', async () => {
    permission(true)
    chosen('off')
    const calls = answerWith((call) => (call.path === '/auth/app/login' ? loginAnswer('a', 'Horizonte') : portal(call)))
    await openApp('a')
    await act(async () => { await signOut('a') })
    await act(async () => { await signIn('ana@exemplo.com.br', 'senha') })
    await act(async () => { router.replace('/') }) // as the sign-in screen does
    await drain()
    expect(registrations(calls)).toEqual([])
    expect(await screen.findByText('Quer receber os avisos neste celular?')).toBeOnTheScreen()
  })

  it('entering again in the same office registers the new session', async () => {
    permission(true)
    chosen()
    const calls = answerWith((call) => (call.path === '/auth/app/login' ? { status: 200, body: { ...loginAnswer('a', 'Horizonte').body, refreshToken: 'refresh-a-again' } } : portal(call)))
    await openApp('a')
    await waitFor(() => expect(registrations(calls)).toHaveLength(1))
    await act(async () => { await signIn('ana@exemplo.com.br', 'senha') })
    await waitFor(() => expect(registrations(calls).at(-1)).toMatchObject({ refreshTokens: ['refresh-a-again'] }))
  })

  it('leaving one office registers only the ones that stay', async () => {
    permission(true)
    chosen()
    const calls = answerWith(portal)
    await openApp('a', 'b')
    await waitFor(() => expect(registrations(calls)).toHaveLength(1))
    await act(async () => { await signOut('a') })
    await waitFor(() => expect(registrations(calls).at(-1)).toEqual({ pushToken: TOKEN, refreshTokens: ['refresh-b-new'] }))
  })

  it('blocked in the settings of the phone: the switch says so when the person comes back', async () => {
    permission(true)
    chosen()
    const calls = answerWith(portal)
    const user = await openApp('a')
    await waitFor(() => expect(registrations(calls)).toHaveLength(1))
    await user.press(screen.getByRole('button', { name: /^Mais/ }))
    await screen.findByLabelText('Notificações')
    permission(false, false)
    await comeBack()
    expect(await screen.findByText('Bloqueadas nos ajustes do celular')).toBeOnTheScreen()
  })

  it('a phone that never answers does not hold the next change', async () => {
    permission(true)
    chosen()
    jest.mocked(Notifications.getExpoPushTokenAsync).mockReturnValueOnce(new Promise(() => {}))
    const calls = answerWith(portal)
    await openApp('a')
    await drain()
    await comeBack()
    await waitFor(() => expect(registrations(calls)).toHaveLength(1))
  })

  it('the last one to leave takes the notices along: the phone stops and nothing stays on its screen', async () => {
    permission(true)
    chosen()
    answerWith(portal)
    await openApp('a')
    jest.mocked(Notifications.getPresentedNotificationsAsync).mockResolvedValueOnce([shown('a'), { request: { identifier: 'n-unknown', content: { data: {} } } } as unknown as Notifications.Notification])
    await act(async () => { await signOut('a') })
    await waitFor(() => expect(Notifications.unregisterForNotificationsAsync).toHaveBeenCalled())
    expect(jest.mocked(Notifications.dismissNotificationAsync).mock.calls).toEqual([['n-a']])
    expect(vault.has('tramita.push')).toBe(false)
  })
})

describe('sair com o celular falhando', () => {
  it('opened again with nobody in it: tries once more to stop the phone', async () => {
    answerWith(portal)
    files.add('document/installed')
    await load()
    await renderRouter('./src/app', { initialUrl: '/' })
    await waitFor(() => expect(Notifications.unregisterForNotificationsAsync).toHaveBeenCalledTimes(1))
    await comeBack()
    await waitFor(() => expect(Notifications.unregisterForNotificationsAsync).toHaveBeenCalledTimes(2))
  })

  it('a notice of who left that arrived later goes away when the app is opened', async () => {
    jest.mocked(Notifications.getPresentedNotificationsAsync).mockResolvedValueOnce([shown('a'), shown('gone')])
    answerWith(portal)
    await openApp('a')
    await waitFor(() => expect(jest.mocked(Notifications.dismissNotificationAsync).mock.calls).toEqual([['n-gone']]))
  })

  it('a permission that cannot be read does not keep the phone receiving', async () => {
    permission(true)
    chosen()
    const calls = answerWith(portal)
    await openApp('a')
    await waitFor(() => expect(registrations(calls)).toHaveLength(1))
    jest.mocked(Notifications.getPermissionsAsync).mockRejectedValue(new Error('phone'))
    await act(async () => { await signOut('a') })
    await waitFor(() => expect(Notifications.unregisterForNotificationsAsync).toHaveBeenCalled())
  })
})

describe('tocar no aviso', () => {
  const tapped = (accountId: unknown) => {
    const response = { notification: { request: { identifier: 'n', content: { data: { accountId, link: '/portal/home' } } } } } as unknown as Notifications.NotificationResponse
    jest.mocked(Notifications.useLastNotificationResponse).mockReturnValue(response)
  }

  it('opens the office it came from', async () => {
    answerWith(portal)
    tapped('b')
    await openApp('a', 'b')
    expect(await screen.findByText('Ana Ribeiro ME')).toBeOnTheScreen()
    expect(getState().activeId).toBe('b')
    expect(Notifications.clearLastNotificationResponse).toHaveBeenCalled()
  })

  it.each([['an office no longer here', 'gone'], ['something that is not a notice of ours', 7]])('%s changes nothing', async (_name, id) => {
    answerWith(portal)
    tapped(id)
    await openApp('a', 'b')
    expect(getState().activeId).toBe('a')
  })
})
