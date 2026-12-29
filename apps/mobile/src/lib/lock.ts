import { createContext, useContext, useSyncExternalStore } from 'react'
import * as LocalAuthentication from 'expo-local-authentication'
import { eraseVault, readVault, writeVault } from '@/lib/vault'

// The biometrics only opens the app: the session is the same with or without it
const LOCK = 'tramita.lock'
export const LOCK_AFTER_MS = 60_000

// Known at once: when the app leaves the front there is no time to read the vault
let on = false
const listeners = new Set<() => void>()
export const isLockOn = () => on
function set(next: boolean): void {
  on = next
  for (const listener of listeners) listener()
}
function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
export const useLockOn = () => useSyncExternalStore(subscribe, isLockOn)

// Unreadable: asks, instead of opening
export async function loadLock(): Promise<void> {
  set(await readVault(LOCK).then((saved) => saved === 'on', () => true))
}
export async function dropLock(): Promise<void> {
  set(false)
  await eraseVault(LOCK)
}

// The screens stay mounted under the cover: what depends on the person seeing it asks here
export const CoveredContext = createContext(false)
export const useIsCovered = () => useContext(CoveredContext)

export type Unlock = 'ok' | 'cancelled' | 'unavailable'
// Falls back to the code of the phone. unavailable: the phone has no code nor biometrics any more
export async function unlock(): Promise<Unlock> {
  const result = await LocalAuthentication.authenticateAsync({ promptMessage: 'Abrir o Tramita', cancelLabel: 'Cancelar', fallbackLabel: 'Usar o código do celular' })
  if (result.success) return 'ok'
  return ['not_enrolled', 'not_available', 'passcode_not_set'].includes(result.error) ? 'unavailable' : 'cancelled'
}

// Both ways ask first: turning it on proves that it works, or the person would be locked out; turning it off
// is not for whoever just picked up an open phone
export async function changeLock(next: boolean): Promise<Unlock> {
  const result = await unlock()
  if (result !== 'ok') return result
  if (next) {
    await writeVault(LOCK, 'on')
    set(true)
  } else await dropLock()
  return result
}

// Out for too long. A clock set back counts as too long
export function mustLock(leftAt: number, now: number): boolean {
  return now < leftAt || now - leftAt >= LOCK_AFTER_MS
}
