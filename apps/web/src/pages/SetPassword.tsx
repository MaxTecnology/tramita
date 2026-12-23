import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { isAxiosError } from 'axios'
import { Check, KeyRound, Link2Off, Loader2, X } from 'lucide-react'
import { api } from '@/lib/api'
import { saveSession, type SessionResponse } from '@/lib/session'
import { homeForRole } from '@/lib/homeForRole'
import { passwordChecks, passwordOk } from '@/lib/password-policy'
import { AuthShell } from '@/components/auth/AuthShell'
import { PasswordField } from '@/components/auth/PasswordField'
import { PasswordRules } from '@/components/auth/PasswordRules'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'

type LinkInfo = { kind: 'INVITE' | 'RESET'; firstName: string }
type State = { status: 'loading' } | { status: 'invalid' } | { status: 'saved' } | { status: 'ready'; link: LinkInfo }

// Where the invite and "forgot my password" links lead: the person creates their password and is
// signed in right away
export default function SetPassword() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const [token] = useState(() => params.get('token') ?? '')
  const [state, setState] = useState<State>({ status: 'loading' })
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [visible, setVisible] = useState(false)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [renewal, setRenewal] = useState<{ status: 'idle' | 'sending' | 'answered' | 'failed'; message?: string }>({ status: 'idle' })

  useEffect(() => {
    // The token leaves the address bar (history, a shared screen); the page keeps it in memory
    if (window.location.search.includes('token=')) window.history.replaceState(window.history.state, '', window.location.pathname)
    if (!token) { setState({ status: 'invalid' }); return }
    let alive = true
    // The token goes in the body: server and proxy logs keep paths
    api.post<LinkInfo>('/auth/password/token/inspect', { token })
      .then(({ data }) => { if (alive) setState({ status: 'ready', link: data }) })
      .catch(() => { if (alive) setState({ status: 'invalid' }) })
    return () => { alive = false }
  }, [token])

  // Once, when the form gives way to a message: later answers must not take the focus from the button
  const messageTitle = useRef<HTMLHeadingElement>(null)
  useEffect(() => { if (state.status === 'invalid' || state.status === 'saved') messageTitle.current?.focus() }, [state.status])

  // An expired invite can be renewed by the person: the answer never says whether this one could
  async function renew() {
    setRenewal({ status: 'sending' })
    try {
      const { data } = await api.post<{ message: string }>('/auth/password/token/renew', { token })
      setRenewal({ status: 'answered', message: data.message })
    } catch (err) {
      setRenewal({ status: 'failed', message: isAxiosError<{ message?: string }>(err) && err.response?.status === 429 ? 'Muitos pedidos seguidos. Aguarde alguns minutos e tente de novo.' : 'Não foi possível pedir o link agora. Tente de novo.' })
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError('')
    if (!passwordOk(password)) {
      const missing = passwordChecks(password).filter((c) => !c.met).map((c) => c.label.toLowerCase())
      setError(`A senha ainda não cumpre todas as regras da lista. Falta: ${missing.join(', ')}.`)
      return
    }
    if (password !== confirm) { setError('As duas senhas precisam ser iguais.'); return }
    setSaving(true)
    try {
      const { data } = await api.post<SessionResponse>('/auth/password/token', { token, password })
      saveSession(data)
      navigate(homeForRole(data.user.role), { replace: true })
    } catch (err) {
      if (isAxiosError(err) && err.response?.status === 410) { setState({ status: 'invalid' }); return }
      // Saved, but the access changed at that same moment: the link is used, so only the login is left
      if (isAxiosError(err) && err.response?.status === 401) { setState({ status: 'saved' }); return }
      const message = isAxiosError<{ message?: string }>(err) ? err.response?.data?.message : undefined
      setError(message ?? 'Não foi possível salvar a senha. Tente de novo.')
    } finally {
      setSaving(false)
    }
  }

  if (state.status === 'loading') {
    return (
      <AuthShell>
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden /> Conferindo o link…
        </p>
      </AuthShell>
    )
  }

  if (state.status === 'invalid') {
    return (
      <AuthShell>
        <span className="flex h-11 w-11 items-center justify-center rounded-full bg-warning-bg text-warning-text" aria-hidden>
          <Link2Off className="h-5 w-5" />
        </span>
        <h2 tabIndex={-1} ref={messageTitle} className="mt-5 text-2xl font-semibold text-foreground focus:outline-none">Este link não vale mais</h2>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          Por segurança, cada link vale por pouco tempo e só uma vez. Ele pode ter expirado, já ter sido usado ou
          ter sido trocado por um mais novo — nesse caso, use o link da mensagem mais recente.
        </p>
        {token && renewal.status !== 'answered' && (
          <Button type="button" onClick={() => void renew()} disabled={renewal.status === 'sending'} className="mt-6 h-11 w-full bg-accent text-accent-foreground hover:bg-accent-hover">
            {renewal.status === 'sending' ? 'Pedindo…' : 'Receber um novo link do convite'}
          </Button>
        )}
        <div aria-live="polite">
          {renewal.message && (
            <p className={cn('mt-4 rounded-md px-3 py-2 text-sm', renewal.status === 'failed' ? 'bg-danger-bg text-danger-text' : 'bg-info-bg text-info-text')}>
              {renewal.message}{renewal.status === 'answered' && ' Se não chegar em alguns minutos, peça um novo convite ao escritório.'}
            </p>
          )}
        </div>
        <Link
          to="/esqueci-senha"
          className={cn('flex h-11 w-full items-center justify-center rounded-md text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2',
            token ? 'mt-3 border border-border text-foreground hover:bg-neutral-bg' : 'mt-6 bg-accent text-accent-foreground hover:bg-accent-hover')}
        >
          {token ? 'Já tenho senha e esqueci' : 'Pedir um novo link'}
        </Link>
        <p className="mt-4 text-sm text-muted-foreground">
          <Link to="/login" className="font-medium text-accent hover:underline">Ir para o login</Link>
        </p>
      </AuthShell>
    )
  }

  if (state.status === 'saved') {
    return (
      <AuthShell>
        <span className="flex h-11 w-11 items-center justify-center rounded-full bg-info-bg text-info-text" aria-hidden>
          <KeyRound className="h-5 w-5" />
        </span>
        <h2 tabIndex={-1} ref={messageTitle} className="mt-5 text-2xl font-semibold text-foreground focus:outline-none">Sua senha foi salva</h2>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          Seu acesso mudou agora há pouco. Tente entrar com a senha que você criou; se não conseguir, fale com o escritório.
        </p>
        <Link
          to="/login"
          className="mt-6 flex h-11 w-full items-center justify-center rounded-md bg-accent text-sm font-medium text-accent-foreground hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
        >
          Ir para o login
        </Link>
      </AuthShell>
    )
  }

  const { link } = state
  const invite = link.kind === 'INVITE'
  const matches = confirm.length > 0 && confirm === password

  return (
    <AuthShell tagline={invite ? 'Seu acesso já está pronto. Falta só a senha.' : undefined}>
      <span className="flex h-11 w-11 items-center justify-center rounded-full bg-info-bg text-info-text" aria-hidden>
        <KeyRound className="h-5 w-5" />
      </span>
      <h2 className="mt-5 text-2xl font-semibold text-foreground">
        {link.firstName ? `Olá, ${link.firstName}!` : 'Olá!'} {invite ? 'Crie sua senha' : 'Crie uma nova senha'}
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
        {invite
          ? 'É com ela e com o seu e-mail que você vai entrar no Tramita daqui para frente.'
          : 'Assim que você salvar, a senha antiga deixa de valer e quem estava conectado com ela sai.'}
      </p>

      <form onSubmit={handleSubmit} className="mt-7 space-y-5" noValidate>
        <div className="space-y-1.5">
          <Label htmlFor="new-password">Nova senha</Label>
          <PasswordField
            id="new-password"
            autoComplete="new-password"
            autoFocus
            visible={visible}
            onVisibleChange={setVisible}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-describedby="password-rules"
            aria-invalid={password.length > 0 && !passwordOk(password)}
          />
        </div>

        <PasswordRules id="password-rules" password={password} />

        <div className="space-y-1.5">
          <Label htmlFor="confirm-password">Repita a senha</Label>
          <PasswordField
            id="confirm-password"
            autoComplete="new-password"
            visible={visible}
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            aria-describedby="confirm-status"
            aria-invalid={confirm.length > 0 && !matches}
          />
          <p id="confirm-status" aria-live="polite" className={cn('flex min-h-5 items-center gap-1.5 text-xs', matches ? 'text-success-text' : 'text-muted-foreground')}>
            {confirm.length > 0 && (matches
              ? <><Check className="h-3.5 w-3.5" aria-hidden /> As senhas são iguais</>
              : <><X className="h-3.5 w-3.5" aria-hidden /> As senhas ainda não são iguais</>)}
          </p>
        </div>

        {error && <p role="alert" className="rounded-md bg-danger-bg px-3 py-2 text-sm text-danger-text">{error}</p>}

        <Button type="submit" disabled={saving} className="h-11 w-full bg-accent hover:bg-accent-hover text-accent-foreground">
          {saving ? 'Salvando…' : invite ? 'Criar senha e entrar' : 'Salvar nova senha e entrar'}
        </Button>
        <p className="text-xs leading-relaxed text-muted-foreground">
          Dica: uma frase curta com um número e um símbolo é fácil de lembrar e difícil de adivinhar.
          Não use a mesma senha de outros sites.
        </p>
      </form>
    </AuthShell>
  )
}
