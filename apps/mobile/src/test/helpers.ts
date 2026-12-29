import * as SecureStore from 'expo-secure-store'

// The objects the setup file keeps the vault and the disk in
const shared = globalThis as typeof globalThis & { mockVault: Map<string, string>; mockFiles: Set<string>; mockSizes: Map<string, number>; mockTexts: Map<string, string>; mockFetch: unknown }
export const vault = shared.mockVault
export const files = shared.mockFiles
export const sizes = shared.mockSizes
export const texts = shared.mockTexts

export interface Call { path: string; method: string; body: Record<string, unknown> | undefined; token: string | undefined }
type Answer = { status: number; body?: unknown }

// Answers every request of the app and remembers them. A thrown error is a phone without internet
export function answerWith(handler: (call: Call) => Answer | Promise<Answer>): Call[] {
  const calls: Call[] = []
  shared.mockFetch = jest.fn(async (url: string, init: RequestInit = {}) => {
    const headers = init.headers as Record<string, string> | undefined
    const call: Call = {
      path: url.replace('http://api.test', ''),
      method: init.method ?? 'GET',
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
      token: headers?.Authorization?.replace('Bearer ', ''),
    }
    calls.push(call)
    const { status, body } = await handler(call)
    const text = status === 204 ? '' : typeof body === 'string' && body.startsWith('<') ? body : JSON.stringify(body ?? null)
    return { ok: status < 400, status, text: async () => text }
  })
  return calls
}

export const loginAnswer = (id: string, orgName: string) => ({
  status: 200,
  body: { accessToken: `access-${id}`, refreshToken: `refresh-${id}`, user: { id, name: 'Ana Ribeiro', role: 'CLIENT', organizationId: `org-${id}`, orgName } },
})

// The vault refuses to save the list of offices, once
export function refuseTheList(): void {
  const write = jest.mocked(SecureStore.setItemAsync)
  const save = write.getMockImplementation()!
  write.mockImplementation(async (key, value) => {
    if (key !== 'tramita.accounts') return save(key, value)
    write.mockImplementation(save)
    throw new Error('keychain')
  })
}
