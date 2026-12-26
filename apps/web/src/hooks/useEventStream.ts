import { useEffect, useRef } from 'react'
import { redirectToLogin } from '@/lib/auth-refresh'
import { openStreamUrl, StreamAuthError } from '@/lib/stream-ticket'

// One SSE connection (ticket auth, exponential back-off, heartbeat resets the back-off).
// `listeners` and `onBack` are read through refs, so callers can pass fresh ones every render.
// `onBack` runs when the connection returns after failing: events sent meanwhile are lost, so whoever
// listens reloads what they would have refreshed.
export function useEventStream(path: string, listeners: Record<string, (data: string) => void>, onBack: () => void, enabled = true): void {
  const listenersRef = useRef(listeners)
  listenersRef.current = listeners
  const onBackRef = useRef(onBack)
  onBackRef.current = onBack
  const esRef = useRef<EventSource | null>(null)
  const retryDelay = useRef(1000)
  const connectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    let missedEvents = false

    function scheduleRetry() {
      if (cancelled) return
      missedEvents = true
      const delay = retryDelay.current
      retryDelay.current = Math.min(delay * 2, 30_000)
      setTimeout(connect, delay)
    }

    function connect() {
      if (cancelled) return
      // 50ms delay prevents React StrictMode double-invocation from opening two
      // simultaneous connections — cleanup cancels the timer before EventSource opens
      connectTimerRef.current = setTimeout(async () => {
        if (cancelled) return
        let url: string | null
        try {
          url = await openStreamUrl(path)
        } catch (err) {
          if (err instanceof StreamAuthError) {
            redirectToLogin()
            return
          }
          scheduleRetry() // ticket request failed (network/5xx): try again with backoff
          return
        }
        if (!url || cancelled) return

        const es = new EventSource(url)
        esRef.current = es
        for (const name of Object.keys(listenersRef.current)) {
          es.addEventListener(name, (e) => listenersRef.current[name]?.(String((e as MessageEvent).data ?? '')))
        }
        es.addEventListener('heartbeat', () => { retryDelay.current = 1000 })
        es.onopen = () => {
          if (!missedEvents) return
          missedEvents = false
          onBackRef.current()
        }
        es.onerror = () => {
          es.close()
          esRef.current = null
          scheduleRetry()
        }
      }, 50)
    }

    connect()
    return () => {
      cancelled = true
      if (connectTimerRef.current) clearTimeout(connectTimerRef.current)
      esRef.current?.close()
      esRef.current = null
    }
  }, [path, enabled])
}
