import * as SecureStore from 'expo-secure-store'
import { answerWith, files, loginAnswer, refuseTheList, vault, type Call } from '@/test/helpers'

type Session = typeof import('./session')
// Each test opens the app from scratch: the module holds what lives in memory
function openApp(): Session {
  let session: Session | undefined
  jest.isolateModules(() => { session = require('./session') })
  return session!
}
const settle = () => new Promise<void>((resolve) => { setImmediate(() => resolve()) })
const offline = () => { throw new TypeError('Network request failed') }

beforeEach(() => { vault.clear(); files.clear() })

async function signedIn(answer: (call: Call) => { status: number; body?: unknown }) {
  const session = openApp()
  await session.load()
  const calls = answerWith((call) => (call.path === '/auth/app/login' ? loginAnswer('a', 'Horizonte') : answer(call)))
  await session.signIn('ana@exemplo.com.br', 'senha')
  return { session, calls }
}
// A new opening of the app, with nothing in memory
async function reopened() {
  const session = openApp()
  await session.load()
  return session
}

describe('entrar', () => {
  it('keeps only the refresh token in the vault, only on this phone, and tells the API which phone it is', async () => {
    const { session, calls } = await signedIn(() => ({ status: 200 }))
    expect(session.getState()).toMatchObject({ status: 'ready', activeId: 'a', accounts: [{ id: 'a', name: 'Ana Ribeiro', orgName: 'Horizonte' }] })
    expect(calls[0]?.body).toEqual({ email: 'ana@exemplo.com.br', password: 'senha', device: { platform: 'IOS', model: 'iPhone 14', appVersion: '1.0.0' } })
    expect([...vault.values()].join()).toContain('refresh-a')
    expect([...vault.values()].join()).not.toContain('access-a')
    for (const [, , options] of jest.mocked(SecureStore.setItemAsync).mock.calls) {
      expect(options).toEqual({ keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY })
    }
  })

  it('more than one office: asks which one, and enters it', async () => {
    const session = openApp()
    await session.load()
    const accounts = [{ id: 'a', role: 'CLIENT', orgName: 'Horizonte' }, { id: 'b', role: 'CLIENT', orgName: 'Meridiano' }]
    const calls = answerWith((call) => (call.path === '/auth/app/login' ? { status: 200, body: { choiceToken: 't', accounts } } : loginAnswer('b', 'Meridiano')))
    expect(await session.signIn('ana@exemplo.com.br', 'senha')).toEqual({ choiceToken: 't', accounts })
    expect(session.getState().accounts).toEqual([])
    await session.enterOffice('t', 'b')
    expect(calls[1]).toMatchObject({ path: '/auth/app/login/office', body: { choiceToken: 't', accountId: 'b', device: { platform: 'IOS' } } })
    expect(session.getState().activeId).toBe('b')
  })

  it('entering again in the same office replaces the session and ends the old one', async () => {
    const { session, calls } = await signedIn(() => ({ status: 204 }))
    vault.set('tramita.token.a', 'old')
    await session.signIn('ana@exemplo.com.br', 'senha')
    expect(session.getState().accounts).toHaveLength(1)
    expect(vault.get('tramita.token.a')).toBe('refresh-a')
    expect(calls.at(-1)).toMatchObject({ path: '/auth/app/logout', body: { refreshToken: 'old' } })
  })

  it('shows the message of the API, and its own when there is no internet or the server fails', async () => {
    const session = openApp()
    await session.load()
    answerWith(() => ({ status: 401, body: { message: 'E-mail ou senha incorretos' } }))
    await expect(session.signIn('a@b.com', 'x')).rejects.toMatchObject({ status: 401, message: 'E-mail ou senha incorretos' })
    answerWith(() => ({ status: 502 }))
    await expect(session.signIn('a@b.com', 'x')).rejects.toMatchObject({ status: 502, message: expect.stringContaining('não respondeu') })
    answerWith(offline)
    await expect(session.signIn('a@b.com', 'x')).rejects.toMatchObject({ status: null, message: expect.stringContaining('internet') })
  })
})

