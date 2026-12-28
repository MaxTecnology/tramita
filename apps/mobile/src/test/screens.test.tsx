import { act, fireEvent, screen, userEvent, waitFor } from '@testing-library/react-native'
import { renderRouter } from 'expo-router/testing-library'
import { router } from 'expo-router'
import { Alert, AppState, BackHandler } from 'react-native'
import * as SecureStore from 'expo-secure-store'
import * as ScreenCapture from 'expo-screen-capture'
import * as LocalAuthentication from 'expo-local-authentication'
import { getState, load, signOut } from '@/lib/session'
import { answerWith, files, loginAnswer, refuseTheList, vault, type Call } from '@/test/helpers'

// The first one loads every screen
jest.setTimeout(20_000)

jest.mock('expo-local-authentication', () => ({ authenticateAsync: jest.fn(async () => ({ success: true })) }))
jest.mock('expo-font', () => ({ ...jest.requireActual('expo-font'), useFonts: () => [true, null] }))

const unlock = jest.mocked(LocalAuthentication.authenticateAsync)
const guide = { kind: 'guide', id: 'g', title: 'DAS de novembro', taskTitle: 'Fiscal', dueDate: '2020-12-21T00:00:00.000Z', amount: '1284.60', rejectionReason: null }
const office = { a: 'Horizonte', b: 'Meridiano' } as const
const owner = (call: Call) => (call.token?.endsWith('b') ? 'b' : 'a')

function portal(call: Call) {
  const id = owner(call)
  if (call.path === '/portal/clients') return { status: 200, body: [{ id: `c-${id}`, name: id === 'a' ? 'Padaria Central Ltda' : 'Ana Ribeiro ME' }] }
  if (call.path.startsWith('/portal/home')) return { status: 200, body: { todo: id === 'a' ? [guide] : [], newDocuments: [] } }
  if (call.path === '/portal/office') return { status: 200, body: { name: office[id], logoUrl: null } }
  if (call.path.startsWith('/auth/app/version')) return { status: 200, body: { supported: true, minimumVersion: null } }
  if (call.path === '/auth/app/refresh') {
    const user = String(call.body?.refreshToken).replace('refresh-', '')
    return { status: 200, body: { accessToken: `access-${user}`, refreshToken: `refresh-${user}` } }
  }
  return { status: 204 }
}

// Someone already signed in, in one office or in the two
function savedSessions(...ids: (keyof typeof office)[]) {
  files.add('document/installed')
  vault.set('tramita.accounts', JSON.stringify({ accounts: ids.map((id) => ({ id, name: 'Ana Ribeiro', orgName: office[id] })), activeId: ids[0] }))
  for (const id of ids) vault.set(`tramita.token.${id}`, `refresh-${id}`)
}

async function openApp() {
  await load()
  await renderRouter('./src/app', { initialUrl: '/' })
  return userEvent.setup()
}
// Answers the question on screen with the button of that name
const answerAlert = (name: string) => jest.spyOn(Alert, 'alert').mockImplementation((_title, _text, buttons) => { buttons?.find((b) => b.text === name)?.onPress?.() })
const comeBackAfter = async (ms: number, whileAway?: () => void) => {
  const listeners = jest.mocked(AppState.addEventListener).mock.calls.filter(([name]) => name === 'change').map(([, listener]) => listener)
  const say = (next: 'background' | 'active') => act(async () => {
    AppState.currentState = next
    for (const listener of listeners) (listener as (s: string) => void)(next)
  })
  await say('background')
  whileAway?.()
  await act(async () => { jest.setSystemTime(Date.now() + ms) })
  await say('active')
}

beforeEach(() => {
  jest.useFakeTimers()
  vault.clear()
  files.clear()
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: () => undefined } as ReturnType<typeof AppState.addEventListener>)
  unlock.mockResolvedValue({ success: true })
})
// The access tokens live in memory: gone with the session
afterEach(async () => {
  jest.mocked(BackHandler.addEventListener).mockRestore?.()
  answerWith(() => ({ status: 204 }))
  await act(async () => { for (const { id } of getState().accounts) await signOut(id) })
  jest.useRealTimers()
})

