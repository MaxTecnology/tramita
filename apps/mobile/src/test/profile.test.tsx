import { act, fireEvent, screen, userEvent, waitFor } from '@testing-library/react-native'
import { router } from 'expo-router'
import { renderRouter } from 'expo-router/testing-library'
import { Alert, Appearance, AppState } from 'react-native'
import { passwordOk, PASSWORD_RULES, passwordTooLong } from '@/lib/password'
import { getState, load, signOut } from '@/lib/session'
import { answerWith, files, texts, vault, type Call } from '@/test/helpers'
import * as shared from '../../../../packages/shared/src/password-policy'

jest.setTimeout(20_000)
jest.mock('expo-font', () => ({ ...jest.requireActual('expo-font'), useFonts: () => [true, null] }))

const ME = { id: 'a', name: 'Ana Ribeiro', email: 'ana@exemplo.com.br', phone: '5582999991234' as string | null, role: 'CLIENT' }
let me: typeof ME
type Answer = { status: number; body?: unknown }
const server = (over: (call: Call) => Answer | Promise<Answer> | undefined = () => undefined) => answerWith((call) => {
  const special = over(call)
  if (special) return special
  if (call.path === '/auth/me' && call.method === 'PATCH') { me = { ...me, ...call.body }; return { status: 200, body: me } }
  if (call.path === '/auth/me') return { status: 200, body: me }
  if (call.path === '/portal/clients') return { status: 200, body: [{ id: 'c-1', name: 'Padaria Central Ltda' }] }
  if (call.path.startsWith('/portal/home')) return { status: 200, body: { todo: [], newDocuments: [] } }
  if (call.path === '/portal/office') return { status: 200, body: { name: 'Horizonte', logoUrl: null } }
  if (call.path.startsWith('/auth/app/version')) return { status: 200, body: { supported: true, minimumVersion: null } }
  if (call.path === '/auth/password/link-validity') return { status: 200, body: { inviteHours: 48, resetMinutes: 30 } }
  if (call.path === '/auth/password/forgot') return { status: 202, body: { message: 'ok' } }
  if (call.path === '/auth/app/refresh') return { status: 200, body: { accessToken: 'access-a', refreshToken: 'refresh-new' } }
  return { status: 204 }
})
async function openApp(initialUrl: string, signedIn = true) {
  files.add('document/installed')
  if (signedIn) {
    vault.set('tramita.accounts', JSON.stringify({ accounts: [{ id: 'a', name: 'Ana Ribeiro', orgName: 'Horizonte' }], activeId: 'a' }))
    vault.set('tramita.token.a', 'refresh-a')
  }
  await load()
  const app = await renderRouter('./src/app', { initialUrl })
  return { app, user: userEvent.setup({ advanceTimers: jest.advanceTimersByTime }) }
}
const type = (label: string, text: string) => fireEvent.changeText(screen.getByLabelText(label), text)
const press = (name: string) => screen.getByRole('button', { name })

let alert: jest.SpyInstance
let scheme: jest.SpyInstance
beforeEach(() => {
  jest.useFakeTimers()
  for (const kept of [vault, files, texts]) kept.clear()
  me = ME
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
  scheme = jest.spyOn(Appearance, 'setColorScheme').mockImplementation(() => undefined)
})
afterEach(async () => {
  answerWith(() => ({ status: 204 }))
  await act(async () => { for (const { id } of getState().accounts) await signOut(id) })
  jest.restoreAllMocks()
  jest.useRealTimers()
})

