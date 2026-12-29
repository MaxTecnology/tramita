import { useEffect, useSyncExternalStore } from 'react'
import { AppState, Platform } from 'react-native'
import Constants from 'expo-constants'
import * as Notifications from 'expo-notifications'
import { useRouter } from 'expo-router'
import { useQueryClient } from '@tanstack/react-query'
import { send } from '@/lib/api'
import { useIsCovered } from '@/lib/lock'
import { openNotice } from '@/lib/notices'
import { endPending, getState, heldTokens, PUSH_CHOICE, switchTo, useSession } from '@/lib/session'
import { eraseVault, readVault, writeVault } from '@/lib/vault'

// The notices on this phone, for every office open in it. One switch, and only the person moves it.
// ask: never answered here, even if the phone already allows it: who enters does not inherit the yes of another. blocked: refused in the phone, only its settings bring it back.
// unavailable: this build has no Expo project to receive from
export type PushStatus = 'unavailable' | 'ask' | 'on' | 'off' | 'blocked'

const AGAIN_AFTER_MS = 60 * 60_000
const PHONE_TIMEOUT_MS = 15_000
const projectId = (): string | undefined => {
  const id: unknown = Constants.expoConfig?.extra?.eas?.projectId
  return typeof id === 'string' && id ? id : undefined
}

let status: PushStatus = 'unavailable'
const listeners = new Set<() => void>()
function set(next: PushStatus): void {
  status = next
  for (const listener of listeners) listener()
}
function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
export const usePushStatus = () => useSyncExternalStore(subscribe, () => status)

// One thing at a time: turning off while it registers must not end up on
let last: Promise<unknown> = Promise.resolve()
function inOrder<T>(change: () => Promise<T>): Promise<T> {
  const next = last.then(change, change)
  last = next.catch(() => undefined)
  return next
}

// Apple, Google and Expo may never answer, and everything here waits in line
function answered<T>(asked: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('The phone did not answer')), PHONE_TIMEOUT_MS) })
  return Promise.race([asked, late]).finally(() => clearTimeout(timer))
}

async function currentStatus(): Promise<PushStatus> {
  if (!projectId()) return 'unavailable'
  const choice = await readVault(PUSH_CHOICE)
  if (choice === 'off') return 'off'
  const { granted, canAskAgain } = await Notifications.getPermissionsAsync()
  if (!granted && !canAskAgain) return 'blocked'
  if (choice === null) return 'ask'
  return granted ? 'on' : 'off'
}

const tell = (pushToken: string | null, refreshTokens: string[]) => send('/auth/app/push', { method: 'PUT', body: { pushToken, refreshTokens } })

// Android 13 only asks after there is a channel, and shows each notice through one
async function openChannel(): Promise<void> {
  if (Platform.OS === 'android') await Notifications.setNotificationChannelAsync('default', { name: 'Avisos do escritório', importance: Notifications.AndroidImportance.HIGH })
}

let registeredAt: number | null = null
async function register(): Promise<void> {
  registeredAt = null
  set(await currentStatus())
  if (status !== 'on') return
  await openChannel()
  const { data } = await answered(Notifications.getExpoPushTokenAsync({ projectId: projectId() }))
  // Read last, as they age in a minute. An office left out is turned off by the server: with any renewal failing, all
  // wait for the next time
  const refreshTokens = await heldTokens()
  if (refreshTokens.length === 0) return
  await tell(data, refreshTokens)
  registeredAt = Date.now()
}
// Fails quietly: it is tried again when the person comes back to the app
export const syncPush = () => inOrder(register).catch(() => undefined)

// The person may have just changed it in the settings of the phone. The server is only told again after a while
const refreshPush = () => inOrder(async () => {
  const now = await currentStatus()
  if (now === 'on' && (registeredAt === null || Date.now() - registeredAt > AGAIN_AFTER_MS)) return register()
  if (now !== 'on') registeredAt = null
  set(now)
}).catch(() => undefined)

