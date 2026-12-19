import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { isAxiosError } from 'axios'
import { MailCheck } from 'lucide-react'
import { api } from '@/lib/api'
import { useLinkValidity } from '@/lib/link-validity'
import { AuthShell } from '@/components/auth/AuthShell'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

// "Forgot my password": the answer is the same whether the e-mail is registered or not
export default function ForgotPassword() {
  const linkValidity = useLinkValidity()
  const [email, setEmail] = useState('')
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError('')
    setSending(true)
    try {
      await api.post('/auth/password/forgot', { email: email.trim() })
      setSentTo(email.trim())
    } catch (err) {
      const status = isAxiosError(err) ? err.response?.status : undefined
      setError(status === 429
        ? 'Muitos pedidos seguidos. Espere alguns minutos e tente de novo.'
        : status === 400 ? 'Confira o e-mail digitado.' : 'Não foi possível enviar agora. Tente de novo.')
    } finally {
      setSending(false)
    }
  }

  if (sentTo) {
    return (
      <AuthShell>
        <span className="flex h-11 w-11 items-center justify-center rounded-full bg-success-bg text-success-text" aria-hidden>
          <MailCheck className="h-5 w-5" />
        </span>
        <h2 className="mt-5 text-2xl font-semibold text-foreground">Confira seu e-mail</h2>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          Se <strong className="font-medium text-foreground">{sentTo}</strong> estiver cadastrado no Tramita, enviamos
          um link para você criar uma nova senha. O link vale por {linkValidity.reset} e só pode ser usado uma vez.
        </p>
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
          Não chegou em alguns minutos? Olhe a caixa de spam ou lixo eletrônico, ou peça ao escritório para
          conferir o e-mail cadastrado.
        </p>
        <Link to="/login" className="mt-6 flex h-11 w-full items-center justify-center rounded-md bg-accent text-sm font-medium text-accent-foreground hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2">Voltar para o login</Link>
      </AuthShell>
    )
  }

  return (
    <AuthShell>
      <h2 className="text-2xl font-semibold text-foreground">Esqueceu a senha?</h2>
      <p className="mt-2 mb-7 text-sm leading-relaxed text-muted-foreground">
        Digite o e-mail que você usa para entrar. Enviamos um link para você criar uma nova senha.
      </p>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="email">E-mail</Label>
          <Input id="email" type="email" autoComplete="email" autoFocus required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="seu@email.com" className="h-11 text-base sm:text-sm" />
        </div>
        {error && <p role="alert" className="text-sm text-danger-text">{error}</p>}
        <Button type="submit" disabled={sending} className="h-11 w-full bg-accent hover:bg-accent-hover text-accent-foreground">
          {sending ? 'Enviando…' : 'Enviar link'}
        </Button>
      </form>
      <p className="mt-6 text-sm text-muted-foreground">
        Lembrou? <Link to="/login" className="font-medium text-accent hover:underline">Voltar para o login</Link>
      </p>
    </AuthShell>
  )
}
