import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { setDraft, useDraft } from '@/lib/drafts'
import type { Picked } from '@/lib/files'
import { toInputAmount } from '@/lib/format'
import { useLasting } from '@/lib/lasting'
import { pathOf, refreshLists } from '@/lib/queries'
import { request } from '@/lib/session'
import { dropUpload, prepare, useUpload } from '@/lib/uploads'

const keyOf = (accountId: string, id: string) => `${accountId}/pay/${id}`

// The office cancelled the document
export const dropProof = (accountId: string, id: string) => dropUpload(keyOf(accountId, id))

// What was typed and chosen lasts longer than the screen: a tap on a notice of another office closes it
export function usePayment(accountId: string, { id, amount }: { id: string; amount: string | null }, toPay: boolean) {
  const queries = useQueryClient()
  const key = keyOf(accountId, id)
  // The office corrected the amount: the one typed was for the old one. The proof stays
  const typedKey = `${key}/${amount}`
  const typed = useDraft(typedKey)
  const proof = useUpload(key, true)?.file ?? null
  const refresh = () => {
    // Here too: the person may have left the document before the answer
    refreshLists(queries, accountId)
    return queries.invalidateQueries({ queryKey: [accountId, 'document', id] })
  }
  const over = () => {
    dropUpload(key)
    setDraft(typedKey, null)
  }
  // Asked again even after an error: the answer may have been lost after the server had done it
  const paying = useLasting([accountId, 'pay', id], {
    run: (paid: { amount: string; proof: Picked | null }) => request(accountId, `${pathOf(id)}/pay`, { method: 'POST', body: { amount: paid.amount }, file: paid.proof ?? undefined }),
    done: () => { over(); return refresh() },
    failed: () => { void refresh() },
  })
  const undoing = useLasting([accountId, 'undo-payment', id], {
    run: () => request(accountId, `${pathOf(id)}/pay`, { method: 'DELETE' }),
    done: refresh,
    failed: () => { void refresh() },
  })
  // Paid, here or by someone else, or only to be read: nothing of the form stays on the phone, nor an error whose
  // answer was lost
  const { sending, forget } = paying
  useEffect(() => {
    if (toPay || sending) return
    over()
    forget()
  }, [toPay, sending])
  return {
    typed: typed ?? (amount ? toInputAmount(amount) : ''),
    type: (text: string) => setDraft(typedKey, text),
    proof,
    choose: (picked: Picked) => prepare(key, accountId, picked, null),
    takeOff: () => dropUpload(key),
    sending,
    error: paying.error,
    pay: (value: string) => { undoing.forget(); paying.send({ amount: value, proof }) },
    undoing: undoing.sending,
    undoError: undoing.error,
    undo: () => { paying.forget(); undoing.send(undefined) },
  }
}
