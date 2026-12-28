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
jest.mock('expo-screen-capture', () => ({ preventScreenCaptureAsync: jest.fn(async () => {}), allowScreenCaptureAsync: jest.fn(async () => {}), enableAppSwitcherProtectionAsync: jest.fn(async () => {}), disableAppSwitcherProtectionAsync: jest.fn(async () => {}) }))
jest.mock('expo-device', () => ({ modelName: 'iPhone 14' }))
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: '1.0.0', extra: { eas: { projectId: 'project' } } } } }))
// Refused in the phone unless the test says otherwise
jest.mock('expo-notifications', () => ({
  AndroidImportance: { HIGH: 4 },
  getPermissionsAsync: jest.fn(async () => ({ granted: false, canAskAgain: false })),
  requestPermissionsAsync: jest.fn(async () => ({ granted: false, canAskAgain: false })),
  getExpoPushTokenAsync: jest.fn(async () => ({ type: 'expo', data: 'ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]' })),
  unregisterForNotificationsAsync: jest.fn(async () => {}),
  setNotificationChannelAsync: jest.fn(async () => null),
  getPresentedNotificationsAsync: jest.fn(async () => []),
  dismissNotificationAsync: jest.fn(async () => {}),
  addPushTokenListener: jest.fn(() => ({ remove: () => {} })),
  addNotificationReceivedListener: jest.fn(() => ({ remove: () => {} })),
  useLastNotificationResponse: jest.fn(() => null),
  clearLastNotificationResponse: jest.fn(),
}))

process.env.EXPO_PUBLIC_API_URL = 'http://api.test'

// Expo puts its own fetch, which here answers nothing, in place of the one of the test the first time something is
// loaded: both lead to the test. And no connection opens by any other way: a test must never reach a real server
const refuse = (url: unknown) => Promise.reject(new Error(`fetch not answered by the test: ${String(url)}`))
Object.assign(globalThis, { mockFetch: refuse })
const toTheTest = (url: unknown, init: unknown) => (globalThis as unknown as { mockFetch: (u: unknown, i: unknown) => unknown }).mockFetch(url, init)
globalThis.fetch = toTheTest as typeof fetch
jest.mock('expo/src/winter/fetch/index', () => ({ fetch: (url: unknown, init: unknown) => (globalThis as unknown as { mockFetch: (u: unknown, i: unknown) => unknown }).mockFetch(url, init) }))
const net = jest.requireActual<{ Socket: { prototype: { connect: unknown } } }>('net')
net.Socket.prototype.connect = () => { throw new Error('A test tried to leave the machine') }