describe('endereço da API', () => {
  it('the published app only talks to the real one, whatever the machine that built it had set', async () => {
    const dev = globalThis as unknown as { __DEV__: boolean }
    dev.__DEV__ = false
    try {
      const calls = answerWith(offline)
      const session = openApp()
      await session.load()
      await session.signIn('a@b.com', 'x').catch(() => undefined)
      expect(calls.map((c) => c.path)).toEqual(['https://api.tramita.autohubs.com.br/auth/app/login'])
    } finally { dev.__DEV__ = true }
  })

  it('a page in place of the answer (Wi-Fi with its own login) is not an answer, and signs nobody out', async () => {
    const session = openApp()
    await session.load()
    answerWith(() => ({ status: 200, body: '<html>Entre no Wi-Fi</html>' }))
    await expect(session.signIn('a@b.com', 'x')).rejects.toMatchObject({ status: null, message: expect.stringContaining('internet') })
    await signedIn(() => ({ status: 200 }))
    const later = await reopened()
    answerWith(() => ({ status: 200, body: '<html>Entre no Wi-Fi</html>' }))
    await expect(later.request('a', '/portal/home')).rejects.toMatchObject({ status: null })
    expect(vault.get('tramita.token.a')).toBe('refresh-a')
  })
})

describe('abrir o aplicativo de novo', () => {
  it('goes back to the office in use', async () => {
    await signedIn(() => ({ status: 200 }))
    expect((await reopened()).getState()).toMatchObject({ status: 'ready', activeId: 'a', accounts: [{ orgName: 'Horizonte' }] })
  })

  it('installed again on an iPhone (the vault survives, the files do not): starts signed out', async () => {
    await signedIn(() => ({ status: 200 }))
    vault.set('tramita.push', 'on')
    files.clear()
    const calls = answerWith(() => ({ status: 204 }))
    expect((await reopened()).getState()).toMatchObject({ status: 'ready', accounts: [], activeId: null })
    await settle()
    expect(vault.size).toBe(0) // the choice about the notices as well
    expect(calls).toMatchObject([{ path: '/auth/app/logout', body: { refreshToken: 'refresh-a' } }])
  })

  it('a damaged list does not close the app for ever: starts signed out', async () => {
    files.add('document/installed')
    vault.set('tramita.accounts', '{"accounts":[')
    vault.set('tramita.lock', 'on')
    expect((await reopened()).getState()).toMatchObject({ status: 'ready', accounts: [], activeId: null })
    // Who enters next does not inherit the lock
    expect(vault.has('tramita.lock')).toBe(false)
  })

  it('the vault could not be read: says so and signs nobody out', async () => {
    await signedIn(() => ({ status: 200 }))
    const session = openApp()
    jest.mocked(SecureStore.getItemAsync).mockRejectedValueOnce(new Error('keychain'))
    await session.load()
    expect(session.getState().status).toBe('failed')
    await session.load()
    expect(session.getState()).toMatchObject({ status: 'ready', activeId: 'a' })
  })
})

