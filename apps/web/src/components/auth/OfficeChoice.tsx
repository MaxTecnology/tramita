import { isAxiosError } from 'axios'
import { ChevronRight } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import type { SessionResponse } from '@/lib/session'

// What the login answers when the same e-mail and password open more than one access
export interface OfficeChoiceData {
  choiceToken: string
  accounts: { id: string; role: string; orgName: string | null }[]
}

const accessLabel = (role: string) =>
  role === 'CLIENT' ? 'Portal do cliente' : role === 'MASTER' ? 'Administração do Tramita' : 'Equipe do escritório'

interface Props {
  choice: OfficeChoiceData
  onEntered: (session: SessionResponse) => void
  // Back to the form; with a message when the choice is no longer valid
  onBack: (message?: string) => void
}

export function OfficeChoice({ choice, onEntered, onBack }: Props) {
  const [entering, setEntering] = useState(false)
  const [error, setError] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  // The form is gone: whoever uses a screen reader or the keyboard lands on the new question
  useEffect(() => heading.current?.focus(), [])

  // The buttons go disabled while entering and lose the focus: a failed try gives it back
  const tried = useRef<HTMLButtonElement | null>(null)
  useEffect(() => { if (error) tried.current?.focus() }, [error])

  async function enter(accountId: string, button: HTMLButtonElement) {
    tried.current = button
    setError('')
    setEntering(true)
    try {
      const { data } = await api.post<SessionResponse>('/auth/login/office', { choiceToken: choice.choiceToken, accountId })
      onEntered(data)
    } catch (err) {
      const status = isAxiosError(err) ? err.response?.status : undefined
      const message = isAxiosError<{ message?: string }>(err) ? err.response?.data?.message : undefined
      if (status === 401) {
        onBack(message ?? 'A escolha expirou. Entre de novo.')
        return
      }
      // Too many tries: the server says how long to wait
      setError((status === 429 && message) || 'Não foi possível entrar. Tente de novo.')
      setEntering(false)
    }
  }

  return (
    <>
      <h2 ref={heading} tabIndex={-1} className="text-2xl font-semibold text-foreground mb-1 outline-none">Escolha a contabilidade</h2>
      <p className="text-muted-foreground text-sm mb-6">Seu e-mail tem acesso a mais de uma. Para trocar depois, saia e entre de novo.</p>
      <ul className="space-y-2">
        {choice.accounts.map((account) => (
          <li key={account.id}>
            <button
              type="button"
              disabled={entering}
              onClick={(e) => enter(account.id, e.currentTarget)}
              className="flex w-full items-center gap-3 rounded-md border border-border bg-card px-4 py-3 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
            >
              <span className="min-w-0 flex-1">
                <span className="block break-words font-medium text-foreground">{account.orgName ?? 'AutoHubs'}</span>{' '}
                <span className="block text-sm text-muted-foreground">{accessLabel(account.role)}</span>
              </span>
              <ChevronRight size={18} aria-hidden className="shrink-0 text-muted-foreground" />
            </button>
          </li>
        ))}
      </ul>
      {error && <p role="alert" className="mt-4 text-sm text-danger-text">{error}</p>}
      <Button type="button" variant="ghost" disabled={entering} onClick={() => onBack()} className="mt-4 w-full">Usar outro e-mail</Button>
    </>
  )
}
