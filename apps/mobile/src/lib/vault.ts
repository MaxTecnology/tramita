import * as SecureStore from 'expo-secure-store'
import { File, Paths } from 'expo-file-system'

// Keychain (iPhone) and Keystore (Android). Never copied to another phone by a backup
const OPTIONS = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }

export const readVault = (key: string) => SecureStore.getItemAsync(key)
export const writeVault = (key: string, value: string) => SecureStore.setItemAsync(key, value, OPTIONS)
export const eraseVault = (key: string) => SecureStore.deleteItemAsync(key)

// The iPhone keeps the vault when an app is deleted, but not its files: without this file, whoever installs
// it again (maybe another person) would enter straight into the old session
export async function onFirstOpening(clean: () => Promise<void>): Promise<void> {
  const mark = new File(Paths.document, 'installed')
  if (mark.exists) return
  await clean()
  mark.create()
}