describe('meus dados', () => {
  it('from Mais: changes the name and the phone, also where the name shows', async () => {
    const calls = server()
    const { user, app } = await openApp('/more')
    await user.press(await screen.findByRole('button', { name: /^Meus dados/ }))
    expect(await screen.findByDisplayValue('(82) 99999-1234')).toBeOnTheScreen()
    expect(screen.getByDisplayValue('ana@exemplo.com.br').props.editable).toBe(false)
    await type('Nome', 'Ana Souza Ribeiro')
    await type('Telefone', '')
    await user.press(press('Salvar alterações'))
    expect(await screen.findByText('Dados salvos.')).toBeOnTheScreen()
    expect(calls.filter((c) => c.method === 'PATCH').map((c) => c.body)).toEqual([{ name: 'Ana Souza Ribeiro', phone: null }])
    await act(async () => { router.back() })
    expect(app.getPathname()).toBe('/more')
    expect(await screen.findByText('Ana Souza Ribeiro, cliente da Horizonte')).toBeOnTheScreen()
    expect(vault.get('tramita.accounts')).toContain('Ana Souza Ribeiro')
  })

  it('refused: says why and keeps what was typed, also after leaving', async () => {
    server((c) => (c.method === 'PATCH' ? { status: 400, body: { message: 'Telefone inválido: 123' } } : undefined))
    const { user } = await openApp('/profile')
    await screen.findByDisplayValue('Ana Ribeiro')
    await type('Telefone', '123')
    await user.press(press('Salvar alterações'))
    expect(await screen.findByText('Telefone inválido: 123')).toBeOnTheScreen()
    await act(async () => { router.replace('/more') })
    await act(async () => { router.push('/profile') })
    expect(await screen.findByDisplayValue('123')).toBeOnTheScreen()
  })

  it('what is typed while the last one is being saved is not lost', async () => {
    let answer: () => void = () => undefined
    server((c) => (c.method === 'PATCH' ? new Promise((ok) => { answer = () => ok({ status: 200, body: { ...me, ...c.body } }) }) : undefined))
    const { user } = await openApp('/profile')
    await screen.findByDisplayValue('Ana Ribeiro')
    await type('Nome', 'Ana Souza')
    await user.press(press('Salvar alterações'))
    await act(async () => { router.replace('/more') })
    await act(async () => { router.push('/profile') })
    await screen.findByDisplayValue('Ana Souza')
    await type('Nome', 'Ana Souza Lima')
    await act(async () => { answer() })
    expect(screen.getByDisplayValue('Ana Souza Lima')).toBeOnTheScreen()
  })

  it('without a name nothing is sent', async () => {
    const calls = server()
    const { user } = await openApp('/profile')
    await screen.findByDisplayValue('Ana Ribeiro')
    await type('Nome', ' ')
    await user.press(press('Salvar alterações'))
    expect(await screen.findByText('Digite o seu nome.')).toBeOnTheScreen()
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false)
  })

  it('did not load: says so and tries again, without an empty form to save over it', async () => {
    let fail = true
    server((c) => (fail && c.path === '/auth/me' ? { status: 403, body: { message: 'Acesso recusado agora.' } } : undefined))
    const { user } = await openApp('/profile')
    expect(await screen.findByText('Acesso recusado agora.')).toBeOnTheScreen()
    expect(screen.queryByRole('button', { name: 'Salvar alterações' })).toBeNull()
    fail = false
    await user.press(press('Tentar de novo'))
    expect(await screen.findByDisplayValue('Ana Ribeiro')).toBeOnTheScreen()
  })
})

