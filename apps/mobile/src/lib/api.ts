import { Platform } from 'react-native'
import Constants from 'expo-constants'
import * as Device from 'expo-device'
import { File, UploadType } from 'expo-file-system'

// Far below the 60 s in which the API answers a repeated renewal with the same token
const TIMEOUT_MS = 15_000
// 20 MB on a slow mobile network
const UPLOAD_TIMEOUT_MS = 180_000

// status null: the answer never came
export class ApiError extends Error {
  constructor(readonly status: number | null, message: string) {
    super(message)
    this.name = 'ApiError'
  }
}

// Worth another try: the answer never came, or the server failed. A refusal is final
export const isPassing = (error: Error) => error instanceof ApiError && (error.status === null || error.status >= 500)

function baseUrl(): string {
  // The published app talks to no other address, whatever the machine that built it had set
  if (!__DEV__) return 'https://api.tramita.autohubs.com.br'
  // In development it has to be said, so that nobody tests against the clients' data by accident
  const url = process.env.EXPO_PUBLIC_API_URL
  if (!url) throw new Error('Defina EXPO_PUBLIC_API_URL (ver apps/mobile/README.md)')
  return url
}

export const appVersion = Constants.expoConfig?.version ?? '1.0.0'
export const platform = Platform.OS === 'ios' ? 'IOS' : 'ANDROID'
export const device = () => ({ platform, model: (Device.modelName ?? '').trim().slice(0, 100) || 'Celular', appVersion })

export const errorText = (error: unknown) => (error instanceof ApiError ? error.message : 'Não foi possível carregar. Tente de novo.')

export interface SendOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  params?: Record<string, string>
  body?: object
  // Goes as a form, always by POST, with the fields of the body before it: the API reads them in this order
  file?: { uri: string }
}

const noAnswer = () => new ApiError(null, 'Sem resposta do Tramita. Confira a internet e tente de novo.')

function parse(text: string): unknown {
  try { return JSON.parse(text) } catch { return undefined }
}

const messageOf = (body: unknown) =>
  typeof body === 'object' && body !== null && 'message' in body && typeof body.message === 'string' ? body.message : null

// One request, with no session of its own (see session.ts for the signed-in ones)
export async function send<T>(path: string, { method = 'GET', params, body, file }: SendOptions = {}, token?: string): Promise<T> {
  const query = params ? `?${new URLSearchParams(params).toString()}` : ''
  // no-store: guides and amounts must not stay on the disk of the phone
  const headers: Record<string, string> = { Accept: 'application/json', 'Cache-Control': 'no-store' }
  if (body && !file) headers['Content-Type'] = 'application/json'
  if (token) headers.Authorization = `Bearer ${token}`
  const url = `${baseUrl()}${path}${query}`

  // Final, unlike no answer: trying again with it would never work
  if (file && !new File(file.uri).exists) throw new ApiError(400, 'O arquivo não está mais no celular. Escolha de novo.')

  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), file ? UPLOAD_TIMEOUT_MS : TIMEOUT_MS)
  let status: number
  let ok: boolean
  let text: string
  try {
    if (file) {
      // foreground: in the background the iPhone would go on alone, and nobody would know how it ended
      const res = await new File(file.uri).upload(url, {
        uploadType: UploadType.MULTIPART, fieldName: 'file', sessionType: 'foreground', headers, signal: abort.signal,
        parameters: Object.fromEntries(Object.entries(body ?? {}).map(([key, value]) => [key, String(value)])),
      })
      status = res.status
      ok = status >= 200 && status < 300
      text = res.body
    } else {
      const res = await fetch(url, { method, headers, body: body && JSON.stringify(body), signal: abort.signal })
      ;({ status, ok } = res)
      text = await res.text()
    }
  } catch {
    throw noAnswer()
  } finally {
    clearTimeout(timer)
  }
  const answer = parse(text)
  // A page in place of the answer: a Wi-Fi with its own login, a proxy
  if (ok && status !== 204 && answer === undefined) throw noAnswer()
  if (ok) return answer as T
  const fallback = status >= 500 ? 'O Tramita não respondeu agora. Tente de novo em instantes.' : 'Não foi possível concluir. Tente de novo.'
  throw new ApiError(status, (status < 500 && messageOf(answer)) || fallback)
}
