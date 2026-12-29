import { useSyncExternalStore } from 'react'
import { ApiError, isPassing, appVersion, device, send, type SendOptions } from '@/lib/api'
import { dropLock } from '@/lib/lock'
import { eraseVault, onFirstOpening, readVault, writeVault } from '@/lib/vault'

// One session per accounting office. In the vault: the list, the one in use and each refresh token. The access
// token (15 minutes) lives only in memory.
// companyId: the company of the client on screen, for who has more than one in the same office
export interface Account { id: string; name: string; orgName: string; companyId?: string }
export interface OfficeChoice { choiceToken: string; accounts: { id: string; orgName: string | null }[] }
interface Tokens { accessToken: string; refreshToken: string }
interface LoginAnswer extends Tokens { user: { id: string; name: string; orgName: string | null } }

export interface SessionState {
  // failed: the vault could not be read. Nobody is signed out for that
  status: 'loading' | 'ready' | 'failed'
  accounts: Account[]
  activeId: string | null
  notice: string | null
  // How many times someone entered in this opening: entering again in the same office is another session
  entries: number
}

const ACCOUNTS = 'tramita.accounts'
// Sessions that left this phone and the server does not know yet
const LEFT = 'tramita.left'
const MAX_LEFT = 15
// The choice about the notices (push.ts)
export const PUSH_CHOICE = 'tramita.push'
const tokenKey = (id: string) => `tramita.token.${id}`

let state: SessionState = { status: 'loading', accounts: [], activeId: null, notice: null, entries: 0 }
const listeners = new Set<() => void>()
const access = new Map<string, string>()
const renewals = new Map<string, Promise<string>>()

export const getState = () => state
function set(change: Partial<SessionState>): void {
  state = { ...state, ...change }
  for (const listener of listeners) listener()
}
export function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
export const useSession = () => useSyncExternalStore(subscribe, getState)

async function forgetChoices(): Promise<void> {
  await dropLock().catch(() => undefined)
  await eraseVault(PUSH_CHOICE).catch(() => undefined)
}

async function readAccounts(): Promise<Pick<SessionState, 'accounts' | 'activeId'>> {
  const saved = await readVault(ACCOUNTS)
  try {
    if (saved) return JSON.parse(saved) as Pick<SessionState, 'accounts' | 'activeId'>
  } catch {
    // Damaged: signing in again is a way out, an app that never opens is not. Who enters next does not inherit the lock
    await forgetChoices()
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
        if (refreshToken) await noteLeaving(refreshToken)
        await eraseVault(tokenKey(id))
      }
      await eraseVault(ACCOUNTS)
      await eraseVault(PUSH_CHOICE)
      await dropLock()
    })
    set({ status: 'ready', ...(await readAccounts()) })
    void endPending()
  } catch {
    set({ status: 'failed' })
  }
}

async function readLeft(): Promise<string[]> {
  const saved = await readVault(LEFT)
  try {
    const left: unknown = saved ? JSON.parse(saved) : []
    return Array.isArray(left) ? left.filter((t) => typeof t === 'string') : []
  } catch {
    return []
  }
}
const writeLeft = (left: string[]) => (left.length > 0 ? writeVault(LEFT, JSON.stringify(left.slice(-MAX_LEFT))) : eraseVault(LEFT))

// Written down before the phone forgets the session: without internet the server would go on sending the notices
// of who left to this phone. Not being able to write it does not hold the person
const noteLeaving = async (refreshToken: string) => {
  await readLeft().then((left) => writeLeft([...left, refreshToken])).catch(() => undefined)
}

// The API answers 204 even for a session it does not know, and 400 for what is not a token. Any other answer came from
// something in between, and is worth another try later
const isNotAToken = (error: unknown) => error instanceof ApiError && error.status === 400

async function endOnServer(refreshToken: string): Promise<void> {
  await send('/auth/app/logout', { method: 'POST', body: { refreshToken } }).catch((error: unknown) => { if (!isNotAToken(error)) throw error })
  await inOrder(async () => {
    const left = await readLeft()
    if (left.includes(refreshToken)) await writeLeft(left.filter((t) => t !== refreshToken))
  })
}

// When the app opens and when the person comes back to it
export async function endPending(): Promise<void> {
  // One without an answer waits for the next time, without holding the others
  for (const refreshToken of await readLeft().catch(() => [])) await endOnServer(refreshToken).catch(() => undefined)
}

const add = ({ user, accessToken, refreshToken }: LoginAnswer) => inOrder(async () => {
  // Left behind by whoever was here before
  if (state.accounts.length === 0) await forgetChoices()
  const replaced = await readVault(tokenKey(user.id))
  await writeVault(tokenKey(user.id), refreshToken)
  if (replaced) await noteLeaving(replaced)
  access.set(user.id, accessToken)
  const { companyId } = state.accounts.find((a) => a.id === user.id) ?? {}
  const account = { id: user.id, name: user.name, orgName: user.orgName ?? 'Contabilidade', companyId }
  await keep([...state.accounts.filter((a) => a.id !== user.id), account], user.id)
  set({ entries: state.entries + 1 })
  // There is internet now: also for who left without it, or their notices would go on arriving here
  void (replaced ? endOnServer(replaced).catch(() => undefined) : Promise.resolve()).then(endPending)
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
export const chooseCompany = (id: string, companyId: string) => inOrder(async () => {
  await keep(state.accounts.map((a) => (a.id === id ? { ...a, companyId } : a)), state.activeId, state.notice)
})
export const renamePerson = (id: string, name: string) => inOrder(async () => {
  await keep(state.accounts.map((a) => (a.id === id ? { ...a, name } : a)), state.activeId, state.notice)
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
  if (accounts.length === 0) await forgetChoices()
}

// Leaves the phone first: without internet the person still gets out
export const signOut = (id: string) => inOrder(async () => {
  const refreshToken = await readVault(tokenKey(id))
  if (refreshToken) await noteLeaving(refreshToken)
  try {
    await remove(id, null)
  } finally {
    if (refreshToken) endOnServer(refreshToken).catch(() => undefined)
  }
})

const isOver = (error: unknown) => error instanceof ApiError && error.status === 401
const sessionOver = () => new ApiError(401, 'Sua sessão terminou. Entre de novo.')

async function renew(id: string): Promise<string> {
  // Without an answer, the server may already have replaced the token: until the next renewal none is trusted
  access.delete(id)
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

// The refresh token in force of every office on this phone. Renewed first where this opening has not used it yet: one
// whose last answer was lost is refused outside /refresh
export async function heldTokens(): Promise<string[]> {
  for (const { id } of [...state.accounts]) {
    if (!access.has(id)) await renewOnce(id).catch((error: unknown) => { if (!isOver(error)) throw error })
  }
  return inOrder(async () => {
    const tokens = await Promise.all(state.accounts.map((a) => readVault(tokenKey(a.id))))
    return tokens.filter((t) => t !== null)
  })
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

// Ends every other session of the person in this office. This one goes on only if the server is told which it is
export async function changePassword(id: string, currentPassword: string, newPassword: string): Promise<void> {
  // The server takes the token in force or the one before it: just renewed, there is room for another renewal halfway.
  // Failing here nothing was sent, unlike no answer to the change itself
  await renewOnce(id).catch((error: unknown) => { throw error instanceof ApiError && isPassing(error) ? new ApiError(400, error.message) : error })
  const keepRefreshToken = await readVault(tokenKey(id))
  if (!keepRefreshToken) throw sessionOver()
  await request(id, '/auth/change-password', { method: 'POST', body: { currentPassword, newPassword, keepRefreshToken } })
}
