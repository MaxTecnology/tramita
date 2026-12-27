import * as LocalAuthentication from 'expo-local-authentication'
import { eraseVault, readVault, writeVault } from '@/lib/vault'

// The biometrics only opens the app: the session is the same with or without it
const LOCK = 'tramita.lock'
export const LOCK_AFTER_MS = 60_000

export const isLockOn = async () => (await readVault(LOCK)) === 'on'
export const turnLockOff = () => eraseVault(LOCK)

export type Unlock = 'ok' | 'cancelled' | 'unavailable'
// Falls back to the code of the phone. unavailable: the phone has no code nor biometrics any more
export async function unlock(): Promise<Unlock> {
  const result = await LocalAuthentication.authenticateAsync({ promptMessage: 'Abrir o Tramita', cancelLabel: 'Cancelar', fallbackLabel: 'Usar o código do celular' })
  if (result.success) return 'ok'
  return ['not_enrolled', 'not_available', 'passcode_not_set'].includes(result.error) ? 'unavailable' : 'cancelled'
}

// Proves it works before being trusted: otherwise the person would be locked out
export async function turnLockOn(): Promise<Unlock> {
  const result = await unlock()
  if (result === 'ok') await writeVault(LOCK, 'on')
  return result
}

// Out for too long. A clock set back counts as too long
export function mustLock(leftAt: number, now: number): boolean {
  return now < leftAt || now - leftAt >= LOCK_AFTER_MS
}
