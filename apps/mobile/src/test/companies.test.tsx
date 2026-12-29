import { act, screen, userEvent } from '@testing-library/react-native'
import { renderRouter } from 'expo-router/testing-library'
import { Alert, AppState } from 'react-native'
import * as SecureStore from 'expo-secure-store'
import { chooseCompany, getState, load, signIn, signOut } from '@/lib/session'
import { answerWith, files, loginAnswer, vault, type Call } from '@/test/helpers'

// One access of the office may see more than one company of the client
jest.setTimeout(20_000)
jest.mock('expo-font', () => ({ ...jest.requireActual('expo-font'), useFonts: () => [true, null] }))

const guide = { kind: 'guide', id: 'g', title: 'DAS de novembro', taskTitle: 'Fiscal', dueDate: '2020-12-21T00:00:00.000Z', amount: '1284.60', rejectionReason: null }
const PADARIA = { id: 'c-1', name: 'Padaria Central Ltda' }
const MERCADO = { id: 'c-2', name: 'Mercado Sol Ltda' }

const portal = (companies = [PADARIA, MERCADO]) => (call: Call) => {
  if (call.path === '/portal/clients') return { status: 200, body: companies }
  if (call.path.startsWith('/portal/home')) return { status: 200, body: { todo: call.path.endsWith(MERCADO.id) ? [guide] : [], newDocuments: [] } }
  if (call.path === '/portal/office') return { status: 200, body: { name: 'Horizonte', logoUrl: null } }
  if (call.path.startsWith('/auth/app/version')) return { status: 200, body: { supported: true, minimumVersion: null } }
  if (call.path === '/auth/app/refresh') return { status: 200, body: { accessToken: 'access-a', refreshToken: 'refresh-a' } }
  return { status: 204 }
}

function savedSession(companyId?: string) {
  files.add('document/installed')
  vault.set('tramita.accounts', JSON.stringify({ accounts: [{ id: 'a', name: 'Ana Ribeiro', orgName: 'Horizonte', companyId }], activeId: 'a' }))
  vault.set('tramita.token.a', 'refresh-a')
}
async function openApp() {
  await load()
  await renderRouter('./src/app', { initialUrl: '/' })
  return userEvent.setup()
}

beforeEach(() => {
  jest.useFakeTimers()
  vault.clear()
  files.clear()
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: () => undefined } as ReturnType<typeof AppState.addEventListener>)
})
afterEach(async () => {
  answerWith(() => ({ status: 204 }))
  await act(async () => { for (const { id } of getState().accounts) await signOut(id) })
  jest.useRealTimers()
})