describe('entrar', () => {
  it('signs in and shows what waits for the client', async () => {
    answerWith((call) => (call.path === '/auth/app/login' ? loginAnswer('a', 'Horizonte') : portal(call)))
    const user = await openApp()
    await user.paste(await screen.findByLabelText('E-mail'), 'ana@exemplo.com.br')
    await user.paste(screen.getByLabelText('Senha'), 'senha')
    await user.press(screen.getByRole('button', { name: 'Entrar' }))
    expect(await screen.findByText('1 item espera você')).toBeOnTheScreen()
    expect(screen.getByText('Padaria Central Ltda')).toBeOnTheScreen()
    expect(screen.getByText('Venceu em 21/12, R$\u00a01.284,60')).toBeOnTheScreen()
  })

  it('a wrong password shows the answer of the API and keeps the e-mail typed', async () => {
    answerWith((call) => (call.path === '/auth/app/login' ? { status: 401, body: { message: 'E-mail ou senha incorretos' } } : portal(call)))
    const user = await openApp()
    await user.paste(await screen.findByLabelText('E-mail'), 'ana@exemplo.com.br')
    await user.paste(screen.getByLabelText('Senha'), 'errada')
    await user.press(screen.getByRole('button', { name: 'Entrar' }))
    expect(await screen.findByText('E-mail ou senha incorretos')).toBeOnTheScreen()
    expect(screen.getByLabelText('E-mail')).toHaveDisplayValue('ana@exemplo.com.br')
  })

  it('two offices: the person picks one', async () => {
    const accounts = [{ id: 'a', role: 'CLIENT', orgName: 'Horizonte' }, { id: 'b', role: 'CLIENT', orgName: 'Meridiano' }]
    answerWith((call) => {
      if (call.path === '/auth/app/login') return { status: 200, body: { choiceToken: 't', accounts } }
      return call.path === '/auth/app/login/office' ? loginAnswer('b', 'Meridiano') : portal(call)
    })
    const user = await openApp()
    await user.paste(await screen.findByLabelText('E-mail'), 'ana@exemplo.com.br')
    await user.paste(screen.getByLabelText('Senha'), 'senha')
    await user.press(screen.getByRole('button', { name: 'Entrar' }))
    await user.press(await screen.findByRole('button', { name: 'Meridiano' }))
    expect(await screen.findByText('Tudo em dia')).toBeOnTheScreen()
    expect(screen.getByText('Ana Ribeiro ME')).toBeOnTheScreen()
  })
})

describe('contabilidades', () => {
  it('switching shows nothing of the other office', async () => {
    savedSessions('a', 'b')
    answerWith(portal)
    const user = await openApp()
    expect(await screen.findByText('DAS de novembro')).toBeOnTheScreen()
    await user.press(screen.getByRole('button', { name: 'Trocar de contabilidade' }))
    await user.press(await screen.findByRole('button', { name: 'Meridiano, Ana Ribeiro' }))
    expect(await screen.findByText('Tudo em dia')).toBeOnTheScreen()
    expect(screen.queryByText('DAS de novembro')).toBeNull()
    expect(screen.queryByText('Padaria Central Ltda')).toBeNull()
  })

  it('entering another office leaves nothing behind to go back to', async () => {
    savedSessions('a')
    answerWith((call) => (call.path === '/auth/app/login' ? loginAnswer('b', 'Meridiano') : portal(call)))
    const user = await openApp()
    await screen.findByText('DAS de novembro')
    await user.press(screen.getByRole('button', { name: 'Trocar de contabilidade' }))
    await user.press(await screen.findByRole('button', { name: 'Entrar em outra contabilidade' }))
    await user.paste(await screen.findByLabelText('E-mail'), 'ana@exemplo.com.br')
    await user.paste(screen.getByLabelText('Senha'), 'senha')
    await user.press(screen.getByRole('button', { name: 'Entrar' }))
    expect(await screen.findByText('Tudo em dia')).toBeOnTheScreen()
    expect(router.canGoBack()).toBe(false)
  })

  it('a session that ended leads to the sign-in screen, saying why', async () => {
    savedSessions('a')
    answerWith((call) => (call.path === '/auth/app/refresh' ? { status: 401, body: { message: 'x' } } : portal(call)))
    await openApp()
    expect(await screen.findByText('Sua sessão na Horizonte terminou. Entre de novo.')).toBeOnTheScreen()
    expect(screen.getByLabelText('Senha')).toBeOnTheScreen()
  })
})

describe('trocar', () => {
  it('says so when the change could not be saved, and stays where it was', async () => {
    savedSessions('a', 'b')
    answerWith(portal)
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
    const user = await openApp()
    await screen.findByText('DAS de novembro')
    await user.press(screen.getByRole('button', { name: 'Trocar de contabilidade' }))
    jest.mocked(SecureStore.setItemAsync).mockRejectedValueOnce(new Error('keychain'))
    await user.press(await screen.findByRole('button', { name: /Meridiano/ }))
    await waitFor(() => expect(alert).toHaveBeenCalledWith('Não foi possível trocar', 'Tente de novo.'))
    expect(getState().activeId).toBe('a')
  })
})

