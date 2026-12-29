import { useSyncExternalStore } from 'react'
import { getState, subscribe as onSession } from '@/lib/session'

// What was typed and not sent, outside the screens: changing the tab or the month does not lose it.
// Only in memory, and gone with the access it belongs to. Keys start with the accountId
let drafts: Record<string, string> = {}
const listeners = new Set<() => void>()

function replace(next: Record<string, string>): void {
  drafts = next
  for (const listener of listeners) listener()
}
export function setDraft(key: string, text: string | null): void {
  const { [key]: _old, ...others } = drafts
  replace(text === null ? others : { ...others, [key]: text })
}
// Sent: gone, unless something else was typed meanwhile
export function dropSent(key: string, sent: string): void {
  if (drafts[key] === sent) setDraft(key, null)
}
export function useDraft(key: string): string | null {
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener) } }, () => drafts[key] ?? null)
}

onSession(() => {
  const { accounts } = getState()
  const kept = Object.entries(drafts).filter(([key]) => accounts.some((a) => key.startsWith(`${a.id}/`)))
  if (kept.length < Object.keys(drafts).length) replace(Object.fromEntries(kept))
})