export const turnPushOn = () => inOrder(async () => {
  await openChannel()
  await Notifications.requestPermissionsAsync()
  await writeVault(PUSH_CHOICE, 'on')
  await register().catch(() => undefined)
  return status
})

// The server first: said to be off with the notices still arriving would be worse than an error
export const turnPushOff = () => inOrder(async () => {
  if (status === 'on') await tell(null, await heldTokens())
  registeredAt = null
  await writeVault(PUSH_CHOICE, 'off')
  set('off')
})

// Who enters next chooses for themselves, and the phone stops at once. Where that needs internet (Android), the pending
// end of the session (session.ts) makes the server stop
const forget = () => inOrder(async () => {
  registeredAt = null
  // Again after session.ts: turning it on may have been halfway
  await eraseVault(PUSH_CHOICE).catch(() => undefined)
  await currentStatus().then(set, () => undefined)
  await answered(Notifications.unregisterForNotificationsAsync())
}).catch(() => undefined)

const told = (notification: Notifications.Notification, name: string): string | undefined => {
  const value: unknown = notification.request.content.data?.[name]
  return typeof value === 'string' ? value : undefined
}
const accountOf = (notification: Notifications.Notification) => told(notification, 'accountId') ?? null

// Still on the screen of the phone, or arrived after they left
async function clearNoticesOfWhoLeft(): Promise<void> {
  for (const n of await Notifications.getPresentedNotificationsAsync()) {
    const id = accountOf(n)
    if (id && !getState().accounts.some((a) => a.id === id)) await Notifications.dismissNotificationAsync(n.request.identifier)
  }
}

// With nobody here, the phone is told to stop every time: the last try may have been without internet
function update(whoIsHere: () => Promise<void>): void {
  clearNoticesOfWhoLeft().catch(() => undefined)
  void (getState().accounts.length > 0 ? whoIsHere() : forget())
}

export function usePush(): void {
  const { accounts, entries, status: session } = useSession()
  const queries = useQueryClient()
  const key = accounts.map((a) => a.id).join()

  useEffect(() => {
    if (session === 'ready') update(syncPush)
  }, [key, entries, session])

  useEffect(() => {
    const back = AppState.addEventListener('change', (next) => {
      if (next !== 'active' || getState().status !== 'ready') return
      void endPending()
      update(refreshPush)
    })
    // Also called by our own registration, when registeredAt is still empty
    const renewed = Notifications.addPushTokenListener(() => { if (registeredAt !== null) void syncPush() })
    const arrived = Notifications.addNotificationReceivedListener((n) => { void queries.invalidateQueries({ queryKey: [accountOf(n)] }) })
    return () => { back.remove(); renewed.remove(); arrived.remove() }
  }, [queries])
}

// The tap opens what the notice is about, in its office. One no longer on this phone opens nothing.
// Goes beside the screens, under the lock: before the person unlocks there may be no screen to open it in
export function useNoticeTap(): void {
  const queries = useQueryClient()
  const router = useRouter()
  const covered = useIsCovered()
  const response = Notifications.useLastNotificationResponse()
  useEffect(() => {
    if (!response || covered) return
    Notifications.clearLastNotificationResponse()
    const { notification } = response
    const id = accountOf(notification)
    const { accounts, activeId } = getState()
    if (!id || !accounts.some((a) => a.id === id)) return
    switchTo(id).then(() => {
      // What is open belongs to the other office
      if (id !== activeId) router.dismissTo('/')
      return openNotice(router, queries, id, {
        id: told(notification, 'notificationId'), type: told(notification, 'type'), link: told(notification, 'link'),
        clientId: told(notification, 'clientId'), taskId: told(notification, 'taskId'), requestId: told(notification, 'requestId'),
      })
    }).catch(() => undefined)
  }, [response, covered, queries, router])
}