describe('sair', () => {
  it('nothing of that access stays in memory', async () => {
    savedSessions('a')
    answerWith((call) => (call.path === '/auth/app/login' ? loginAnswer('a', 'Horizonte') : portal(call)))
    const user = await openApp()
    await screen.findByText('DAS de novembro')
    answerAlert('Sair')
    await user.press(screen.getByRole('button', { name: /^Mais/ }))
    await user.press(await screen.findByRole('button', { name: /^Sair/ }))
    await user.paste(await screen.findByLabelText('E-mail'), 'ana@exemplo.com.br')
    await user.paste(screen.getByLabelText('Senha'), 'senha')
    answerWith((call) => (call.path === '/auth/app/login' ? loginAnswer('a', 'Horizonte') : new Promise(() => {})))
    await user.press(screen.getByRole('button', { name: 'Entrar' }))
    expect(await screen.findByLabelText('Carregando')).toBeOnTheScreen()
    expect(screen.queryByText('DAS de novembro')).toBeNull()
  })
})

describe('sem conexão e versão antiga', () => {
  it('without internet the person stays signed in and can try again', async () => {
    savedSessions('a')
    let online = false
    answerWith((call) => { if (!online) throw new Error('offline'); return portal(call) })
    const user = await openApp()
    await act(async () => { await jest.advanceTimersByTimeAsync(10_000) })
    expect(await screen.findByText(/Confira a internet/)).toBeOnTheScreen()
    online = true
    await user.press(screen.getByRole('button', { name: 'Tentar de novo' }))
    expect(await screen.findByText('DAS de novembro')).toBeOnTheScreen()
  })

  it('a version that no longer works asks for the update', async () => {
    savedSessions('a')
    answerWith((call) => (call.path.startsWith('/auth/app/version') ? { status: 200, body: { supported: false, minimumVersion: '2.0.0' } } : portal(call)))
    await openApp()
    expect(await screen.findByText('Atualize o Tramita')).toBeOnTheScreen()
  })
})

