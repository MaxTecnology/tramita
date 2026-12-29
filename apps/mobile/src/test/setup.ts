// The phone's vault and disk, in memory. No test leaves the machine: fetch must be answered by the test itself
const mockVault = new Map<string, string>()
const mockFiles = new Set<string>()
const mockSizes = new Map<string, number>()
const mockTexts = new Map<string, string>()
Object.assign(globalThis, { mockVault, mockFiles, mockSizes, mockTexts })

jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: jest.fn(async (key: string) => mockVault.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => { mockVault.set(key, value) }),
  deleteItemAsync: jest.fn(async (key: string) => { mockVault.delete(key) }),
}))
jest.mock('expo-file-system', () => {
  const join = (parts: (string | { uri: string })[]) => parts.map((p) => (typeof p === 'string' ? p : p.uri)).join('/')
  class Entry {
    uri: string
    constructor(...parts: (string | { uri: string })[]) { this.uri = join(parts) }
    get name() { return this.uri.split('/').pop() ?? '' }
  }
  return {
    Paths: { document: 'document', cache: 'cache' },
    UploadType: { MULTIPART: 1 },
    Directory: class extends Entry {
      get exists() { return [...mockFiles].some((f) => f.startsWith(`${this.uri}/`)) }
      create() {}
      delete() { for (const f of [...mockFiles]) if (f.startsWith(`${this.uri}/`)) mockFiles.delete(f) }
    },
    File: class extends Entry {
      get exists() { return mockFiles.has(this.uri) }
      get size() { return mockSizes.get(this.uri) ?? 1000 }
      create() { mockFiles.add(this.uri) }
      textSync() { return mockTexts.get(this.uri) ?? '' }
      writeSync(text: string) { if (!this.exists) throw new Error('no such file'); mockTexts.set(this.uri, text) }
      delete() { if (!mockFiles.delete(this.uri)) throw new Error('no such file') }
      async move(to: Entry) {
        mockSizes.set(to.uri, this.size)
        mockFiles.delete(this.uri)
        mockFiles.add(to.uri)
        this.uri = to.uri
      }
      // As the API sees it: the text fields and the name of the file
      async upload(url: string, options: { headers: object; parameters?: object; fieldName: string; uploadType: number; sessionType: string; signal: AbortSignal }) {
        if (!this.exists) throw new Error('no such file')
        // Any other type sends the bytes alone, which the API refuses; in the background nobody would know how it ended
        if (options.uploadType !== 1 || options.sessionType !== 'foreground') throw new Error('not a form')
        const body = JSON.stringify({ ...options.parameters, [options.fieldName]: this.name })
        const { mockFetch } = globalThis as unknown as { mockFetch: (u: string, i: object) => Promise<{ status: number; text: () => Promise<string> }> }
        const aborted = new Promise<never>((_ok, fail) => { options.signal.addEventListener('abort', () => fail(new Error('aborted'))) })
        const res = await Promise.race([mockFetch(url, { method: 'POST', headers: options.headers, body }), aborted])
        return { status: res.status, body: await res.text(), headers: {} }
      }
    },
  }
})
jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: jest.fn(async () => ({ granted: true, canAskAgain: true })),
  launchCameraAsync: jest.fn(async () => ({ canceled: true, assets: null })),
  launchImageLibraryAsync: jest.fn(async () => ({ canceled: true, assets: null })),
}))
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn(async () => ({ canceled: true, assets: null })) }))
jest.mock('expo-image-manipulator', () => ({
  SaveFormat: { JPEG: 'jpeg', PNG: 'png' },
  ImageManipulator: {
    manipulate: jest.fn(() => ({
      renderAsync: async () => ({ saveAsync: async () => { mockFiles.add('cache/ImageManipulator/out.jpg'); return { uri: 'cache/ImageManipulator/out.jpg' } }, release: () => {} }),
      release: () => {},
    })),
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
