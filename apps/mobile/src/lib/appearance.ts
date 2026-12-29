import { useSyncExternalStore } from 'react'
import { Appearance } from 'react-native'
import { File, Paths } from 'expo-file-system'

// Of this phone, not of an office. In a file, read at once: from the vault the app would open in the wrong colors first
export type Theme = 'auto' | 'light' | 'dark'
export const THEMES: { id: Theme; label: string }[] = [{ id: 'auto', label: 'Igual ao celular' }, { id: 'light', label: 'Claro' }, { id: 'dark', label: 'Escuro' }]

const file = () => new File(Paths.document, 'theme')
let theme: Theme = 'auto'
const listeners = new Set<() => void>()
function apply(next: Theme): void {
  // Never chosen: the app does not touch it
  if (next === 'auto' && theme === 'auto') return
  theme = next
  Appearance.setColorScheme(next)
  for (const listener of listeners) listener()
}

export function loadTheme(): void {
  try {
    const saved = file().exists ? file().textSync() : ''
    apply(THEMES.find((t) => t.id === saved)?.id ?? 'auto')
  } catch { /* unreadable: the phone decides */ }
}
// Applied even if it cannot be saved: then it throws, and lasts until the app is closed
export function chooseTheme(next: Theme): void {
  apply(next)
  const place = file()
  if (!place.exists) place.create()
  place.writeSync(next)
}
export const useTheme = () => useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener) } }, () => theme)
