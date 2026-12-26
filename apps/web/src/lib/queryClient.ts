import { QueryClient } from '@tanstack/react-query'

export const queryClient = new QueryClient({
  defaultOptions: {
    // 'always': offline, the request fails and the screen says so. The default would hold it in silence, neither
    // loading nor failed, and a save made offline would be sent later. It also turns the refetch on reconnect
    // off, so that one is asked for
    queries: { retry: 1, staleTime: 30_000, networkMode: 'always', refetchOnReconnect: true },
    mutations: { networkMode: 'always' },
  },
})
