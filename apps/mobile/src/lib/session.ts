import { useSyncExternalStore } from 'react'
import { ApiError, appVersion, device, send, type SendOptions } from '@/lib/api'
import { dropLock } from '@/lib/lock'
import { eraseVault, onFirstOpening, readVault, writeVault } from '@/lib/vault'

// One session per accounting office. In the vault: the list, the one in use and each refresh token. The access
// token (15 minutes) lives only in memory.
export interface Account { id: string; name: string; orgName: string }
export interface OfficeChoice { choiceToken: string; accounts: { id: string; orgName: string | null }[] }
interface Tokens { accessToken: string; refreshToken: string }
interface LoginAnswer extends Tokens { user: { id: string; name: string; orgName: string | null } }

export interface SessionState {
  // failed: the vault could not be read. Nobody is signed out for that
  status: 'loading' | 'ready' | 'failed'
  accounts: Account[]
  activeId: string | null
  notice: string | null
}

const ACCOUNTS = 'tramita.accounts'
const tokenKey = (id: string) => `tramita.token.${id}`

let state: SessionState = { status: 'loading', accounts: [], activeId: null, notice: null }
const listeners = new Set<() => void>()
const access = new Map<string, string>()
const renewals = new Map<string, Promise<string>>()

export const getState = () => state
function set(change: Partial<SessionState>): void {
  state = { ...state, ...change }
  for (const listener of listeners) listener()
}
function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
export const useSession = () => useSyncExternalStore(subscribe, getState)

async function readAccounts(): Promise<Pick<SessionState, 'accounts' | 'activeId'>> {
  const saved = await readVault(ACCOUNTS)
  try {
    if (saved) return JSON.parse(saved) as Pick<SessionState, 'accounts' | 'activeId'>
  } catch {
    // Damaged: signing in again is a way out, an app that never opens is not. Who enters next does not inherit the lock
    await dropLock().catch(() => undefined)
  }
  return { accounts: [], activeId: null }
}

// Changes of the list and of the tokens, one after the other: each one starts from what the last one left
let last: Promise<unknown> = Promise.resolve()
function inOrder<T>(change: () => Promise<T>): Promise<T> {
  const next = last.then(change, change)
  last = next.catch(() => undefined)
  return next
}

async function keep(accounts: Account[], activeId: string | null, notice: string | null = null): Promise<void> {
  await writeVault(ACCOUNTS, JSON.stringify({ accounts, activeId }))
  set({ accounts, activeId, notice })
}

export async function load(): Promise<void> {
  try {
    await onFirstOpening(async () => {
      const { accounts } = await readAccounts()
      for (const { id } of accounts) {
        const refreshToken = await readVault(tokenKey(id))
        await eraseVault(tokenKey(id))
        if (refreshToken) void endOnServer(refreshToken)
      }
      await eraseVault(ACCOUNTS)
      await dropLock()
    })
    set({ status: 'ready', ...(await readAccounts()) })
  } catch {
    set({ status: 'failed' })
  }
}

const endOnServer = (refreshToken: string) =>
  send('/auth/app/logout', { method: 'POST', body: { refreshToken } }).catch(() => undefined)

const add = ({ user, accessToken, refreshToken }: LoginAnswer) => inOrder(async () => {
  // Turned on just as the last session ended: it was of whoever left
  if (state.accounts.length === 0) await dropLock().catch(() => undefined)
  const replaced = await readVault(tokenKey(user.id))
  await writeVault(tokenKey(user.id), refreshToken)
  access.set(user.id, accessToken)
  const account = { id: user.id, name: user.name, orgName: user.orgName ?? 'Contabilidade' }
  await keep([...state.accounts.filter((a) => a.id !== user.id), account], user.id)
  if (replaced) void endOnServer(replaced)
})

// Returns the offices to choose from when the e-mail and password open more than one
export async function signIn(email: string, password: string): Promise<OfficeChoice | null> {
  const answer = await send<LoginAnswer | OfficeChoice>('/auth/app/login', { method: 'POST', body: { email: email.trim(), password, device: device() } })
  if ('choiceToken' in answer) return answer
  await add(answer)
  return null
}

export async function enterOffice(choiceToken: string, accountId: string): Promise<void> {
  await add(await send<LoginAnswer>('/auth/app/login/office', { method: 'POST', body: { choiceToken, accountId, device: device() } }))
}

export const switchTo = (id: string) => inOrder(async () => {
  if (state.accounts.some((a) => a.id === id)) await keep(state.accounts, id)
})
export const dismissNotice = () => set({ notice: null })

// Only from inside inOrder
async function remove(id: string, notice: string | null): Promise<void> {
  access.delete(id)
  // The token first: closed halfway, it is better to have an access without token than a forgotten token.
  // One that cannot be erased does not hold the person: the server ends it
  await eraseVault(tokenKey(id)).catch(() => undefined)
  const accounts = state.accounts.filter((a) => a.id !== id)
  await keep(accounts, state.activeId === id ? accounts[0]?.id ?? null : state.activeId, notice)
  // The next person to enter does not inherit it, nor is anyone stuck if the phone lost its code
  if (accounts.length === 0) await dropLock().catch(() => undefined)
}

// Leaves the phone first: without internet the person still gets out
export const signOut = (id: string) => inOrder(async () => {
  const refreshToken = await readVault(tokenKey(id))
  try {
    await remove(id, null)
  } finally {
    if (refreshToken) void endOnServer(refreshToken)
  }
})

const isOver = (error: unknown) => error instanceof ApiError && error.status === 401
const sessionOver = () => new ApiError(401, 'Sua sessão terminou. Entre de novo.')

async function renew(id: string): Promise<string> {
  const refreshToken = await readVault(tokenKey(id))
  const held = async () => (await readVault(tokenKey(id))) === refreshToken
  try {
    if (!refreshToken) throw sessionOver()
    const tokens = await send<Tokens>('/auth/app/refresh', { method: 'POST', body: { refreshToken, appVersion } })
    // Signed out, or signed in again, while it was on its way
    return await inOrder(async () => {
      if (!(await held())) return access.get(id) ?? Promise.reject(sessionOver())
      await writeVault(tokenKey(id), tokens.refreshToken)
      access.set(id, tokens.accessToken)
      return tokens.accessToken
    })
  } catch (error) {
    // Only this answer ends the session: a busy server or no internet passes
    if (isOver(error)) await inOrder(async () => {
      const account = state.accounts.find((a) => a.id === id)
      if (account && (await held())) await remove(id, `Sua sessão na ${account.orgName} terminou. Entre de novo.`)
    })
    throw error
  }
}

// One renewal at a time per office: each one replaces the token, and an old one in use looks like a copy
function renewOnce(id: string): Promise<string> {
  const running = renewals.get(id)
  if (running) return running
  const renewal = renew(id).finally(() => renewals.delete(id))
  renewals.set(id, renewal)
  return renewal
}

export async function request<T>(id: string, path: string, options?: SendOptions): Promise<T> {
  const token = access.get(id) ?? (await renewOnce(id))
  try {
    return await send<T>(path, options, token)
  } catch (error) {
    if (!isOver(error)) throw error
    const current = access.get(id)
    return send<T>(path, options, current && current !== token ? current : await renewOnce(id))
  }
}
