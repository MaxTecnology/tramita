import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { LIST_KEY, notificationsApi, UNREAD_KEY } from '@/components/shared/notifications'

// The client has this conversation on screen: its office messages are read (the bell is the source of
// "unread"), and every counter follows. `loadedAt` is when the messages were last loaded (0: not yet, nothing
// is read). It counts on every load, not only when a line appears: a message can reach the screen before its
// notice exists, and the notice then reloads the conversation. `id` null: whoever looks is not the client.
export function useReadConversation(kind: 'task' | 'request', id: string | null, loadedAt: number) {
  const queryClient = useQueryClient()
  useEffect(() => {
    if (!id || !loadedAt) return
    void (kind === 'task' ? notificationsApi.readByTask(id) : notificationsApi.readByRequest(id))
      .then(({ data }) => {
        if (data.count === 0) return // nothing was unread: the counters are right
        for (const queryKey of [['portal-conversations'], ['portal-home'], ['portal-requests-month'], UNREAD_KEY, LIST_KEY]) queryClient.invalidateQueries({ queryKey })
      })
      .catch(() => undefined) // stays unread, and is tried again the next time it loads
  }, [kind, id, loadedAt])
}