describe('renovar a sessão', () => {
  const renewed = (n: number) => ({ status: 200, body: { accessToken: `access-${n}`, refreshToken: `refresh-${n}` } })

  it('several requests at once renew a single time, and all go with the new token', async () => {
    await signedIn(() => ({ status: 200 }))
    const session = await reopened()
    const calls = answerWith((call) => (call.path === '/auth/app/refresh' ? renewed(1) : { status: 200, body: call.token }))
    const all = await Promise.all([session.request('a', '/portal/home'), session.request('a', '/portal/office'), session.request('a', '/portal/clients')])
    expect(all).toEqual(['access-1', 'access-1', 'access-1'])
    expect(calls.filter((c) => c.path === '/auth/app/refresh')).toHaveLength(1)
    expect(calls[0]?.body).toEqual({ refreshToken: 'refresh-a', appVersion: '1.0.0' })
  })

  it('the new token is in the vault before anyone uses it', async () => {
    await signedIn(() => ({ status: 200 }))
    const session = await reopened()
    let stored: string | undefined
    answerWith((call) => {
      if (call.path === '/auth/app/refresh') return renewed(1)
      stored = vault.get('tramita.token.a')
      return { status: 200 }
    })
    await session.request('a', '/portal/home')
    expect(stored).toBe('refresh-1')
  })

  it('an access token refused is renewed and the request repeated once', async () => {
    let n = 0
    const { session, calls } = await signedIn((call) => {
      if (call.path === '/auth/app/refresh') return renewed(++n)
      return call.token === 'access-1' ? { status: 200, body: 'ok' } : { status: 401 }
    })
    expect(await session.request('a', '/portal/home')).toBe('ok')
    expect(calls.map((c) => c.path)).toEqual(['/auth/app/login', '/portal/home', '/auth/app/refresh', '/portal/home'])
  })

  it.each([['429', () => ({ status: 429, body: { message: 'Muitas tentativas' } })], ['503', () => ({ status: 503 })], ['no internet', offline]])(
    'a passing failure (%s) signs nobody out', async (_name, answer) => {
      await signedIn(() => ({ status: 200 }))
      const session = await reopened()
      answerWith(answer)
      await expect(session.request('a', '/portal/home')).rejects.toBeInstanceOf(Error)
      expect(session.getState().activeId).toBe('a')
      expect(vault.get('tramita.token.a')).toBe('refresh-a')
    })

  it('gives up well before the 60 s in which the API repeats the same token', async () => {
    await signedIn(() => ({ status: 200 }))
    const session = await reopened()
    jest.useFakeTimers()
    Object.assign(globalThis, { mockFetch: (_url: string, init: RequestInit) => new Promise((_ok, fail) => {
      init.signal?.addEventListener('abort', () => fail(new Error('Aborted')))
    }) })
    const failed = expect(session.request('a', '/portal/home')).rejects.toMatchObject({ status: null })
    await jest.advanceTimersByTimeAsync(20_000)
    await failed
    jest.useRealTimers()
    expect(session.getState().activeId).toBe('a')
  })

  it('refused by the API: only that office leaves, with a notice, and the other one stays', async () => {
    const { session } = await signedIn(() => ({ status: 200 }))
    answerWith(() => loginAnswer('b', 'Meridiano'))
    await session.signIn('ana@exemplo.com.br', 'senha')
    const later = await reopened()
    answerWith(() => ({ status: 401, body: { message: 'Sua sessão terminou. Entre de novo.' } }))
    await expect(later.request('b', '/portal/home')).rejects.toMatchObject({ status: 401 })
    expect(later.getState()).toMatchObject({ activeId: 'a', accounts: [{ id: 'a' }], notice: 'Sua sessão na Meridiano terminou. Entre de novo.' })
    expect(vault.has('tramita.token.b')).toBe(false)
  })

  it('entering again in the same office while it renews keeps the new session', async () => {
    await signedIn(() => ({ status: 200 }))
    const session = await reopened()
    let release: () => void = () => {}
    const waiting = new Promise<void>((resolve) => { release = resolve })
    answerWith(async (call) => {
      if (call.path === '/auth/app/login') return { status: 200, body: { ...loginAnswer('a', 'Horizonte').body, accessToken: 'access-new', refreshToken: 'refresh-new' } }
      if (call.path === '/auth/app/refresh') { await waiting; return renewed(1) }
      return { status: 200, body: call.token }
    })
    const pending = session.request('a', '/portal/home')
    await new Promise<void>((resolve) => { setImmediate(() => resolve()) })
    await session.signIn('ana@exemplo.com.br', 'senha')
    release()
    expect(await pending).toBe('access-new')
    expect(vault.get('tramita.token.a')).toBe('refresh-new')
  })

  it('a renewal without an answer leaves the token uncertain: the notices are only registered after another one', async () => {
    let lost = true
    const { session, calls } = await signedIn((call) => {
      if (call.path !== '/auth/app/refresh') return { status: 401 }
      if (lost) throw new TypeError('Network request failed')
      return renewed(2)
    })
    await expect(session.request('a', '/portal/home')).rejects.toMatchObject({ status: null })
    lost = false
    expect(await session.heldTokens()).toEqual(['refresh-2'])
    expect(calls.filter((c) => c.path === '/auth/app/refresh')).toHaveLength(2)
  })

  it('the new token could not be saved: nobody is signed out, and the next try uses the one still there', async () => {
    await signedIn(() => ({ status: 200 }))
    const session = await reopened()
    const calls = answerWith((call) => (call.path === '/auth/app/refresh' ? renewed(1) : { status: 200, body: 'ok' }))
    jest.mocked(SecureStore.setItemAsync).mockRejectedValueOnce(new Error('keychain'))
    await expect(session.request('a', '/portal/home')).rejects.toThrow()
    expect(session.getState().activeId).toBe('a')
    expect(await session.request('a', '/portal/home')).toBe('ok')
    expect(calls.filter((c) => c.path === '/auth/app/refresh').map((c) => c.body?.refreshToken)).toEqual(['refresh-a', 'refresh-a'])
  })

  it('signing out while it renews does not bring the session back', async () => {
    await signedIn(() => ({ status: 200 }))
    const session = await reopened()
    let release: () => void = () => {}
    const waiting = new Promise<void>((resolve) => { release = resolve })
    answerWith(async (call) => {
      if (call.path !== '/auth/app/refresh') return { status: 204 }
      await waiting
      return renewed(1)
    })
    const pending = expect(session.request('a', '/portal/home')).rejects.toBeInstanceOf(Error)
    await new Promise<void>((resolve) => { setImmediate(() => resolve()) })
    await session.signOut('a')
    release()
    await pending
    expect(vault.has('tramita.token.a')).toBe(false)
    expect(session.getState().accounts).toEqual([])
  })
})