describe('trava por biometria', () => {
  beforeEach(() => { savedSessions('a'); vault.set('tramita.lock', 'on'); answerWith(portal); answerAlert('Sair') })

  it('opens only after the biometrics', async () => {
    unlock.mockResolvedValue({ success: false, error: 'user_cancel' })
    const user = await openApp()
    expect(await screen.findByText('O Tramita está bloqueado')).toBeOnTheScreen()
    expect(screen.queryByText('DAS de novembro')).toBeNull()
    unlock.mockResolvedValue({ success: true })
    await user.press(screen.getByRole('button', { name: 'Desbloquear' }))
    expect(await screen.findByText('DAS de novembro')).toBeOnTheScreen()
  })

  it('locks again after one minute out, not before', async () => {
    await openApp()
    await screen.findByText('DAS de novembro')
    unlock.mockResolvedValue({ success: false, error: 'user_cancel' })
    await comeBackAfter(30_000)
    expect(screen.queryByText('O Tramita está bloqueado')).toBeNull()
    await comeBackAfter(60_000)
    expect(await screen.findByText('O Tramita está bloqueado')).toBeOnTheScreen()
  })

  it('a phone that lost its code never opens by itself: the way in is the password', async () => {
    unlock.mockResolvedValue({ success: false, error: 'not_enrolled' })
    const user = await openApp()
    expect(await screen.findByText('Este celular não tem mais bloqueio de tela')).toBeOnTheScreen()
    await user.press(screen.getByRole('button', { name: 'Sair e entrar com a senha' }))
    expect(await screen.findByLabelText('Senha')).toBeOnTheScreen()
    await waitFor(() => expect(vault.has('tramita.token.a')).toBe(false))
    // And it is not asked again at every opening from then on
    expect(vault.has('tramita.lock')).toBe(false)
  })

  it('the back button of Android does nothing while locked, and works again afterwards', async () => {
    const listen = jest.spyOn(BackHandler, 'addEventListener').mockImplementation(() => ({ remove: jest.fn() }))
    unlock.mockResolvedValue({ success: false, error: 'user_cancel' })
    const user = await openApp()
    await screen.findByText('O Tramita está bloqueado')
    const remove = listen.mock.results.at(-1)?.value.remove
    const pressBack = listen.mock.calls.at(-1)?.[1] as (() => unknown) | undefined
    expect(pressBack?.()).toBe(true)
    expect(remove).not.toHaveBeenCalled()
    unlock.mockResolvedValue({ success: true })
    await user.press(screen.getByRole('button', { name: 'Desbloquear' }))
    await screen.findByText('DAS de novembro')
    expect(remove).toHaveBeenCalled()
  })

  it('a failure to leave is not shown again the next time it locks', async () => {
    savedSessions('a', 'b')
    unlock.mockResolvedValue({ success: false, error: 'user_cancel' })
    const user = await openApp()
    await screen.findByText('O Tramita está bloqueado')
    refuseTheList()
    await user.press(screen.getByRole('button', { name: 'Sair e entrar com a senha' }))
    await screen.findByText(/Não foi possível sair/)
    unlock.mockResolvedValue({ success: true })
    await user.press(screen.getByRole('button', { name: 'Desbloquear' }))
    await waitFor(() => expect(screen.queryByText('O Tramita está bloqueado')).toBeNull())
    unlock.mockResolvedValue({ success: false, error: 'user_cancel' })
    await comeBackAfter(60_000)
    await screen.findByText('O Tramita está bloqueado')
    expect(screen.queryByText(/Não foi possível sair/)).toBeNull()
  })

  it('stays locked when leaving fails', async () => {
    unlock.mockResolvedValue({ success: false, error: 'user_cancel' })
    const user = await openApp()
    await screen.findByText('O Tramita está bloqueado')
    refuseTheList()
    await user.press(screen.getByRole('button', { name: 'Sair e entrar com a senha' }))
    expect(await screen.findByText(/Não foi possível sair/)).toBeOnTheScreen()
    expect(screen.queryByText('DAS de novembro')).toBeNull()
  })

  it('hides the screen the moment the app leaves the front, and in the list of open apps', async () => {
    await openApp()
    await screen.findByText('DAS de novembro')
    let seen: unknown = 'not asked'
    await comeBackAfter(1000, () => { seen = screen.queryByText('DAS de novembro') })
    expect(seen).toBeNull()
    expect(screen.getByText('DAS de novembro')).toBeOnTheScreen()
    expect(ScreenCapture.enableAppSwitcherProtectionAsync).toHaveBeenCalled()
  })

  it('the list of open apps hides the screen from the moment the lock is turned on, until it is turned off', async () => {
    vault.delete('tramita.lock')
    const user = await openApp()
    await screen.findByText('DAS de novembro')
    expect(ScreenCapture.enableAppSwitcherProtectionAsync).not.toHaveBeenCalled()
    await user.press(screen.getByRole('button', { name: /^Mais/ }))
    await fireEvent(await screen.findByRole('switch', { name: 'Entrar com biometria' }), 'valueChange', true)
    await waitFor(() => expect(ScreenCapture.enableAppSwitcherProtectionAsync).toHaveBeenCalled())
    jest.mocked(ScreenCapture.disableAppSwitcherProtectionAsync).mockClear()
    await fireEvent(screen.getByRole('switch', { name: 'Entrar com biometria' }), 'valueChange', false)
    await waitFor(() => expect(ScreenCapture.disableAppSwitcherProtectionAsync).toHaveBeenCalled())
  })

  it('opens the way in when the last session ends while locked', async () => {
    unlock.mockResolvedValue({ success: false, error: 'user_cancel' })
    await openApp()
    await screen.findByText('O Tramita está bloqueado')
    await act(async () => { await signOut('a') })
    expect(await screen.findByLabelText('Senha')).toBeOnTheScreen()
    expect(screen.queryByText('O Tramita está bloqueado')).toBeNull()
  })

  it('locks again even if the phone froze the app right as it left', async () => {
    await openApp()
    await screen.findByText('DAS de novembro')
    unlock.mockResolvedValue({ success: false, error: 'user_cancel' })
    jest.mocked(SecureStore.getItemAsync).mockImplementation(() => new Promise(() => {}))
    await comeBackAfter(60_000)
    jest.mocked(SecureStore.getItemAsync).mockImplementation(async (key) => vault.get(key) ?? null)
    expect(await screen.findByText('O Tramita está bloqueado')).toBeOnTheScreen()
  })

  it('unlocking goes back to the same screen, with what had been typed', async () => {
    const user = await openApp()
    await screen.findByText('DAS de novembro')
    await user.press(screen.getByRole('button', { name: 'Trocar de contabilidade' }))
    await user.press(await screen.findByRole('button', { name: 'Entrar em outra contabilidade' }))
    await user.paste(await screen.findByLabelText('E-mail'), 'ana@exemplo.com.br')
    await comeBackAfter(60_000)
    expect(await screen.findByLabelText('E-mail')).toHaveDisplayValue('ana@exemplo.com.br')
  })

  it('turning it off asks for the biometrics', async () => {
    const user = await openApp()
    await screen.findByText('DAS de novembro')
    await user.press(screen.getByRole('button', { name: /^Mais/ }))
    unlock.mockResolvedValue({ success: false, error: 'user_cancel' })
    await fireEvent(await screen.findByRole('switch', { name: 'Entrar com biometria' }), 'valueChange', false)
    await waitFor(() => expect(unlock).toHaveBeenCalledTimes(2))
    expect(vault.get('tramita.lock')).toBe('on')
    unlock.mockResolvedValue({ success: true })
    await fireEvent(screen.getByRole('switch', { name: 'Entrar com biometria' }), 'valueChange', false)
    await waitFor(() => expect(vault.has('tramita.lock')).toBe(false))
  })
})
