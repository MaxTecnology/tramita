// The phone's vault and disk, in memory. No test leaves the machine: fetch must be answered by the test itself
const mockVault = new Map<string, string>()
const mockFiles = new Set<string>()
Object.assign(globalThis, { mockVault, mockFiles })

jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: jest.fn(async (key: string) => mockVault.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => { mockVault.set(key, value) }),
  deleteItemAsync: jest.fn(async (key: string) => { mockVault.delete(key) }),
}))
jest.mock('expo-file-system', () => ({
  Paths: { document: 'document' },
  File: class {
    path: string
    constructor(...parts: string[]) { this.path = parts.join('/') }
    get exists() { return mockFiles.has(this.path) }
    create() { mockFiles.add(this.path) }
  },
}))
jest.mock('expo-device', () => ({ modelName: 'iPhone 14' }))
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: '1.0.0' } } }))

process.env.EXPO_PUBLIC_API_URL = 'http://api.test'
globalThis.fetch = jest.fn(async (url: unknown) => { throw new Error(`fetch not answered by the test: ${String(url)}`) }) as typeof fetch