describe('trocar e sair', () => {
  it('the office chosen is the one open next time; leaving it opens the other', async () => {
    const { session } = await signedIn(() => ({ status: 204 }))
    answerWith((call) => (call.path === '/auth/app/login' ? loginAnswer('b', 'Meridiano') : { status: 204 }))
    await session.signIn('ana@exemplo.com.br', 'senha')
    await session.switchTo('a')
    expect((await reopened()).getState().activeId).toBe('a')
    await session.signOut('a')
    expect(session.getState()).toMatchObject({ activeId: 'b', accounts: [{ id: 'b' }] })
  })

  it('two changes at once lose nothing: neither who left comes back, nor who entered disappears', async () => {
    const { session } = await signedIn(() => ({ status: 204 }))
    const enter = async (id: string) => {
      answerWith((call) => (call.path === '/auth/app/login' ? loginAnswer(id, id) : { status: 204 }))
      await session.signIn('ana@exemplo.com.br', 'senha')
    }
    await enter('b')
    await enter('c')
    await Promise.all([session.signOut('a'), session.signOut('b')])
    expect(session.getState().accounts.map((a) => a.id)).toEqual(['c'])
    await Promise.all([session.signOut('c'), enter('d')])
    expect(session.getState()).toMatchObject({ accounts: [{ id: 'd' }], activeId: 'd' })
    expect((await reopened()).getState().accounts.map((a) => a.id)).toEqual(['d'])
  })

  it('a token that could not be erased does not stop the way out, and the server is told', async () => {
    const { session, calls } = await signedIn(() => ({ status: 204 }))
    jest.mocked(SecureStore.deleteItemAsync).mockRejectedValueOnce(new Error('keychain'))
    await session.signOut('a')
    expect(session.getState().accounts).toEqual([])
    expect(calls.at(-1)).toMatchObject({ path: '/auth/app/logout', body: { refreshToken: 'refresh-a' } })
  })

  it('the list that could not be saved: the token is already gone, so the server is told all the same', async () => {
    const { session, calls } = await signedIn(() => ({ status: 204 }))
    refuseTheList()
    await expect(session.signOut('a')).rejects.toThrow()
    expect(calls.at(-1)).toMatchObject({ path: '/auth/app/logout', body: { refreshToken: 'refresh-a' } })
  })

  it('switching to an office that has just left stays where it was', async () => {
    const { session } = await signedIn(() => ({ status: 204 }))
    answerWith((call) => (call.path === '/auth/app/login' ? loginAnswer('b', 'Meridiano') : { status: 204 }))
    await session.signIn('ana@exemplo.com.br', 'senha')
    await Promise.all([session.signOut('a'), session.switchTo('a')])
    expect(session.getState()).toMatchObject({ accounts: [{ id: 'b' }], activeId: 'b' })
  })

  it('a lock left behind with no office is not inherited by who enters', async () => {
    const session = openApp()
    await session.load()
    vault.set('tramita.lock', 'on')
    vault.set('tramita.push', 'on')
    answerWith(() => loginAnswer('a', 'Horizonte'))
    await session.signIn('ana@exemplo.com.br', 'senha')
    expect(vault.has('tramita.lock')).toBe(false)
    expect(vault.has('tramita.push')).toBe(false)
  })

  it('a damaged list opens signed out even when the vault refuses to erase', async () => {
    files.add('document/installed')
    vault.set('tramita.accounts', '{"accounts":[')
    jest.mocked(SecureStore.deleteItemAsync).mockRejectedValueOnce(new Error('keychain'))
    expect((await reopened()).getState().status).toBe('ready')
  })

  it('the lock leaves with the last office, not before', async () => {
    const { session } = await signedIn(() => ({ status: 204 }))
    vault.set('tramita.lock', 'on')
    answerWith((call) => (call.path === '/auth/app/login' ? loginAnswer('b', 'Meridiano') : { status: 204 }))
    await session.signIn('ana@exemplo.com.br', 'senha')
    expect(vault.has('tramita.lock')).toBe(true)
    await session.signOut('a')
    expect(vault.has('tramita.lock')).toBe(true)
    await session.signOut('b')
    expect(vault.has('tramita.lock')).toBe(false)
  })

  it('signing out works without internet', async () => {
    const { session } = await signedIn(() => ({ status: 200 }))
    answerWith(offline)
    await session.signOut('a')
    expect(session.getState().accounts).toEqual([])
    expect(vault.has('tramita.token.a')).toBe(false)
  })
})

