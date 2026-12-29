import { useEffect, useSyncExternalStore } from 'react'
import { Alert } from 'react-native'
import { ApiError, isPassing } from '@/lib/api'
import { clearSending, discard, type Picked } from '@/lib/files'
import { getState, subscribe as onSession } from '@/lib/session'

// The files on their way to the office. Outside the screens: changing the month or the company does not lose one, nor
// hides that it failed. tried: the server may already have it. before: when the previous file had been sent.
// sentAt: the office has it; kept until a list read after that
// name: known even after the file is gone
export interface Upload { accountId: string; name: string; file: Picked | null; before: string | null; sending: boolean; tried: boolean; sentAt: number | null; error: Error | null }
export interface Way { send: (file: Picked) => Promise<unknown>; arrived: (file: Picked, before: string | null) => Promise<boolean>; refresh: () => unknown }

let uploads: Record<string, Upload> = {}
const listeners = new Set<() => void>()
const watched = new Map<string, number>()

function put(key: string, upload: Upload | null): void {
  const { [key]: _old, ...others } = uploads
  uploads = upload ? { ...others, [key]: upload } : others
  for (const listener of listeners) listener()
}
function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

// seen: the person has this document in front of them
export function useUpload(key: string, seen: boolean): Upload | null {
  useEffect(() => {
    if (!seen) return
    watched.set(key, (watched.get(key) ?? 0) + 1)
    return () => { watched.set(key, (watched.get(key) ?? 1) - 1) }
  }, [key, seen])
  return useSyncExternalStore(subscribe, () => uploads[key] ?? null)
}

// All those whose key starts the same way, in the order they were chosen
export function useUploads(prefix: string, seen: boolean): [string, Upload][] {
  const all = useSyncExternalStore(subscribe, () => uploads)
  const mine = Object.entries(all).filter(([key]) => key.startsWith(prefix))
  const keys = mine.map(([key]) => key).join('\n')
  useEffect(() => {
    if (!seen || !keys) return
    const now = keys.split('\n')
    for (const key of now) watched.set(key, (watched.get(key) ?? 0) + 1)
    return () => { for (const key of now) watched.set(key, (watched.get(key) ?? 1) - 1) }
  }, [keys, seen])
  return mine
}
export function dropUploads(prefix: string) {
  for (const key of Object.keys(uploads)) if (key.startsWith(prefix)) dropUpload(key)
}
// What they were chosen for now exists. Returns the new keys
export function moveUploads(from: string, to: string): string[] {
  const moving = Object.keys(uploads).filter((key) => key.startsWith(from))
  uploads = Object.fromEntries(Object.entries(uploads).map(([key, upload]) => [key.startsWith(from) ? to + key.slice(from.length) : key, upload]))
  for (const listener of listeners) listener()
  return moving.map((key) => to + key.slice(from.length))
}

// Given up, or already with the office. One on its way is not touched
export function dropUpload(key: string): void {
  const upload = uploads[key]
  if (!upload || upload.sending) return
  if (upload.file) discard(upload.file)
  put(key, null)
}

export function prepare(key: string, accountId: string, file: Picked, before: string | null): void {
  if (uploads[key]?.sending) return discard(file)
  dropUpload(key)
  put(key, { accountId, name: file.name, file, before, sending: false, tried: false, sentAt: null, error: null })
}

// Worth keeping the file for another try
const canTryAgain = (error: Error) => isPassing(error) || (error instanceof ApiError && error.status === 429)

export async function sendUpload(key: string, way: Way): Promise<void> {
  if (!uploads[key]?.sending) await run(key, way)
}
// Several at once would share a weak connection until all of them ran out of time. The ones waiting count as being sent
export async function sendInTurn(keys: string[], way: Way): Promise<void> {
  for (const key of keys) { const upload = uploads[key]; if (upload) put(key, { ...upload, sending: true }) }
  for (const key of keys) await run(key, way)
}
async function run(key: string, way: Way): Promise<void> {
  const upload = uploads[key]
  if (!upload?.file) return
  const { file, tried, before } = upload
  put(key, { ...upload, sending: true, tried: true, error: null })
  try {
    // A second try only after knowing that the first did not arrive: the office would receive it twice
    if (!tried || !(await way.arrived(file, before))) {
      await way.send(file).catch(async (error: Error) => {
        if (!isPassing(error) || !(await way.arrived(file, before).catch(() => false))) throw error
      })
    }
    discard(file)
    if (uploads[key]?.file === file) put(key, { ...upload, file: null, sending: false, tried: true, sentAt: Date.now(), error: null })
    void way.refresh()
  } catch (e) {
    const error = e instanceof Error ? e : new Error('upload')
    const keep = canTryAgain(error) && uploads[key]?.file === file
    if (!keep) discard(file)
    // Signed out meanwhile
    if (uploads[key]?.file !== file) return
    put(key, { ...upload, file: keep ? file : null, sending: false, tried: true, error })
    void way.refresh()
    if (watched.get(key)) return
    // Not the name of the file: on the iPhone this shows over the lock
    const orgName = getState().accounts.find((a) => a.id === upload.accountId)?.orgName ?? 'o escritório'
    Alert.alert('Envio não confirmado', `Um arquivo para ${orgName} pode não ter chegado. Confira no aplicativo antes de mandar de novo.`)
  }
}

// However an access leaves the phone, its files leave too, and with the last one everything the camera and the pickers left
let before = getState().accounts
onSession(() => {
  const { accounts } = getState()
  if (accounts === before) return
  const hadSome = before.length > 0
  before = accounts
  for (const [key, upload] of Object.entries(uploads)) {
    if (accounts.some((a) => a.id === upload.accountId)) continue
    if (upload.file) discard(upload.file)
    put(key, null)
  }
  if (hadSome && accounts.length === 0) clearSending()
})