describe('empresas da mesma contabilidade', () => {
  it('nothing waiting in the one on screen, but something in another: says so instead of "all done"', async () => {
    savedSession()
    answerWith(portal())
    await openApp()
    expect(await screen.findByText('Mercado Sol Ltda: 1 item espera você')).toBeOnTheScreen()
    expect(screen.getByText('Nada nesta empresa')).toBeOnTheScreen()
    expect(screen.queryByText('Tudo em dia')).toBeNull()
  })

  it('switching shows the other one, and it is still there the next time the app opens', async () => {
    savedSession()
    answerWith(portal())
    const user = await openApp()
    await user.press(await screen.findByRole('button', { name: 'Padaria Central Ltda, trocar de empresa' }))
    await user.press(await screen.findByRole('button', { name: 'Mercado Sol Ltda, 1 item espera você' }))
    expect(await screen.findByText('DAS de novembro')).toBeOnTheScreen()
    expect(screen.getByText('1 item espera você')).toBeOnTheScreen()
    expect(JSON.parse(vault.get('tramita.accounts') ?? '{}').accounts[0].companyId).toBe(MERCADO.id)
    await act(async () => { await load() })
    expect(getState().accounts[0]?.companyId).toBe(MERCADO.id)
  })

  it('a company the person no longer has gives way to the first one', async () => {
    savedSession('c-gone')
    const calls = answerWith(portal())
    await openApp()
    expect(await screen.findByText('Padaria Central Ltda')).toBeOnTheScreen()
    expect(calls.some((c) => c.path.includes('c-gone'))).toBe(false)
  })

  it('only one company: nothing to switch', async () => {
    savedSession()
    answerWith(portal([PADARIA]))
    await openApp()
    expect(await screen.findByText('Tudo em dia')).toBeOnTheScreen()
    expect(screen.queryByRole('button', { name: /trocar de empresa/ })).toBeNull()
  })

  it('nothing waiting in any of them: all done', async () => {
    savedSession()
    answerWith((call) => (call.path.startsWith('/portal/home') ? { status: 200, body: { todo: [], newDocuments: [] } } : portal()(call)))
    await openApp()
    expect(await screen.findByText('Tudo em dia')).toBeOnTheScreen()
  })

  it('what waits in another one opens it with one tap', async () => {
    savedSession()
    answerWith(portal())
    const user = await openApp()
    await user.press(await screen.findByRole('button', { name: 'Mercado Sol Ltda: 1 item espera você' }))
    expect(await screen.findByText('DAS de novembro')).toBeOnTheScreen()
  })

  it('it was all done, and the count of another one fails when refreshed: no longer says so', async () => {
    savedSession()
    let fails = false
    answerWith((call) => {
      if (!call.path.startsWith('/portal/home')) return portal()(call)
      return fails && call.path.endsWith(MERCADO.id) ? { status: 403, body: { message: 'x' } } : { status: 200, body: { todo: [], newDocuments: [] } }
    })
    const user = await openApp()
    await screen.findByText('Tudo em dia')
    fails = true
    await act(async () => { screen.getByTestId('home').props.refreshControl.props.onRefresh() })
    expect(await screen.findByText('Não foi possível conferir a empresa Mercado Sol Ltda.')).toBeOnTheScreen()
    expect(screen.queryByText('Tudo em dia')).toBeNull()
    fails = false
    await user.press(screen.getByRole('button', { name: 'Tentar de novo' }))
    expect(await screen.findByText('Tudo em dia')).toBeOnTheScreen()
  })

  it('many companies: the first ones, and how many more', async () => {
    savedSession()
    const many = [PADARIA, ...Array.from({ length: 5 }, (_, i) => ({ id: `m-${i}`, name: `Loja ${i}` }))]
    answerWith((call) => (call.path.startsWith('/portal/home') ? { status: 200, body: { todo: call.path.includes('m-') ? [guide] : [], newDocuments: [] } } : portal(many)(call)))
    await openApp()
    expect(await screen.findByText('Mais 2 empresas com itens esperando você')).toBeOnTheScreen()
    expect(screen.getAllByText(/^Loja \d: 1 item/)).toHaveLength(3)
  })

  it('entering again keeps the company, and each office has its own', async () => {
    savedSession(MERCADO.id)
    answerWith((call) => (call.path === '/auth/app/login' ? loginAnswer(call.body?.email === 'b@exemplo.com.br' ? 'b' : 'a', 'Horizonte') : portal()(call)))
    await openApp()
    await act(async () => { await signIn('a@exemplo.com.br', 'x'); await signIn('b@exemplo.com.br', 'x'); await chooseCompany('b', PADARIA.id) })
    expect(getState().accounts.map((a) => [a.id, a.companyId])).toEqual([['a', MERCADO.id], ['b', PADARIA.id]])
  })

  it('the count of another one did not load: it is said, never taken as nothing waiting', async () => {
    savedSession()
    const answer = portal()
    answerWith((call) => (call.path.startsWith('/portal/home') && call.path.endsWith(MERCADO.id) ? { status: 403, body: { message: 'x' } } : answer(call)))
    const user = await openApp()
    expect(await screen.findByText('Não foi possível conferir a empresa Mercado Sol Ltda.')).toBeOnTheScreen()
    expect(screen.getByText('Nada nesta empresa')).toBeOnTheScreen()
    await user.press(screen.getByRole('button', { name: 'Padaria Central Ltda, trocar de empresa' }))
    expect(await screen.findByRole('button', { name: 'Mercado Sol Ltda, Não foi possível conferir' })).toBeOnTheScreen()
    expect(screen.getByRole('button', { name: /^Padaria/, selected: true })).toBeOnTheScreen()
    answerWith(answer)
    await user.press(screen.getByRole('button', { name: 'Tentar de novo' }))
    expect(await screen.findByRole('button', { name: 'Mercado Sol Ltda, 1 item espera você' })).toBeOnTheScreen()
  })

  it('the change could not be saved: says so and stays', async () => {
    savedSession()
    answerWith(portal())
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
    const user = await openApp()
    await user.press(await screen.findByRole('button', { name: 'Padaria Central Ltda, trocar de empresa' }))
    const other = await screen.findByRole('button', { name: /^Mercado Sol/ })
    jest.mocked(SecureStore.setItemAsync).mockRejectedValueOnce(new Error('keychain'))
    await user.press(other)
    expect(alert).toHaveBeenCalledWith('Não foi possível trocar', 'Tente de novo.')
    expect(getState().accounts[0]?.companyId).toBeUndefined()
  })
})