describe('sair sem internet', () => {
  it('the server is told as soon as there is an answer, and only then it is forgotten', async () => {
    const { session } = await signedIn(() => ({ status: 200 }))
    answerWith(offline)
    await session.signOut('a')
    await settle()
    answerWith(() => ({ status: 503 }))
    await reopened()
    await settle()
    const calls = answerWith(() => ({ status: 204 }))
    await reopened()
    await settle()
    expect(calls).toMatchObject([{ path: '/auth/app/logout', body: { refreshToken: 'refresh-a' } }])
    expect(vault.has('tramita.left')).toBe(false)
  })

  // The API answers 204 even for a session it does not know: anything else came from somewhere in between
  it.each([403, 404, 408])('a %s on the way is not the server saying it ended', async (status) => {
    const { session } = await signedIn(() => ({ status }))
    await session.signOut('a')
    await settle()
    expect(vault.get('tramita.left')).toBe('["refresh-a"]')
  })

  it('someone enters with the internet back: the server is told about who left', async () => {
    const { session } = await signedIn(() => ({ status: 200 }))
    answerWith(offline)
    await session.signOut('a')
    await settle()
    const calls = answerWith((call) => (call.path === '/auth/app/login' ? loginAnswer('b', 'Meridiano') : { status: 204 }))
    await session.signIn('bruno@exemplo.com.br', 'senha')
    await settle()
    expect(calls.filter((c) => c.path === '/auth/app/logout').map((c) => c.body)).toEqual([{ refreshToken: 'refresh-a' }])
    expect(vault.has('tramita.left')).toBe(false)
  })

  it('the choice about the notices leaves with the last office, not before', async () => {
    const { session } = await signedIn(() => ({ status: 204 }))
    vault.set('tramita.push', 'on')
    answerWith((call) => (call.path === '/auth/app/login' ? loginAnswer('b', 'Meridiano') : { status: 204 }))
    await session.signIn('ana@exemplo.com.br', 'senha')
    await session.signOut('a')
    expect(vault.get('tramita.push')).toBe('on')
    await session.signOut('b')
    expect(vault.has('tramita.push')).toBe(false)
  })

  it('one the server never manages to end does not hold the others', async () => {
    files.add('document/installed')
    vault.set('tramita.left', JSON.stringify(['stuck', 'other']))
    const calls = answerWith((call) => ({ status: call.body?.refreshToken === 'stuck' ? 500 : 204 }))
    await reopened()
    await settle()
    expect(calls).toHaveLength(2)
    expect(vault.get('tramita.left')).toBe('["stuck"]')
  })

  it('entering again that could not be saved: the session in use is not ended', async () => {
    const { session } = await signedIn(() => ({ status: 204 }))
    vault.set('tramita.token.a', 'in-use')
    const write = jest.mocked(SecureStore.setItemAsync)
    const save = write.getMockImplementation()!
    write.mockImplementation(async (key, value) => { if (key === 'tramita.token.a') throw new Error('keychain'); await save(key, value) })
    await expect(session.signIn('ana@exemplo.com.br', 'senha')).rejects.toThrow()
    write.mockImplementation(save)
    expect(vault.has('tramita.left')).toBe(false)
  })

  it('one that cannot be written down still leaves, and the server is told now', async () => {
    const { session, calls } = await signedIn(() => ({ status: 204 }))
    jest.mocked(SecureStore.setItemAsync).mockRejectedValueOnce(new Error('keychain'))
    await session.signOut('a')
    expect(session.getState().accounts).toEqual([])
    expect(calls.at(-1)).toMatchObject({ path: '/auth/app/logout', body: { refreshToken: 'refresh-a' } })
  })
})
