import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { LIST_KEY, notificationsApi, UNREAD_KEY } from '@/components/shared/notifications'

// The client has this conversation on screen: its office messages are read (the bell is the source of
// "unread"), and every counter follows. `id` null: nothing open.
export function useReadConversation(kind: 'task' | 'request', id: string | null) {
  const queryClient = useQueryClient()
  useEffect(() => {
    if (!id) return
    void (kind === 'task' ? notificationsApi.readByTask(id) : notificationsApi.readByRequest(id))
      .then(() => {
        for (const queryKey of [['portal-conversations'], ['portal-home'], ['portal-requests-month'], UNREAD_KEY, LIST_KEY]) queryClient.invalidateQueries({ queryKey })
      })
      .catch(() => undefined) // stays unread, and is tried again the next time it opens
  }, [kind, id])
}
