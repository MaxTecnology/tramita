import { isAxiosError } from 'axios'
import { api } from './api'

function fileNameFrom(disposition: unknown): string | null {
  if (typeof disposition !== 'string') return null
  const match = /filename="?([^";]+)"?/i.exec(disposition)
  return match ? match[1] : null
}

// The API answers errors as JSON, but a blob request gets them as a Blob: read the message back
async function errorMessage(err: unknown): Promise<string | null> {
  if (!isAxiosError(err)) return null
  const data: unknown = err.response?.data
  if (!(data instanceof Blob)) return null
  try {
    const parsed: unknown = JSON.parse(await data.text())
    const message = typeof parsed === 'object' && parsed !== null ? Reflect.get(parsed, 'message') : null
    return typeof message === 'string' ? message : null
  } catch {
    return null
  }
}

export class DownloadError extends Error {
  constructor(message: string, readonly status: number | null) {
    super(message)
    this.name = 'DownloadError'
  }
}

// Downloads a file the API generates (signed-in request, so a plain link would not do)
export async function downloadFile(url: string, fallbackName: string): Promise<void> {
  let blob: Blob
  let name = fallbackName
  try {
    const res = await api.get<Blob>(url, { responseType: 'blob' })
    blob = res.data
    name = fileNameFrom(res.headers['content-disposition']) ?? fallbackName
  } catch (err) {
    const status = isAxiosError(err) ? err.response?.status ?? null : null
    throw new DownloadError((await errorMessage(err)) ?? 'Não foi possível baixar o arquivo. Tente de novo.', status)
  }
  const href = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = href
  link.download = name
  document.body.appendChild(link)
  link.click()
  link.remove()
  // Some browsers start reading the file only after click() returns: freeing it right away cancels it
  setTimeout(() => URL.revokeObjectURL(href), 60_000)
}