describe('trocar senha', () => {
  const fill = async (current: string, next: string, again = next) => {
    await screen.findByLabelText('Senha atual')
    await type('Senha atual', current)
    await type('Nova senha', next)
    await type('Confirmar nova senha', again)
  }

  it('changes it and this phone stays signed in', async () => {
    const calls = server()
    const { user, app } = await openApp('/profile')
    await user.press(await screen.findByRole('button', { name: /^Trocar senha/ }))
    await fill('Antiga@1', 'Nova@2026')
    await user.press(press('Alterar senha'))
    await waitFor(() => expect(alert).toHaveBeenCalledWith('Senha alterada', expect.stringContaining('Horizonte')))
    // The token in force: any other would end the session of this phone
    expect(calls.filter((c) => c.path === '/auth/change-password').map((c) => c.body)).toEqual([{ currentPassword: 'Antiga@1', newPassword: 'Nova@2026', keepRefreshToken: 'refresh-new' }])
    expect(vault.get('tramita.token.a')).toBe('refresh-new')
    await waitFor(() => expect(app.getPathname()).toBe('/profile'))
  })

  it('the rules light up while typing, and what does not meet them is not sent', async () => {
    const calls = server()
    const { user } = await openApp('/change-password')
    await fill('Antiga@1', 'abcdefgh')
    expect(screen.getByLabelText('Uma letra, cumprida')).toBeOnTheScreen()
    expect(screen.getByLabelText('Um número, falta')).toBeOnTheScreen()
    await user.press(press('Alterar senha'))
    expect(await screen.findByText('A nova senha ainda não cumpre todas as regras.')).toBeOnTheScreen()
    await fill('Antiga@1', 'Nova@2026', 'Nova@2027')
    await user.press(press('Alterar senha'))
    expect(await screen.findByText('As senhas não coincidem.')).toBeOnTheScreen()
    await fill('', 'Nova@2026')
    await user.press(press('Alterar senha'))
    expect(await screen.findByText('Digite a senha atual.')).toBeOnTheScreen()
    expect(calls.some((c) => c.path === '/auth/change-password')).toBe(false)
  })

  it('a wrong current password: says so and stays', async () => {
    server((c) => (c.path === '/auth/change-password' ? { status: 400, body: { message: 'Senha atual incorreta' } } : undefined))
    const { user, app } = await openApp('/change-password')
    await fill('errada', 'Nova@2026')
    await user.press(press('Alterar senha'))
    expect(await screen.findByText('Senha atual incorreta')).toBeOnTheScreen()
    expect(app.getPathname()).toBe('/change-password')
    expect(alert).not.toHaveBeenCalled()
  })

  it('the answer got lost: does not say that it failed', async () => {
    server((c) => { if (c.path === '/auth/change-password') throw new Error('offline'); return undefined })
    const { user } = await openApp('/change-password')
    await fill('Antiga@1', 'Nova@2026')
    await user.press(press('Alterar senha'))
    expect(await screen.findByText(/Não deu para confirmar se a senha mudou/)).toBeOnTheScreen()
  })

  it('without internet from the start: nothing was sent, and it says only that', async () => {
    const calls = server()
    const { user } = await openApp('/change-password')
    await fill('Antiga@1', 'Nova@2026')
    const offline = server((c) => { if (c.path === '/auth/app/refresh') throw new Error('offline'); return undefined })
    await user.press(press('Alterar senha'))
    expect(await screen.findByText('Sem resposta do Tramita. Confira a internet e tente de novo.')).toBeOnTheScreen()
    expect([...calls, ...offline].some((c) => c.path === '/auth/change-password')).toBe(false)
  })

  it('a session just renewed goes along, even if there was one in use', async () => {
    const calls = server()
    const { user } = await openApp('/profile')
    await screen.findByDisplayValue('Ana Ribeiro')
    await act(async () => { router.push('/change-password') })
    const before = calls.filter((c) => c.path === '/auth/app/refresh').length
    await fill('Antiga@1', 'Nova@2026')
    await user.press(press('Alterar senha'))
    await waitFor(() => expect(alert).toHaveBeenCalled())
    expect(calls.filter((c) => c.path === '/auth/app/refresh')).toHaveLength(before + 1)
  })

  it('hides it again when the app leaves the front: the list of open apps shows a picture of the screen', async () => {
    const listen = jest.spyOn(AppState, 'addEventListener')
    server()
    const { user } = await openApp('/change-password')
    await screen.findByLabelText('Nova senha')
    await user.press(press('Mostrar nova senha'))
    await act(async () => { for (const [name, listener] of listen.mock.calls) if (name === 'change') (listener as (s: string) => void)('inactive') })
    expect(screen.getByLabelText('Nova senha').props.secureTextEntry).toBe(true)
  })

  it('hidden until the person asks to see it', async () => {
    server()
    const { user } = await openApp('/change-password')
    const field = await screen.findByLabelText('Nova senha')
    expect(field.props.secureTextEntry).toBe(true)
    await user.press(press('Mostrar nova senha'))
    expect(screen.getByLabelText('Nova senha').props.secureTextEntry).toBe(false)
  })

  it('the rules are the ones of the API and of the portal', () => {
    expect(PASSWORD_RULES.map((r) => r.label)).toEqual(shared.PASSWORD_RULES.map((r) => r.label))
    for (const p of ['', 'abc1', 'ção 1234', 'ção@1234', '12345678', 'Aa1!😀😀😀', 'Aa1!😀😀😀😀', 'Nova@2026', 'Aa1!' + 'x'.repeat(68), 'Aa1!' + 'x'.repeat(69), 'Aa1!' + 'é'.repeat(35)]) {
      expect(PASSWORD_RULES.map((r) => r.test(p))).toEqual(shared.PASSWORD_RULES.map((r) => r.test(p)))
      expect(passwordTooLong(p)).toBe(shared.passwordTooLong(p))
      expect(passwordOk(p)).toBe(shared.passwordProblems(p).length === 0 && !shared.passwordTooLong(p))
    }
  })
})

