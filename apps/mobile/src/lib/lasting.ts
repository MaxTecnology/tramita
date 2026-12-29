import { useMutation, useMutationState, useQueryClient } from '@tanstack/react-query'

// A mutation read from the cache, not from the screen: on its way, or refused, it is still known after leaving and
// coming back. The key starts with the accountId
export function useLasting<Input, Output>(mutationKey: string[], { run, done, failed }: {
  run: (input: Input) => Promise<Output>; done: (output: Output) => unknown; failed: () => void
}) {
  const cache = useQueryClient().getMutationCache()
  const last = useMutationState({ filters: { mutationKey }, select: ({ state }) => ({ sending: state.status === 'pending', error: state.error }) }).at(-1)
  const { mutate } = useMutation({ mutationKey, mutationFn: run, onSuccess: done, onError: failed })
  const forget = () => { for (const m of cache.findAll({ mutationKey })) if (m.state.status !== 'pending') cache.remove(m) }
  return { sending: last?.sending ?? false, error: last?.error ?? null, send: mutate, forget }
}
