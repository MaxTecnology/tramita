import { Platform } from 'react-native'
import Constants from 'expo-constants'
import * as Device from 'expo-device'

// Far below the 60 s in which the API answers a repeated renewal with the same token
const TIMEOUT_MS = 15_000

// status null: the answer never came
export class ApiError extends Error {
  constructor(readonly status: number | null, message: string) {
    super(message)
    this.name = 'ApiError'
  }
}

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
}

const noAnswer = () => new ApiError(null, 'Sem resposta do Tramita. Confira a internet e tente de novo.')

function parse(text: string): unknown {
  try { return JSON.parse(text) } catch { return undefined }
}

const messageOf = (body: unknown) =>
  typeof body === 'object' && body !== null && 'message' in body && typeof body.message === 'string' ? body.message : null

// One request, with no session of its own (see session.ts for the signed-in ones)
export async function send<T>(path: string, { method = 'GET', params, body }: SendOptions = {}, token?: string): Promise<T> {
  const query = params ? `?${new URLSearchParams(params).toString()}` : ''
  // no-store: guides and amounts must not stay on the disk of the phone
  const headers: Record<string, string> = { Accept: 'application/json', 'Cache-Control': 'no-store' }
  if (body) headers['Content-Type'] = 'application/json'
  if (token) headers.Authorization = `Bearer ${token}`
  const url = `${baseUrl()}${path}${query}`

  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS)
  let status: number
  let ok: boolean
  let text: string
  try {
    const res = await fetch(url, { method, headers, body: body && JSON.stringify(body), signal: abort.signal })
    ;({ status, ok } = res)
    text = await res.text()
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