describe('esqueci minha senha', () => {
  it('takes the e-mail already typed, and never tells whether it exists', async () => {
    const calls = server()
    const { user, app } = await openApp('/sign-in', false)
    await screen.findByLabelText('E-mail')
    await type('E-mail', 'ana@exemplo.com.br')
    await user.press(press('Esqueci minha senha'))
    expect(await screen.findByRole('header', { name: 'Esqueceu a senha?' })).toBeOnTheScreen()
    expect(screen.getByDisplayValue('ana@exemplo.com.br')).toBeOnTheScreen()
    await user.press(press('Enviar link'))
    expect(await screen.findByRole('header', { name: 'Confira seu e-mail' })).toBeOnTheScreen()
    expect(screen.getByText(/Se ana@exemplo.com.br estiver cadastrado .* vale por 30 minutos/)).toBeOnTheScreen()
    expect(calls.filter((c) => c.path === '/auth/password/forgot').map((c) => c.body)).toEqual([{ email: 'ana@exemplo.com.br' }])
    await user.press(press('Voltar para entrar'))
    await waitFor(() => expect(app.getPathname()).toBe('/sign-in'))
  })

  it('without an e-mail, or refused: says so and sends nothing twice', async () => {
    const calls = server((c) => (c.path === '/auth/password/forgot' ? { status: 429, body: { message: 'Muitos pedidos. Tente mais tarde.' } } : undefined))
    const { user } = await openApp('/forgot-password', false)
    await user.press(await screen.findByRole('button', { name: 'Enviar link' }))
    expect(await screen.findByText('Digite o e-mail que você usa para entrar.')).toBeOnTheScreen()
    expect(calls.some((c) => c.path === '/auth/password/forgot')).toBe(false)
    await type('E-mail', 'ana@exemplo.com.br')
    await user.press(press('Enviar link'))
    expect(await screen.findByText('Muitos pedidos. Tente mais tarde.')).toBeOnTheScreen()
  })
})

describe('aparência', () => {
  it('the choice is applied at once and again at the next opening', async () => {
    server()
    const { user, app } = await openApp('/profile')
    expect(await screen.findByRole('button', { name: 'Igual ao celular', selected: true })).toBeOnTheScreen()
    // Nothing chosen: the phone decides, and nobody touches it
    expect(scheme).not.toHaveBeenCalled()
    await user.press(press('Escuro'))
    expect(scheme).toHaveBeenLastCalledWith('dark')
    expect(screen.getByRole('button', { name: 'Escuro', selected: true })).toBeOnTheScreen()
    await app.unmount()
    scheme.mockClear()
    const again = await openApp('/profile')
    expect(scheme).toHaveBeenCalledWith('dark')
    await again.user.press(await screen.findByRole('button', { name: 'Igual ao celular' }))
    expect(scheme).toHaveBeenLastCalledWith('auto')
  })

  it('something unknown in the file counts as the phone deciding', async () => {
    files.add('document/theme')
    texts.set('document/theme', 'roxo')
    server()
    await openApp('/profile')
    expect(await screen.findByRole('button', { name: 'Igual ao celular', selected: true })).toBeOnTheScreen()
  })
})
