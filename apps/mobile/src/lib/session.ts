import { useSyncExternalStore } from 'react'
import { ApiError, appVersion, device, send, type SendOptions } from '@/lib/api'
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
const LOCK = 'tramita.lock'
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
  return saved ? (JSON.parse(saved) as Pick<SessionState, 'accounts' | 'activeId'>) : { accounts: [], activeId: null }
}

async function keep(accounts: Account[], activeId: string | null, notice: string | null = null): Promise<void> {
  await writeVault(ACCOUNTS, JSON.stringify({ accounts, activeId }))
  set({ accounts, activeId, notice })
}

export async function load(): Promise<void> {
  try {
    await onFirstOpening(async () => {
      const { accounts } = await readAccounts()
      for (const { id } of accounts) await eraseVault(tokenKey(id))
      await eraseVault(ACCOUNTS)
      await eraseVault(LOCK)
    })
    set({ status: 'ready', ...(await readAccounts()) })
  } catch {
    set({ status: 'failed' })
  }
}

const endOnServer = (refreshToken: string) =>
  send('/auth/app/logout', { method: 'POST', body: { refreshToken } }).catch(() => undefined)

async function add({ user, accessToken, refreshToken }: LoginAnswer): Promise<void> {
  const replaced = await readVault(tokenKey(user.id))
  await writeVault(tokenKey(user.id), refreshToken)
  access.set(user.id, accessToken)
  const account = { id: user.id, name: user.name, orgName: user.orgName ?? 'Contabilidade' }
  await keep([...state.accounts.filter((a) => a.id !== user.id), account], user.id)
  if (replaced) await endOnServer(replaced)
}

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

export const switchTo = (id: string) => keep(state.accounts, id)
export const dismissNotice = () => set({ notice: null })

async function remove(id: string, notice: string | null): Promise<void> {
  access.delete(id)
  const accounts = state.accounts.filter((a) => a.id !== id)
  await keep(accounts, state.activeId === id ? accounts[0]?.id ?? null : state.activeId, notice)
  await eraseVault(tokenKey(id))
}

// Leaves the phone first: without internet the person still gets out
export async function signOut(id: string): Promise<void> {
  const refreshToken = await readVault(tokenKey(id))
  await remove(id, null)
  if (refreshToken) await endOnServer(refreshToken)
}

const isOver = (error: unknown) => error instanceof ApiError && error.status === 401
const sessionOver = () => new ApiError(401, 'Sua sessão terminou. Entre de novo.')

async function renew(id: string): Promise<string> {
  const refreshToken = await readVault(tokenKey(id))
  const held = async () => (await readVault(tokenKey(id))) === refreshToken
  try {
    if (!refreshToken) throw sessionOver()
    const tokens = await send<Tokens>('/auth/app/refresh', { method: 'POST', body: { refreshToken, appVersion } })
    // Signed out, or signed in again, while it was on its way
    if (!(await held())) return access.get(id) ?? Promise.reject(sessionOver())
    await writeVault(tokenKey(id), tokens.refreshToken)
    access.set(id, tokens.accessToken)
    return tokens.accessToken
  } catch (error) {
    // Only this answer ends the session: a busy server or no internet passes
    const account = state.accounts.find((a) => a.id === id)
    if (isOver(error) && account && (await held())) await remove(id, `Sua sessão na ${account.orgName} terminou. Entre de novo.`)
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
