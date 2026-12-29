import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { renamePerson, request } from '@/lib/session'

export interface Profile { id: string; name: string; email: string; phone: string | null }
const keyOf = (accountId: string) => [accountId, 'profile']

export function useProfile(accountId: string) {
  return useQuery({ queryKey: keyOf(accountId), queryFn: () => request<Profile>(accountId, '/auth/me') })
}
interface Typed { name: string; phone: string }
export function useSaveProfile(accountId: string, saved: (sent: Typed) => void) {
  const queries = useQueryClient()
  return useMutation({
    mutationFn: ({ name, phone }: Typed) => request<Profile>(accountId, '/auth/me', { method: 'PATCH', body: { name: name.trim(), phone: phone.trim() || null } }),
    onSuccess: async (profile, sent) => {
      // One asked before it would bring the old data back
      await queries.cancelQueries({ queryKey: keyOf(accountId) })
      queries.setQueryData(keyOf(accountId), profile)
      saved(sent)
      // Only the name shown in Mais: saved on the server all the same
      await renamePerson(accountId, profile.name).catch(() => undefined)
    },
  })
}
